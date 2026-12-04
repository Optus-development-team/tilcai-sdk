import { invalidInput, PaymentError } from "./errors.js";
import type { Http } from "./http.js";
import { resolveEvmNetwork, type Environment, type EvmNetworkId } from "./networks.js";
import { isEvmAddress } from "./strkey.js";
import { PAYMENT_API_SCHEMA } from "tilcai-core/payments";
import { parseVaultDisburseInput, type VaultDisbursement, type VaultIdentity } from "tilcai-core/vault";

const enc = encodeURIComponent;

export interface DisburseInput {
  /** The EVM tenant vault that pays: a CAIP-2 id or an EVM alias (`"avalanche"`, `"monad"`). No implicit/global vault and no Stellar vault in this beta. */
  network: EvmNetworkId | string;
  /** Recipient `0x…` address. */
  to: string;
  /** Atomic USDC amount (6 decimals), e.g. `"5000000"` for 5 USDC. */
  amountAtomic: string;
  /** Your purchase id. One reference, one payout: the backend holds a reservation per obligation. */
  externalRef: string;
  /**
   * Idempotency key for this disbursement. Must be generated and persisted by the caller *before*
   * the first attempt, and reused on every retry of the same commercial operation — including after
   * a timeout or an uncertain outcome. Never generate a fresh one to "retry": that creates a second
   * disbursement for the same purchase. There is no default: an absent key is a programming error.
   */
  idempotencyKey: string;
}

export interface VaultStatusView {
  vault: VaultIdentity;
  policy: Record<string, unknown>;
  snapshot: Record<string, unknown>;
}

export interface VaultDisbursementView {
  disbursement: VaultDisbursement;
  checkedAt: string;
  submissionPerformed: boolean;
}

export interface CreatedVaultDisbursement {
  disbursement: VaultDisbursement;
  replayed: boolean;
}

export interface WaitForDisbursementOptions {
  timeoutMs?: number;
  intervalMs?: number;
  signal?: AbortSignal;
}

/**
 * Per-tenant EVM vault payouts (TilcaiVault): pay in USDC a purchase that was collected off-chain.
 * Operator keys and tenant keys with `vault:read`/`vault:disburse` only.
 *
 * EVM tenant vaults only: there is no global/legacy vault and no Stellar vault in this beta. The
 * backing instance must advertise the per-tenant vault registry (`health().vault === "tenant-registry"`);
 * an older instance is refused explicitly, never served through a legacy/global fallback.
 */
export class VaultApi {
  constructor(
    private readonly http: Http,
    private readonly environment: () => Environment,
    private readonly requireCapability: () => Promise<void>,
  ) {}

  async status(network: EvmNetworkId | string): Promise<VaultStatusView> {
    await this.requireCapability();
    const net = resolveEvmNetwork(network, this.environment());
    return this.http.request("GET", "/v1/vault", { query: { network: net.id } });
  }

  async disburse(input: DisburseInput): Promise<CreatedVaultDisbursement> {
    await this.requireCapability();
    if (!input.idempotencyKey) {
      throw invalidInput("idempotencyKey is required: generate and persist one before the first attempt, then reuse it on every retry — never generate a new one after a timeout");
    }
    if (!isEvmAddress(input.to)) {
      throw invalidInput(`to is not an EVM address: ${input.to}`);
    }
    const net = resolveEvmNetwork(input.network, this.environment());
    const { vault } = await this.status(net.id);
    let body: ReturnType<typeof parseVaultDisburseInput>;
    try {
      body = parseVaultDisburseInput({
        schema: PAYMENT_API_SCHEMA,
        vaultId: vault.vaultId,
        asset: vault.asset,
        to: input.to,
        amountAtomic: input.amountAtomic,
        externalRef: input.externalRef,
        idempotencyKey: input.idempotencyKey,
      });
    } catch (e) {
      throw invalidInput(`invalid disbursement input: ${(e as Error).message}`);
    }
    const { status, body: created } = await this.http.requestWithStatus<{ disbursement: VaultDisbursement }>("POST", "/v1/vault/disbursements", {
      body,
      idempotencyKey: input.idempotencyKey,
    });
    return { disbursement: created.disbursement, replayed: status === 200 };
  }

  async get(id: string): Promise<VaultDisbursementView> {
    await this.requireCapability();
    return this.http.request("GET", `/v1/vault/disbursements/${enc(id)}`);
  }

  /** Reads the chain without submitting anything. */
  async inspect(id: string): Promise<VaultDisbursementView> {
    await this.requireCapability();
    return this.http.request("POST", `/v1/vault/disbursements/${enc(id)}/inspect`, { body: {} });
  }

  /** Reads the chain and, if due, submits the next step. */
  async reconcile(id: string): Promise<VaultDisbursementView> {
    await this.requireCapability();
    return this.http.request("POST", `/v1/vault/disbursements/${enc(id)}/reconcile`, { body: {} });
  }

  /** Polls until SETTLED. FAILED throws; running out of time throws `uncertain` — never pay again before looking. */
  async waitForConfirmation(id: string, opts: WaitForDisbursementOptions = {}): Promise<VaultDisbursement> {
    const deadline = Date.now() + (opts.timeoutMs ?? 5 * 60_000);
    const interval = opts.intervalMs ?? 2000;
    for (;;) {
      if (opts.signal?.aborted) throw opts.signal.reason;
      const { disbursement: d } = await this.get(id);
      if (d.status === "SETTLED") return d;
      if (d.status === "FAILED") {
        throw new PaymentError({ status: 0, code: d.failureCode ?? "DISBURSEMENT_FAILED", message: `disbursement ${id} failed`, recovery: "CONTACT_OPERATOR", payment: d });
      }
      if (Date.now() >= deadline) {
        throw new PaymentError({ status: 0, code: "WAIT_TIMEOUT", message: `disbursement ${id} is still ${d.status}`, recovery: "RECONCILE", payment: d, uncertain: true });
      }
      await new Promise((r) => setTimeout(r, interval));
    }
  }
}
