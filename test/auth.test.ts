import { test } from "node:test";
import assert from "node:assert/strict";
import { Tilcai, TilcaiError } from "../src/index.js";

test("auth context uses current secret from async provider on every request", async () => {
  let key = "first-test-secret";
  const headers: string[] = [];
  const client = new Tilcai({ baseUrl: "https://tilcai.test", apiKey: "ignored-static-key", apiKeyProvider: async () => key, retries: 0,
    fetch: async (_url, init) => {
      headers.push((init?.headers as Record<string, string>).authorization!);
      assert.equal(init?.redirect, "error");
      return new Response(JSON.stringify({ tenantId: "tenant_fexpo", scopes: ["payments"], environment: "testnet", credential: { id: "key-id", expiresAt: "2027-01-01T00:00:00.000Z" } }), { status: 200 });
    } });
  assert.equal((await client.auth.context()).tenantId, "tenant_fexpo");
  key = "rotated-test-secret";
  await client.auth.context();
  assert.deepEqual(headers, ["Bearer first-test-secret", "Bearer rotated-test-secret"]);
});

test("credential provider failures are redacted and health stays public", async () => {
  const client = new Tilcai({ baseUrl: "https://tilcai.test", apiKeyProvider: () => { throw new Error("secret-value-from-manager"); }, retries: 0,
    fetch: async (_url, init) => {
      assert.equal((init?.headers as Record<string, string>).authorization, undefined);
      return new Response(JSON.stringify({ ok: true, env: "testnet" }));
    } });
  await assert.rejects(client.auth.context(), (e: TilcaiError) => e.code === "CREDENTIAL_UNAVAILABLE" && !e.message.includes("secret-value"));
  assert.equal((await client.health()).ok, true);
});

test("revoked keys fail without hidden retries or automatic privilege fallback", async () => {
  let attempts = 0;
  const client = new Tilcai({ baseUrl: "https://tilcai.test", apiKey: "revoked", fetch: async () => {
    attempts++;
    return new Response(JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "authentication required" } }), { status: 401 });
  } });
  await assert.rejects(client.auth.context(), (e: TilcaiError) => e.status === 401);
  assert.equal(attempts, 1);
});
