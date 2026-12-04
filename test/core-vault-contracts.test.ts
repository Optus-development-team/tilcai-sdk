import assert from "node:assert/strict";
import test from "node:test";
import { PAYMENT_API_SCHEMA } from "tilcai-core/payments";
import { parseVaultDisburseInput, parseVaultIdentity, type VaultDisburseInput } from "tilcai-core/vault";

const asset = { family: "evm" as const, network: "eip155:43114" as const, contract: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", decimals: 6 };

test("pinned Core 0.3.0 exposes the per-tenant vault identity and disbursement contracts", () => {
  const identity = parseVaultIdentity({
    vaultId: "vault_consumer_fixture", version: 1, environment: "mainnet", asset,
    address: "0x1111111111111111111111111111111111111111",
  });
  assert.equal(identity.vaultId, "vault_consumer_fixture");
  assert.equal(identity.asset.family, "evm");

  const input: VaultDisburseInput = parseVaultDisburseInput({
    schema: PAYMENT_API_SCHEMA, vaultId: identity.vaultId, asset,
    to: "0x2222222222222222222222222222222222222222", amountAtomic: "9900000",
    externalRef: "consumer_fixture", idempotencyKey: "consumer_fixture",
  });
  assert.equal(input.amountAtomic, "9900000");
  // Strict wire parsing: an unexpected field (e.g. a leftover tenantId or network from an older
  // SDK/backend surface) is rejected rather than silently ignored.
  assert.throws(() => parseVaultDisburseInput({ ...input, tenantId: "tenant_other" }));
  assert.throws(() => parseVaultDisburseInput({ ...input, network: asset.network }));
});
