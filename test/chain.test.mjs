// src/lib/chain.ts (the app's read and write layer) run for real against a local chain: storage slots, event decoding,
// pre-flight messages. Vite loads the TypeScript module the same way it does for the app.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer as httpServer } from "node:http";
import ganache from "ganache";
import { createServer } from "vite";
import { createPublicClient, createWalletClient, defineChain, getAddress, http } from "viem";

const A = JSON.parse(readFileSync(new URL("../src/generated/artifacts.json", import.meta.url), "utf8"));
const E18 = 10n ** 18n;
let provider, server, vite, C, kit, ann, bob, carol, fromBlock;

/** JSON-RPC over HTTP in front of an in-process ganache (batches included) */
const serve = (provider) => new Promise((res) => {
  const one = (r) => provider.request({ method: r.method, params: r.params ?? [] }).then((result) => ({ jsonrpc: "2.0", id: r.id, result }), (e) => ({ jsonrpc: "2.0", id: r.id, error: { code: e.code ?? -32000, message: e.message, data: e.data } }));
  const s = httpServer((req, out) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", async () => { const q = JSON.parse(body); out.setHeader("content-type", "application/json"); out.end(JSON.stringify(Array.isArray(q) ? await Promise.all(q.map(one)) : await one(q))); });
  }).listen(0, "127.0.0.1", () => res(s));
});

before(async () => {
  provider = ganache.provider({ logging: { quiet: true }, chain: { chainId: 1337, hardfork: "shanghai" }, wallet: { deterministic: true, totalAccounts: 4, defaultBalance: 10_000 } });
  server = await serve(provider);
  Object.assign(process.env, { VITE_RPC_URL: `http://127.0.0.1:${server.address().port}`, VITE_CHAIN_ID: "1337" });
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
  // the two browser stores the app uses
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) }; };
  globalThis.localStorage = store(); globalThis.sessionStorage = store();
  C = await vite.ssrLoadModule("/src/lib/chain.ts");
  const wallets = await vite.ssrLoadModule("/src/lib/wallets.ts");
  // the browser wallet: ganache signs for its own accounts
  wallets.select({ id: "test", name: "test", provider: { request: (a) => (a.method.startsWith("wallet_") ? Promise.reject(Object.assign(new Error("no"), { code: -32601 })) : provider.request(a)) } });
  [ann, bob, carol] = (await provider.request({ method: "eth_accounts" })).slice(1).map((a) => getAddress(a));
  const chain = defineChain({ id: 1337, name: "local", nativeCurrency: { name: "E", symbol: "E", decimals: 18 }, rpcUrls: { default: { http: [process.env.VITE_RPC_URL] } } });
  const deployed = await C.deployKit(ann);
  kit = deployed.kit;
  fromBlock = (await createPublicClient({ chain, transport: http() }).getTransactionReceipt({ hash: deployed.hash })).blockNumber;
});
after(async () => { await vite?.close(); server?.closeAllConnections(); server?.close(); });
// no provider.disconnect(): ganache then tries to delete its temp database while Windows still holds it (EBUSY)

