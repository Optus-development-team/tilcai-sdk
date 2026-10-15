import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { QrApi, Tilcai, TilcaiError, type QrCollection } from "../src/index.js";

const KEY = "operator-key";
let server: Server;
let base = "";
let tilcai: Tilcai;
const requests: Array<{ method: string; path: string; body: any; auth: string | undefined }> = [];
const store = new Map<string, QrCollection & { _polls: number }>();
let seq = 0;
let failFirst = false;
let paidAfter = 2;

const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");

before(async () => {
  server = createServer((req, res) => {
    void (async () => {
      let raw = "";
      for await (const c of req) raw += c;
      const url = new URL(req.url ?? "/", "http://x");
      const body = raw ? JSON.parse(raw) : undefined;
      requests.push({ method: req.method ?? "", path: url.pathname + url.search, body, auth: req.headers.authorization });
      const send = (status: number, json: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(json));
      };
      if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { error: { code: "UNAUTHENTICATED", message: "no", recovery: "AUTHENTICATE" } });
      if (req.method === "POST" && url.pathname === "/v1/qr") {
        if (failFirst) return send(502, { error: { code: "ALL_PROVIDERS_FAILED", message: "no provider could issue the QR" }, attempts: [{ provider: "baneco", ok: false, kind: "http", error: "HTTP 503", ms: 4 }, { provider: "atc-simple", ok: false, kind: "http", error: "HTTP 429", ms: 3 }] });
        if (body.provider && body.provider !== "baneco") return send(503, { error: { code: "NO_PROVIDER", message: "not in the list" } });
        const id = `qrc_${++seq}`;
        const c = {
          id, reference: body.reference ?? null, status: "PENDING", status_message: null, provider: body.provider ?? "baneco", provider_ref: `ref${seq}`,
          amount: body.amount, currency: "BOB", description: body.description, single_use: body.single_use ?? true, modify_amount: body.modify_amount ?? false,
          expires_at: "2026-10-16T03:59:59.000Z", qr_image: png, payment: null, attempts: [{ provider: body.provider ?? "baneco", ok: true, ms: 5 }],
          created_at: "2026-10-15T20:00:00Z", updated_at: "2026-10-15T20:00:00Z", _polls: 0,
        } as QrCollection & { _polls: number };
        store.set(id, c);
        return send(201, c);
      }
      if (req.method === "GET" && url.pathname === "/v1/qr/providers") {
        return send(200, { mode: "live", providers: [{ id: "baneco", label: "Banco", role: "principal", configured: true, coolingDown: false, failures: 0, lastError: null, lastOkAt: null, lastFailureAt: null }] });
      }
      const m = /^\/v1\/qr\/([^/]+)(\/cancel)?$/.exec(url.pathname);
      if (m) {
        const c = store.get(m[1]!);
        if (!c) return send(404, { error: { code: "NOT_FOUND", message: "collection not found" } });
        if (m[2]) {
          if (c.provider !== "baneco") return send(409, { error: { code: "UNSUPPORTED", message: "no cancel" } });
          c.status = "CANCELLED";
          return send(200, c);
        }
        if (c.status === "PENDING" && ++c._polls >= paidAfter) {
          c.status = "PAID";
          c.payment = { amount: c.amount, paid_at: "2026-10-15T16:00:00", payer_name: "ANA", payer_bank: "BNB", payer_account: null, bank_reference: "ACH1" };
        }
        const { qr_image, ...rest } = c;
        return send(200, url.searchParams.get("image") === "true" ? c : rest);
      }
      if (req.method === "GET" && url.pathname === "/v1/qr") return send(200, { collections: [...store.values()].reverse().slice(0, Number(url.searchParams.get("limit") ?? 50)) });
      return send(404, { error: { code: "NOT_FOUND", message: "no route" } });
    })();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  tilcai = new Tilcai({ baseUrl: base, apiKey: KEY, retries: 0 });
});
after(() => new Promise<void>((r) => server.close(() => r())));

