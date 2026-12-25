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
let provider, server, vite, C, kit, ann, bob, carol, poor, fromBlock;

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
  provider = ganache.provider({ logging: { quiet: true }, chain: { chainId: 1337, hardfork: "shanghai" }, wallet: { deterministic: true, totalAccounts: 5, defaultBalance: 10_000 } });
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
  [ann, bob, carol, poor] = (await provider.request({ method: "eth_accounts" })).slice(1).map((a) => getAddress(a));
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

test("invoices pushed off the newest page: the wallet's own, the listed ones and one named by a link are still found", async () => {
  const { neededIds, mergeRows, nextOlder } = await vite.ssrLoadModule("/src/lib/rowset.ts");
  const paid = (await C.issueInvoice(ann, kit, { shares: "100", face: "1", kind: 0, note: "Old, paid" })).id;
  await C.listShares(ann, kit, paid, "0.009", "40");
  await C.buyShares(bob, kit, { receiptId: paid, seller: ann }, "40");
  await C.settle(carol, kit, paid);
  const open = (await C.issueInvoice(ann, kit, { shares: "100", face: "1", kind: 0, note: "Old, for sale" })).id;
  await C.listShares(ann, kit, open, "0.009", "50");
  let last = 0;
  for (let i = 0; i < 20; i++) { last = (await C.issueInvoice(carol, kit, { shares: "1", face: "0.000001", kind: 0, note: "noise" })).id; await C.redeem(carol, kit, last); }

  const newest = await C.loadRows(kit, 0, 20, fromBlock);
  assert.equal(newest.some((r) => r.id === paid || r.id === open), false); // the attack: only noise on the newest page
  const need = neededIds(await C.walletInvoiceIds(kit, bob, fromBlock), await C.loadListings(kit, fromBlock), bob);
  assert.ok(need.includes(paid) && need.includes(open));
  const rows = mergeRows(newest, await C.loadRowsById(kit, need, fromBlock));
  assert.equal((await C.loadClaimables(kit, bob, rows)).get(paid), (E18 * 40n) / 100n);
  assert.equal(rows.find((r) => r.id === open).note, "Old, for sale");

  // a link: one number, however old; numbers that were never issued give nothing
  assert.deepEqual((await C.loadRowsById(kit, [open, open, 0, -1, 1.5, last + 1])).map((r) => r.id), [open]);
  assert.deepEqual(await C.loadRowsById(kit, []), []);
  assert.equal(nextOlder(last, rows.map((r) => r.id)).includes(paid), false); // already loaded, so not asked for again
});

test("a contract with PotKit's code but an invented history passes the code check, so the app goes by the address", async () => {
  const { isTrustedKit } = await vite.ssrLoadModule("/src/lib/kit.ts");
  const word = (v) => BigInt(v).toString(16).padStart(64, "0"), runtime = A.PotKitRuntime.slice(2), size = (runtime.length / 2).toString(16).padStart(4, "0");
  // the constructor writes "one invoice, issued by ann, paid", then returns the genuine runtime
  const put = (slot, v) => `7f${word(v)}7f${word(slot)}55`;
  const body = put(0, 1) + put(C.slots.issuer(1), BigInt(ann) | (E18 << 160n)) + put(C.slots.invoice(1), 100n | (100n << 40n) | (1n << 120n) | (1n << 255n));
  const tail = (off) => `61${size}61${off.toString(16).padStart(4, "0")}6000396${"1"}${size}6000f3`;
  const data = `0x${body}${tail((body.length + tail(0).length) / 2)}${runtime}`;
  const hash = await provider.request({ method: "eth_sendTransaction", params: [{ from: carol, data, gas: "0x4c4b40" }] });
  const forged = getAddress((await provider.request({ method: "eth_getTransactionReceipt", params: [hash] })).contractAddress);
  const [r] = await C.loadRows(forged);
  assert.deepEqual([r.depositor, r.status], [ann, "Settled"]); // ann never touched this contract
  assert.equal(isTrustedKit(forged, { recorded: kit, built: "", own: "" }), false);
  assert.equal(isTrustedKit(kit.toLowerCase(), { recorded: kit, built: "", own: "" }), true);
});