test("a whole invoice cycle through the app's functions, read back from storage and events", async () => {
  const due = new Date(Date.now() + 30 * 86400e3);
  const { id } = await C.issueInvoice(ann, kit, { shares: "100", face: "2", due, kind: 1, note: "Invoice 7: \u202ereversed\u0007 text" });
  assert.equal(id, 1);
  let [r] = await C.loadRows(kit);
  assert.deepEqual([r.id, r.depositor, r.kind, r.note, r.supply, r.status, r.redeemed], [1, ann, 1, "Invoice 7:  reversed  text", 100n, "Pending", false]);
  assert.deepEqual([r.settle.faceValue, r.settle.settled, r.settle.supply, r.dueDate], [2n * E18, false, 100n, Math.floor(due.getTime() / 1000)]);

  await C.listShares(ann, kit, id, "0.01", "40");
  let ls = await C.loadListings(kit, fromBlock);
  assert.deepEqual(ls.map((l) => [l.receiptId, l.seller, l.price, l.remaining]), [[1, ann, E18 / 100n, 40n]]);
  await C.buyShares(bob, kit, ls[0], "15", ls[0].price);
  assert.equal((await C.loadListings(kit))[0].remaining, 25n);
  assert.deepEqual([...(await C.loadBalances(kit, bob, [r]))], [[1, 15n]]);

  // every refusal has its own words, before any wallet prompt
  await assert.rejects(C.buyShares(bob, kit, ls[0], "26"), /Only 25 shares/);
  await assert.rejects(C.buyShares(bob, kit, ls[0], "1.5"), /whole number/);
  await assert.rejects(C.buyShares(bob, kit, ls[0], "1", 1n), /changed the price/);
  await assert.rejects(C.listShares(ann, kit, id, "0.02", "1"), /already have a listing/);
  await assert.rejects(C.listShares(bob, kit, id, "0.02", "16"), /only 15/);
  await assert.rejects(C.cancelListing(carol, kit, id), /no listing/);
  await assert.rejects(C.claim(bob, kit, id), /not been paid/);
  await assert.rejects(C.redeem(bob, kit, id), /Only the wallet that issued/);
  await assert.rejects(C.redeem(ann, kit, id), /hold every share/);
  await assert.rejects(C.settle(carol, kit, 9), /does not exist/);

  assert.equal((await C.settle(carol, kit, id)).value, 2n * E18);
  await assert.rejects(C.settle(carol, kit, id), /already paid/);
  await assert.rejects(C.buyShares(bob, kit, ls[0], "1"), /already paid/);
  await assert.rejects(C.redeem(ann, kit, id), /Every share must be claimed/);
  [r] = await C.loadRows(kit);
  assert.deepEqual([r.status, r.settle.settled, r.settle.amount, r.settle.paidOut], ["Settled", true, 2n * E18, 0n]);
  assert.equal((await C.loadClaimables(kit, bob, [r])).get(1), (2n * E18 * 15n) / 100n);
  await C.claim(bob, kit, id);
  await assert.rejects(C.claim(bob, kit, id), /hold no shares/);
  [r] = await C.loadRows(kit);
  assert.deepEqual([r.supply, r.settle.paidOut], [85n, (2n * E18 * 15n) / 100n]);
  await C.claim(ann, kit, id);
  await C.cancelListing(ann, kit, id);
  await C.claim(ann, kit, id);
  await C.redeem(ann, kit, id);

  [r] = await C.loadRows(kit);
  assert.deepEqual([r.redeemed, r.status, r.depositor, r.note, r.supply, r.settle.faceValue, r.settle.settled, r.settle.supply, r.settle.paidOut], [true, "Redeemed", ann, "Invoice 7:  reversed  text", 0n, 2n * E18, true, 100n, 2n * E18]);
  assert.deepEqual(await C.loadListings(kit), []);

  const { events, ok } = await C.loadEvents(C.kitAddrs(kit), fromBlock);
  assert.equal(ok, true);
  assert.deepEqual(events.map((e) => e.kind).reverse(), ["lock", "terms", "list", "buy", "settle", "claim", "claim", "cancel", "claim", "redeem"]);
  const buy = events.find((e) => e.kind === "buy");
  assert.deepEqual([buy.actors, buy.amount, buy.value], [[bob, ann], 15n, (E18 / 100n) * 15n]);
});

test("a sold-out listing stays visible to its seller until closed; newer invoices are read without rescanning everything", async () => {
  const { id } = await C.issueInvoice(ann, kit, { shares: "3", face: "0.5", kind: 0, note: "Second" });
  await C.listShares(ann, kit, id, "0.1", "3");
  let [l] = await C.loadListings(kit);
  await C.buyShares(bob, kit, l, "3");
  [l] = await C.loadListings(kit);
  assert.deepEqual([l.receiptId, l.remaining], [id, 0n]);
  await C.cancelListing(ann, kit, id);
  assert.deepEqual(await C.loadListings(kit), []);
  const rows = await C.loadRows(kit);
  assert.deepEqual(rows.map((r) => [r.id, r.status]), [[2, "Pending"], [1, "Redeemed"]]);
});

test("the iBridge receive address is the H160 plus 12 × 0xEE as SS58 with prefix 42", () => {
  const h160 = "0xd1AffC3b88E23bCBfF209b36267744f8e2035BFB", expected = "5Goe9HNCyEtz1YLhSUFt79vzSoSqCwPdFzRdxLpQqP6VRqhB";
  assert.equal(C.mappedAddress(h160), expected);
  assert.equal(C.mappedAddress(h160.toLowerCase()), expected);
});

test("an out-of-gas wallet error opens the funding warning", async () => {
  const { isNoGas } = await vite.ssrLoadModule("/src/lib/txerrors.ts");
  assert.equal(isNoGas(C.explain(new Error("insufficient funds for gas * price + value"))), true);
});

test("another contract or an empty address is refused as not this PotKit", async () => {
  await assert.rejects(C.loadRows(bob), (e) => C.isNoCode(e));
});