test("qr.create sends the documented body (snake_case) and returns the collection with its image", async () => {
  const c = await tilcai.qr.create({ amount: "12.50", description: "Compra 1", reference: "pedido-1", expiresInSeconds: 600, singleUse: true, modifyAmount: false });
  const sent = requests.at(-1)!;
  assert.equal(sent.path, "/v1/qr");
  assert.deepEqual(sent.body, { amount: "12.50", description: "Compra 1", reference: "pedido-1", expires_in_seconds: 600, single_use: true, modify_amount: false });
  assert.equal(c.status, "PENDING");
  assert.equal(c.provider, "baneco");
  assert.equal(c.amount, "12.50");
  assert.equal(QrApi.image(c).length, 8);
  assert.deepEqual([...QrApi.image(c).subarray(1, 4)], [0x50, 0x4e, 0x47]);
});

test("qr.create validates the amount before calling", async () => {
  const before = requests.length;
  for (const bad of ["0", "-1", "1.234", "abc", ""]) {
    await assert.rejects(tilcai.qr.create({ amount: bad, description: "x" }), (e: unknown) => e instanceof TilcaiError && e.code === "INVALID_INPUT");
  }
  assert.equal(requests.length, before);
});

test("qr.create can force a provider (development) and surfaces the gateway's answer", async () => {
  const ok = await tilcai.qr.create({ amount: "1.00", description: "dev", provider: "baneco" });
  assert.equal(requests.at(-1)!.body.provider, "baneco");
  assert.equal(ok.provider, "baneco");
  await assert.rejects(tilcai.qr.create({ amount: "1.00", description: "dev", provider: "atc-mld" }), (e: unknown) => e instanceof TilcaiError && e.code === "NO_PROVIDER" && e.status === 503);
});

test("ALL_PROVIDERS_FAILED keeps the attempts of the fallback chain on the error", async () => {
  failFirst = true;
  try {
    await assert.rejects(tilcai.qr.create({ amount: "1.00", description: "x" }), (e: unknown) => {
      assert.ok(e instanceof TilcaiError);
      assert.equal(e.code, "ALL_PROVIDERS_FAILED");
      assert.equal(e.status, 502);
      assert.deepEqual((e.attempts as Array<{ provider: string }>).map((a) => a.provider), ["baneco", "atc-simple"]);
      return true;
    });
  } finally {
    failFirst = false;
  }
});

test("get, image, list, cancel and providers", async () => {
  paidAfter = 99;
  const c = await tilcai.qr.create({ amount: "3.00", description: "ciclo" });
  const seen = await tilcai.qr.get(c.id);
  assert.equal(seen.status, "PENDING");
  assert.equal(seen.qr_image, undefined);
  assert.ok((await tilcai.qr.get(c.id, { image: true })).qr_image);
  assert.equal(requests.at(-1)!.path, `/v1/qr/${c.id}?image=true`);
  assert.ok((await tilcai.qr.list({ limit: 5 })).some((x) => x.id === c.id));
  assert.equal((await tilcai.qr.cancel(c.id)).status, "CANCELLED");
  await assert.rejects(tilcai.qr.get("qrc_nope"), (e: unknown) => e instanceof TilcaiError && e.code === "NOT_FOUND");
  const p = await tilcai.qr.providers();
  assert.equal(p.providers[0]!.role, "principal");
});

test("waitForPayment returns the paid collection; a closed QR throws QR_<STATE>", async () => {
  paidAfter = 2;
  const c = await tilcai.qr.create({ amount: "5.00", description: "paga" });
  const paid = await tilcai.qr.waitForPayment(c.id, { intervalMs: 1, timeoutMs: 5000 });
  assert.equal(paid.status, "PAID");
  assert.equal(paid.payment?.payer_name, "ANA");

  paidAfter = 99;
  const d = await tilcai.qr.create({ amount: "5.00", description: "cancela" });
  await tilcai.qr.cancel(d.id);
  await assert.rejects(tilcai.qr.waitForPayment(d.id, { intervalMs: 1 }), (e: unknown) => e instanceof TilcaiError && e.code === "QR_CANCELLED");
  const e = await tilcai.qr.create({ amount: "5.00", description: "tarda" });
  await assert.rejects(tilcai.qr.waitForPayment(e.id, { intervalMs: 1, timeoutMs: 20 }), (x: unknown) => x instanceof TilcaiError && x.code === "WAIT_TIMEOUT");
});

test("the bearer key travels on every qr call", async () => {
  assert.ok(requests.every((r) => r.auth === `Bearer ${KEY}`));
});
