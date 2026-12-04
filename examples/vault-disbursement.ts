/**
 * Pays out a purchase that was collected off-chain (a QR, a bank transfer) from your tenant's
 * EVM vault. Operator key, or a tenant key with `vault:read`/`vault:disburse`. One `externalRef`
 * pays once; the backend holds a reservation for it and refuses a second payout.
 */
import { decimalToAtomic, Tilcai } from "tilcai-sdk";

const tilcai = Tilcai.fromEnv();
const { vault, snapshot } = await tilcai.vault.status("monad");
console.log(`vault ${vault.address} (${vault.asset.network})`, snapshot);

const { disbursement } = await tilcai.vault.disburse({
  network: "monad",
  to: process.env.BUYER_ADDRESS!,
  amountAtomic: decimalToAtomic("5", vault.asset.decimals).toString(),
  externalRef: "purchase-2026-0042",
  idempotencyKey: "purchase-2026-0042", // generated and persisted before the first attempt; safe to retry the whole call
});
const done = await tilcai.vault.waitForConfirmation(disbursement.id);
console.log("paid", done.evidence?.transactionId);
