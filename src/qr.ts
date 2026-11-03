import { invalidInput, TilcaiError } from "./errors.js";
import type { Http } from "./http.js";

const enc = encodeURIComponent;

/** Providers of the QR gateway: Banco Económico, Red Enlace ATC (QR Simple, QR MLD) and the mock. */
export type QrProviderId = "baneco" | "atc-simple" | "atc-mld" | "mock";
export type QrState = "PENDING" | "PAID" | "CANCELLED" | "EXPIRED" | "ERROR";

/** One provider tried while issuing a QR. */
export interface QrAttempt {
  provider: QrProviderId;
  ok: boolean;
  /** Present when the provider was not asked at all. */
  skipped?: "not-configured" | "cooling-down";
  kind?: string;
  error?: string;
  ms: number;
}

export interface QrPayment {
  /** Decimal bolivianos: `"12.50"`. */
  amount: string;
  paid_at: string | null;
  payer_name: string | null;
  payer_bank: string | null;
  payer_account: string | null;
  bank_reference: string | null;
}

/** A bank QR issued through the TilcAI gateway. */
export interface QrCollection {
  id: string;
  /** Your own order id, when you sent one. */
  reference: string | null;
  status: QrState;
  status_message: string | null;
  /** The provider that issued it: status, cancel and payment confirmation always go to it. */
  provider: QrProviderId;
  provider_ref: string;
  /** Decimal bolivianos. */
  amount: string;
  currency: "BOB";
  description: string;
  single_use: boolean;
  modify_amount: boolean;
  expires_at: string;
  /** PNG, base64. Present on creation and on `get(id, { image: true })`. */
  qr_image?: string;
  payment: QrPayment | null;
  /** The fallback chain of the issuing call: who failed before the provider that issued. */
  attempts: QrAttempt[];
  created_at: string;
  updated_at: string;
}

export interface CreateQrInput {
  /** Decimal bolivianos with at most 2 decimals: `"12.50"`. */
  amount: string;
  /** 1 to 120 characters. Banco Económico cuts it at 100. */
  description: string;
  /** Your order id: asking twice with the same one returns the same QR. */
  reference?: string | undefined;
  /** 60 to 2 592 000. Default 900. */
  expiresInSeconds?: number | undefined;
  singleUse?: boolean | undefined;
  modifyAmount?: boolean | undefined;
  /**
   * Development only: use exactly this provider, with no fallback. TilcAI refuses it in mainnet
   * (`INVALID_INPUT`); it is not for production code paths.
   */
  provider?: QrProviderId | undefined;
}

export interface QrProviderStatus {
  id: QrProviderId;
  label: string;
  role: "principal" | "fallback";
  configured: boolean;
  coolingDown: boolean;
  failures: number;
  lastError: string | null;
  lastOkAt: string | null;
  lastFailureAt: string | null;
}

export interface WaitForQrOptions {
  timeoutMs?: number;
  intervalMs?: number;
  signal?: AbortSignal;
}

/**
 * Bank QR collections (`/v1/qr`): TilcAI issues a QR with its principal provider and falls back
 * down its list when one fails. Amounts are bolivianos. In a development instance with the mock
 * enabled (`health().qrMock === "on"`) the mock is the only provider and moves no money.
 */
export class QrApi {
  constructor(private readonly http: Http) {}

  /** Issues a QR. Throws `ALL_PROVIDERS_FAILED` (with `attempts`) when no provider could. */
  async create(input: CreateQrInput): Promise<QrCollection> {
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(input.amount) || Number(input.amount) <= 0) {
      throw invalidInput(`amount must be a positive decimal with at most 2 decimals, got "${input.amount}"`);
    }
    return this.http.request<QrCollection>("POST", "/v1/qr", {
      body: {
        amount: input.amount,
        description: input.description,
        ...(input.reference ? { reference: input.reference } : {}),
        ...(input.expiresInSeconds !== undefined ? { expires_in_seconds: input.expiresInSeconds } : {}),
        ...(input.singleUse !== undefined ? { single_use: input.singleUse } : {}),
        ...(input.modifyAmount !== undefined ? { modify_amount: input.modifyAmount } : {}),
        ...(input.provider ? { provider: input.provider } : {}),
      },
    });
  }

  /** State of a QR, refreshed from the provider that issued it. */
  async get(id: string, opts: { image?: boolean } = {}): Promise<QrCollection> {
    return this.http.request<QrCollection>("GET", `/v1/qr/${enc(id)}`, { query: { image: opts.image ? "true" : undefined } });
  }

  /** Latest QRs of the key's tenant, newest first. */
  async list(opts: { limit?: number } = {}): Promise<QrCollection[]> {
    return (await this.http.request<{ collections: QrCollection[] }>("GET", "/v1/qr", { query: { limit: opts.limit } })).collections;
  }

  /** Cancels a pending QR where the provider supports it (Banco Económico). `UNSUPPORTED` otherwise. */
  async cancel(id: string): Promise<QrCollection> {
    return this.http.request<QrCollection>("POST", `/v1/qr/${enc(id)}/cancel`, { body: {} });
  }

  /** Operator keys: the provider order, their configuration and circuit-breaker state. */
  async providers(): Promise<{ mode: "live" | "mock"; providers: QrProviderStatus[] }> {
    return this.http.request("GET", "/v1/qr/providers");
  }

  /** The PNG of a collection that carries its image. */
  static image(c: Pick<QrCollection, "qr_image">): Uint8Array {
    if (!c.qr_image) throw invalidInput("this QrCollection carries no image: create it or get it with { image: true }");
    return new Uint8Array(Buffer.from(c.qr_image, "base64"));
  }

  /** Polls until the QR is PAID. CANCELLED, EXPIRED and ERROR throw; so does running out of time. */
  async waitForPayment(id: string, opts: WaitForQrOptions = {}): Promise<QrCollection> {
    const deadline = Date.now() + (opts.timeoutMs ?? 15 * 60_000);
    const interval = opts.intervalMs ?? 3000;
    for (;;) {
      if (opts.signal?.aborted) throw opts.signal.reason;
      const c = await this.get(id);
      if (c.status === "PAID") return c;
      if (c.status !== "PENDING") {
        throw new TilcaiError({ status: 0, code: `QR_${c.status}`, message: `QR ${id} ended ${c.status}${c.status_message ? `: ${c.status_message}` : ""}`, recovery: "FIX_REQUEST" });
      }
      if (Date.now() >= deadline) {
        throw new TilcaiError({ status: 0, code: "WAIT_TIMEOUT", message: `QR ${id} is still pending`, recovery: "RETRY_READ" });
      }
      await new Promise((r) => setTimeout(r, interval));
    }
  }
}