test("not enough POT: the app counts the amount, the deposit and the gas before the wallet opens, and says what is missing", async () => {
  const { isNoGas } = await vite.ssrLoadModule("/src/lib/txerrors.ts");
  const generic = C.explain(new Error("insufficient funds for gas * price + value"));
  assert.equal(isNoGas(generic), true);
  assert.match(generic, /the amount you send, the storage deposit and gas/);
  assert.doesNotMatch(generic, /0x address/);

  assert.equal(C.fundsShort(130n, 50n, 80n), "");
  assert.notEqual(C.fundsShort(129n, 50n, 80n), "");
  const text = C.fundsShort(E18, E18 / 2n, (79n * E18) / 100n); // holds 1, needs 0.5 + 0.79
  assert.match(text, /needs about 1\.29 .*0\.5 to send and about 0\.79 .*storage deposit and gas.*holds 1 /);
  assert.equal(isNoGas(text), true);
  assert.match(C.fundsShort(0n, 0n, E18), /needs about 1 \S+ \(about 1 for/);

  // a buyer whose balance covers the price but not what comes on top: refused with the figures, nothing sent
  const { id } = await C.issueInvoice(ann, kit, { shares: "10", face: "10", kind: 0, note: "Price only" });
  await C.listShares(ann, kit, id, "0.5", "10");
  const setBalance = (v) => provider.request({ method: "evm_setAccountBalance", params: [poor, "0x" + v.toString(16)] });
  const nonce = () => provider.request({ method: "eth_getTransactionCount", params: [poor, "latest"] });
  const buy = () => C.buyShares(poor, kit, { receiptId: id, seller: ann }, "2");
  await setBalance(E18 + 1000n);
  await assert.rejects(buy(), (e) => isNoGas(C.explain(e)) && /1 to send/.test(C.explain(e)));
  await setBalance(E18 - 1n);
  await assert.rejects(buy(), (e) => isNoGas(C.explain(e)) && /shares cost 1 /.test(C.explain(e)));
  assert.equal(await nonce(), "0x0");
  await setBalance(2n * E18); // the control: with room for the gas the same purchase goes through
  await buy();
  assert.equal(await C.shareBalance(kit, id, poor), 2n);
});

test("Portaldot Wallet: what it holds comes from storage, it only buys, pays and claims, and each signature is recorded", async () => {
  const wallets = await vite.ssrLoadModule("/src/lib/wallets.ts");
  const W = await vite.ssrLoadModule("/src/lib/portaldotWallet.ts");
  const { walletTxsFor } = await vite.ssrLoadModule("/src/lib/walletLog.ts");
  const own = await vite.ssrLoadModule("/src/lib/ownAddress.ts");

  // holdings, listings and issued invoices are found from storage alone: the same as the events say for an EVM wallet
  for (const who of [ann, bob, poor]) {
    const found = new Set(await C.stateInvoiceIds(kit, who)), rows = await C.loadRowsById(kit, await C.walletInvoiceIds(kit, who, fromBlock), fromBlock);
    const held = await C.loadBalances(kit, who, rows);
    for (const r of rows) if (held.get(r.id) > 0n) assert.ok(found.has(r.id), `#${r.id} held by ${who}`);
    for (const l of await C.loadListings(kit, fromBlock)) if (l.seller === who) assert.ok(found.has(l.receiptId));
  }
  assert.deepEqual(await C.stateInvoiceIds(kit, getAddress("0x00000000000000000000000000000000000000aa")), []);

  const ss58 = "5FqGjqGutGqtLy7bJxjsYhS6r6LhQSQoFTnJRpWEs74FnXPC", me = "0x75EeA3704f9D0f71B51E76f09b7eBC2055735880";
  const before = wallets.selected();
  globalThis.window = { injectedWeb3: { "portaldot extension": { enable: async () => ({ accounts: { get: async () => [{ address: ss58 }] }, signer: {} }) } } };
  wallets.select({ id: "portaldot", name: "Portaldot Wallet", provider: W.portaldotProvider });
  const real = C.substrateModule.load;
  try {
    assert.equal(await C.connect(), me);
    assert.equal(own.ownNativeAddress(me), ss58); // its own account, never the padded address
    assert.equal(own.ownNativeAddress(ann), "");

    for (const refused of [() => C.issueInvoice(me, kit, { shares: "1", face: "1", kind: 0, note: "x" }), () => C.redeem(me, kit, 1), () => C.listShares(me, kit, 1, "1", "1"), () => C.cancelListing(me, kit, 1), () => C.deployKit(me)])
      await assert.rejects(refused(), /^Error: Use MetaMask or OKX for this$/);

    wallets.select(before);
    const { id } = await C.issueInvoice(ann, kit, { shares: "10", face: "1", kind: 0, note: "For Portaldot Wallet" });
    wallets.select({ id: "portaldot", name: "Portaldot Wallet", provider: W.portaldotProvider });

    let got, fail = false;
    C.substrateModule.load = async () => ({ sendWithPortaldot: async (call, progress) => {
      got = call;
      progress({ hash: "0xaa1", state: "pending" });
      if (fail) throw Object.assign(new Error("The transaction failed on-chain (revive.ContractReverted)."), { hash: "0xaa1", block: 2 });
      return { hash: "0xaa1", block: 1, fee: 5n };
    } });
    const states = [], blocks = []; const off = C.onTx((e) => { states.push(e.state); if (e.block !== undefined) blocks.push(e.block); });
    assert.deepEqual(await C.settle(me, kit, id), { hash: "0xaa1", value: E18 });
    assert.deepEqual([got.from, got.value, got.kit, got.action, got.data.slice(0, 10)], [ss58, E18, kit, `Pay invoice #${id}`, "0x8df82800"]);
    assert.deepEqual(walletTxsFor(1337, kit, me).map((t) => [t.action, t.id, t.value, t.status, t.block, t.fee]), [["settle", id, E18.toString(), "confirmed", 1, "5"]]);
    fail = true;
    await assert.rejects(C.settle(me, kit, id), (e) => e instanceof C.TxError && /ContractReverted.*tx 0xaa1/.test(C.explain(e)));
    assert.equal(walletTxsFor(1337, kit, me)[0].status, "failed");
    assert.deepEqual(states, ["pending", "pending"]); // progress reaches the app's toasts
    off();

    // refused before anything was sent: the Portaldot panel shows why, unless the person cancelled
    const flow = await vite.ssrLoadModule("/src/lib/signFlow.ts");
    flow.closeSign();
    C.substrateModule.load = async () => ({ sendWithPortaldot: async () => { throw new Error("Not enough tPOT for this transaction"); } });
    await assert.rejects(C.settle(me, kit, id), /Not enough tPOT/);
    assert.deepEqual([flow.signState().step, flow.signState().error, flow.signState().review], ["failed", "Not enough tPOT for this transaction", undefined]);
    flow.closeSign();
    C.substrateModule.load = async () => ({ sendWithPortaldot: async () => { throw Object.assign(new Error("Request rejected."), { name: "UserRejectedRequestError" }); } });
    await assert.rejects(C.settle(me, kit, id), /rejected/);
    assert.equal(flow.signState(), null);
    await assert.rejects(C.settle(ann, kit, id), /account in Portaldot Wallet changed/);

    // MetaMask and OKX: the block a transaction landed in comes with its event, for the explorer link
    wallets.select(before);
    const mined = []; const stop = C.onTx((e) => mined.push([e.state, typeof e.block]));
    const { hash } = await C.issueInvoice(ann, kit, { shares: "1", face: "1", kind: 0, note: "block" });
    stop();
    assert.deepEqual(mined, [["pending", "undefined"], ["confirmed", "number"]]);
    assert.equal((await C.txSender(hash))?.toLowerCase(), ann.toLowerCase()); // how an older History row without a wallet finds its owner
    assert.equal(await C.txSender(`0x${"9".repeat(64)}`), undefined);
  } finally { C.substrateModule.load = real; wallets.select(before); delete globalThis.window; }
});

test("another contract or an empty address is refused as not this PotKit", async () => {
  await assert.rejects(C.loadRows(bob), (e) => C.isNoCode(e));
});
