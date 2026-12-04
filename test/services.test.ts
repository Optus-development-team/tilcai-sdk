import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { PaymentError, Tilcai, TilcaiError, ed25519Owner, passkeyOwner } from "../src/index.js";
import { MockTilcai, OPERATOR_KEY, TENANT_KEY } from "./support/mock-tilcai.js";

const mock = new MockTilcai();
let operator: Tilcai;
let tenant: Tilcai;
const passkey = () =>
  passkeyOwner({ publicKey: generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "der", type: "spki" }), credentialId: Buffer.from("cred"), rpId: "optus.example" });

before(async () => {
  await mock.listen();
  operator = new Tilcai({ baseUrl: mock.url, apiKey: OPERATOR_KEY, retries: 0 });
  tenant = new Tilcai({ baseUrl: mock.url, apiKey: TENANT_KEY, retries: 0 });
});
after(() => mock.close());

for (const network of ["avalanche", "monad", "stellar"] as const) {
  test(`SCA on ${network}: issue with a passkey, address is final, ACTIVE after deployment, same ref → same account`, async () => {
    const owner = passkey();
    const created = await tenant.accounts.create({ network, externalRef: `user-${network}`, owner, idempotencyKey: `acc-${network}` });
    assert.equal(created.replayed, false);
    assert.equal(created.account.state, "DEPLOYING");
    assert.ok(created.account.address);
    const sent = mock.requests.filter((r) => r.path === "/v1/accounts" && r.method === "POST").at(-1)!;
    assert.equal(sent.body.network, { avalanche: "eip155:43113", monad: "eip155:10143", stellar: "stellar:testnet" }[network]);
    assert.deepEqual(sent.body.owner, owner);

    const again = await tenant.accounts.create({ network, externalRef: `user-${network}`, owner, idempotencyKey: `acc-${network}` });
    assert.equal(again.replayed, true);
    assert.equal(again.account.id, created.account.id);

    const active = await tenant.accounts.waitForActive(created.account.id, { intervalMs: 1 });
    assert.equal(active.account.state, "ACTIVE");
    assert.ok(active.links.deployTx);
    assert.deepEqual((await tenant.accounts.list({ externalRef: `user-${network}` })).map((a) => a.id), [created.account.id]);
  });
}

test("SCA: Stellar accounts also take an Ed25519 owner; EVM accounts do not (checked before the request)", async () => {
  const kp = Keypair.random();
  const ok = await tenant.accounts.create({ network: "stellar", externalRef: "ed-owner", owner: ed25519Owner(kp.publicKey()) });
  assert.equal(ok.account.owner.kind, "ed25519");
  const before = mock.requests.length;
  await assert.rejects(tenant.accounts.create({ network: "monad", externalRef: "bad", owner: ed25519Owner(kp.publicKey()) }), (e: TilcaiError) => e.code === "INVALID_INPUT" && /passkey/.test(e.message));
  assert.equal(mock.requests.length, before);
});

test("vault: status per EVM network, disburse with idempotency, wait for SETTLED", async () => {
  for (const [alias, vaultId] of [["avalanche", "vault_fuji_consumer"], ["monad", "vault_monad_consumer"]] as const) {
    assert.equal((await operator.vault.status(alias)).vault.vaultId, vaultId);
  }
  // This beta serves EVM tenant vaults only: Stellar is rejected locally, before any request.
  await assert.rejects(operator.vault.status("stellar"), (e: TilcaiError) => e.code === "UNKNOWN_NETWORK");

  const to = "0x" + "cd".repeat(20);
  const d = await operator.vault.disburse({ network: "monad", to, amountAtomic: "1500000", externalRef: "purchase-9", idempotencyKey: "dis-1" });
  assert.equal(d.replayed, false);
  assert.equal(d.disbursement.status, "PENDING");
  assert.equal((await operator.vault.disburse({ network: "monad", to, amountAtomic: "1500000", externalRef: "purchase-9", idempotencyKey: "dis-1" })).replayed, true);
  const done = await operator.vault.waitForConfirmation(d.disbursement.id, { intervalMs: 1 });
  assert.equal(done.status, "SETTLED");
  assert.ok(done.evidence?.transactionId);

  // disburse() requires a caller-supplied idempotency key: it never mints one on its own.
  await assert.rejects(
    operator.vault.disburse({ network: "monad", to, amountAtomic: "1500000", externalRef: "purchase-10", idempotencyKey: "" }),
    (e: TilcaiError) => e.code === "INVALID_INPUT",
  );
  // An address of the wrong family is caught locally.
  await assert.rejects(
    operator.vault.disburse({ network: "monad", to: Keypair.random().publicKey(), amountAtomic: "1000000", externalRef: "purchase-11", idempotencyKey: "dis-2" }),
    (e: TilcaiError) => e.code === "INVALID_INPUT",
  );

  const stuck = mock.disbursements.get(d.disbursement.id)!;
  stuck.status = "FAILED";
  stuck.failureCode = "SUBMISSION_REJECTED";
  await assert.rejects(operator.vault.waitForConfirmation(d.disbursement.id, { intervalMs: 1 }), (e: PaymentError) => e instanceof PaymentError && !e.uncertain);
});

test("vault: a legacy instance without per-tenant vault routing is refused explicitly, never served through a fallback", async () => {
  const legacy = new MockTilcai({ legacyHealth: true });
  await legacy.listen();
  try {
    const client = new Tilcai({ baseUrl: legacy.url, apiKey: OPERATOR_KEY, retries: 0 });
    await assert.rejects(client.vault.status("avalanche"), (e: TilcaiError) => e.code === "CAPABILITY_UNAVAILABLE");
    assert.equal(legacy.requests.some((r) => r.path.startsWith("/v1/vault")), false);
  } finally {
    await legacy.close();
  }
});

test("monitor: events page by position and prefix; the stream delivers new events and resumes", async () => {
  mock.emit("system.started", "arriba");
  mock.emit("vault.disbursement.transition", "payout", { subject: "disb_1" });
  mock.emit("crosschain.payment.transition", "pago");
  const page = await operator.monitor.events({ type: "vault." });
  assert.equal(page.schema, "tilcai-monitor-v1");
  assert.deepEqual(page.events.map((e) => e.type), ["vault.disbursement.transition"]);
  const after1 = await operator.monitor.events({ after: 1 });
  assert.deepEqual(after1.events.map((e) => e.seq), [2, 3]);

  const ac = new AbortController();
  const seen: string[] = [];
  const consumer = (async () => {
    for await (const e of operator.monitor.stream({ after: 0, signal: ac.signal })) {
      seen.push(e.summary);
      if (seen.length === 4) ac.abort();
    }
  })();
  setTimeout(() => mock.emit("qr.paid", "después"), 80);
  await consumer;
  assert.deepEqual(seen, ["arriba", "payout", "pago", "después"]);
  assert.equal((await operator.monitor.resources()).alerts.length, 0);
  assert.equal((await operator.relayer.status()).up, true);
});
