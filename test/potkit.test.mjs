// PotKit D against a local EVM (ganache). The contract reverts without reasons, so every "must revert" check has a
// matching control: the same call with only the offending thing fixed succeeds (in the same test or the one before).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ganache from "ganache";
import { createPublicClient, createWalletClient, custom, decodeAbiParameters, defineChain, encodeAbiParameters, encodeFunctionData, getAddress, keccak256, parseEventLogs } from "viem";

// POTKIT_ARTIFACTS points the tests at another build (used to check that they catch a deliberately broken contract)
const A = JSON.parse(readFileSync(process.env.POTKIT_ARTIFACTS ?? new URL("../src/generated/artifacts.json", import.meta.url), "utf8"));
const ABI = A.PotKit.abi;
const TOPIC = "0x9474b02fc45390e98fd94699500c2cb9403c4315f81209bfdf574aa18e8777b7";
const U40 = (1n << 40n) - 1n;
const M160 = (1n << 160n) - 1n;
const E18 = 10n ** 18n;

let provider, pub, wal, accounts;
before(async () => {
  provider = ganache.provider({ logging: { quiet: true }, chain: { hardfork: "shanghai" }, wallet: { deterministic: true, totalAccounts: 6, defaultBalance: 10_000 } });
  const chain = defineChain({ id: 1337, name: "local", nativeCurrency: { name: "E", symbol: "E", decimals: 18 }, rpcUrls: { default: { http: [] } } });
  const transport = custom({ request: (a) => (a.method.startsWith("wallet_") ? Promise.reject(Object.assign(new Error("no"), { code: -32601 })) : provider.request(a)) }, { retryCount: 0 });
  pub = createPublicClient({ chain, transport });
  wal = createWalletClient({ chain, transport });
  accounts = (await provider.request({ method: "eth_accounts" })).map((a) => getAddress(a));
});
after(async () => { await provider?.disconnect(); });

// ---- helpers ---------------------------------------------------------------
const receipt = async (hash) => {
  const r = await pub.waitForTransactionReceipt({ hash });
  assert.equal(r.status, "success");
  return r;
};
const deployBytes = async (abi, bytecode) => (await receipt(await wal.deployContract({ abi, bytecode, account: accounts[0], gas: 3_000_000n }))).contractAddress;
const deploy = async () => getAddress(await deployBytes(ABI, A.PotKit.bytecode));
const proxy = async () => getAddress(await deployBytes(A.TestReceiver.abi, A.TestReceiver.bytecode));

const data = (fn, args) => encodeFunctionData({ abi: ABI, functionName: fn, args });
const send = async (kit, who, fn, args, value = 0n) => receipt(await wal.sendTransaction({ to: kit, data: data(fn, args), value, account: who, gas: 1_000_000n, chain: null }));
/** the call reverts (eth_call) */
const fails = (kit, who, fn, args, value = 0n) => assert.rejects(pub.call({ account: who, to: kit, data: data(fn, args), value }), /revert/i, `${fn}(${args.join(", ")}) value ${value} should revert`);
/** the call succeeds (eth_call) */
const works = (kit, who, fn, args, value = 0n) => pub.call({ account: who, to: kit, data: data(fn, args), value });

const P = A.TestReceiver.abi;
/** make the proxy contract `p` call PotKit */
const via = async (p, kit, fn, args, value = 0n) => receipt(await wal.writeContract({ address: p, abi: P, functionName: "exec", args: [kit, data(fn, args)], value, account: accounts[0], gas: 1_500_000n }));
const viaFails = (p, kit, fn, args, value = 0n) => assert.rejects(pub.simulateContract({ address: p, abi: P, functionName: "exec", args: [kit, data(fn, args)], value, account: accounts[0] }), /revert/i);
const proxySet = async (p, functionName, args) => receipt(await wal.writeContract({ address: p, abi: P, functionName, args, account: accounts[0], gas: 1_000_000n }));

const word = (v) => BigInt(v);
const kk = (a, b) => keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [word(a), word(b)]));
// ganache answers "0x" for an empty slot
const slot = async (kit, s) => { const v = await pub.getStorageAt({ address: kit, slot: s }); return v && v !== "0x" ? BigInt(v) : 0n; };
const slotIssuer = (id) => kk(id, 1);
const slotInvoice = (id) => kk(id, 2);
const slotBal = (id, who) => kk(kk(id, 3), BigInt(who));
const slotList = (id, seller) => kk(kk(id, 4), BigInt(seller));
const invoice = async (kit, id) => {
  const [a, t] = await Promise.all([slot(kit, slotIssuer(id)), slot(kit, slotInvoice(id))]);
  return { exists: t !== 0n, issuer: a & M160, face: a >> 160n, units: t & U40, claimed: (t >> 40n) & U40, due: (t >> 80n) & U40, block: (t >> 120n) & U40, settled: t >> 255n === 1n };
};
const balOf = (kit, id, who) => slot(kit, slotBal(id, who));
const listingOf = async (kit, id, seller) => { const w = await slot(kit, slotList(id, seller)); return { word: w, price: w >> 64n, amount: w & U40 }; };
const money = (who) => pub.getBalance({ address: who });
const now = async () => (await pub.getBlock()).timestamp;

/** create an invoice and return its id */
async function issue(kit, who, { units = 100n, face = E18, due = 0n, kind = 0n, note = "Invoice 042" } = {}) {
  const r = await send(kit, who, "issue", [units, face, due, kind, note]);
  return BigInt(r.logs[0].topics[1]);
}

// ---- issue ------------------------------------------------------------------
test("issue: storage layout, the log carries face, due, kind and the note, and ids are never reused", async () => {
  const [, ann] = accounts;
  const kit = await deploy();
  const due = (await now()) + 3600n;
  const note = "Invoice 042: \"quoted\" \\ back and a long tail that needs more than one word — £";
  const { result } = await pub.call({ account: ann, to: kit, data: data("issue", [100n, E18, due, 2n, note]) }).then((x) => ({ result: BigInt(x.data) }));
  assert.equal(result, 1n);
  const r = await send(kit, ann, "issue", [100n, E18, due, 2n, note]);
  const inv = await invoice(kit, 1n);
  assert.deepEqual({ ...inv }, { exists: true, issuer: BigInt(ann), face: E18, units: 100n, claimed: 0n, due, block: r.blockNumber, settled: false });
  assert.equal(await balOf(kit, 1n, ann), 100n);
  assert.equal(await slot(kit, `0x${"0".repeat(64)}`), 1n);

  const [log] = r.logs;
  assert.equal(log.topics[0], TOPIC);
  assert.equal(BigInt(log.topics[1]), 1n);
  assert.equal(getAddress(`0x${log.topics[2].slice(26)}`), ann);
  assert.equal(BigInt(log.data.slice(0, 66)), 1n, "kind 1");
  const args = decodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "string" }], `0x${log.data.slice(66)}`);
  assert.deepEqual([...args], [100n, E18, due, 2n, note]);
  // the declared event ABI still decodes its four words from the longer data
  assert.equal(parseEventLogs({ abi: ABI, logs: r.logs })[0].args.kind, 1n);
  assert.equal(await issue(kit, ann), 2n);
  await send(kit, ann, "redeem", [2n]);
  assert.equal(await issue(kit, ann), 3n);
});

test("issue: bounds on units, face value and due date", async () => {
  const [, ann] = accounts;
  const kit = await deploy();
  const t = await now();
  const call = (units, face, due) => ["issue", [units, face, due, 0n, "x"]];
  for (const [u, f, d] of [[0n, E18, 0n], [10n ** 12n + 1n, E18, 0n], [1n << 41n, E18, 0n], [10n, 0n, 0n], [10n, 1n << 96n, 0n], [10n, E18, t - 10n], [10n, E18, 1n << 40n]])
    await fails(kit, ann, ...call(u, f, d));
  for (const [u, f, d] of [[1n, 1n, 0n], [10n ** 12n, (1n << 96n) - 1n, (1n << 40n) - 1n]]) await works(kit, ann, ...call(u, f, d));
});

test("no POT can get stuck: functions that take none refuse it, unknown selectors and plain transfers revert", async () => {
  const [, ann, bob] = accounts;
  const kit = await deploy();
  const id = await issue(kit, ann);
  await fails(kit, ann, "issue", [1n, 1n, 0n, 0n, "x"], 1n);
  await fails(kit, ann, "list", [id, 1n, 1n], 1n);
  await fails(kit, ann, "redeem", [id], 1n);
  await works(kit, ann, "redeem", [id]);
  await send(kit, ann, "list", [id, 5n, 10n]);
  await fails(kit, ann, "cancel", [id], 1n);
  await works(kit, ann, "cancel", [id]);
  await send(kit, bob, "settle", [id], E18);
  await send(kit, ann, "cancel", [id]);
  await fails(kit, ann, "claim", [id], 1n);
  await works(kit, ann, "claim", [id]);
  await assert.rejects(pub.call({ account: ann, to: kit, value: 1n }), /revert/i);
  await assert.rejects(pub.call({ account: ann, to: kit, data: "0x12345678" }), /revert/i);
});

// ---- market -----------------------------------------------------------------
test("list: only shares you hold, sane price, one open listing per seller", async () => {
  const [, ann, bob] = accounts;
  const kit = await deploy();
  const id = await issue(kit, ann);
  await fails(kit, bob, "list", [id, 5n, 1n]); // holds nothing
  await fails(kit, ann, "list", [id, 5n, 101n]);
  await fails(kit, ann, "list", [id, 5n, 0n]);
  await fails(kit, ann, "list", [id, 0n, 10n]);
  await fails(kit, ann, "list", [id, 1n << 96n, 10n]);
  await fails(kit, ann, "list", [id + 1n, 5n, 10n]); // no such invoice
  await send(kit, ann, "list", [id, (1n << 96n) - 1n, 10n]);
  assert.deepEqual(await listingOf(kit, id, ann).then((l) => [l.price, l.amount]), [(1n << 96n) - 1n, 10n]);
  assert.equal(await balOf(kit, id, ann), 90n);
  await fails(kit, ann, "list", [id, 5n, 10n]); // already open
});

test("buy: exact value, never more than listed, the seller is paid in the same transaction", async () => {
  const [, ann, bob] = accounts;
  const kit = await deploy();
  const id = await issue(kit, ann);
  await send(kit, ann, "list", [id, 7n * 10n ** 15n, 40n]);
  const price = 7n * 10n ** 15n;
  await fails(kit, bob, "buy", [id, ann, 41n], price * 41n);
  await fails(kit, bob, "buy", [id, ann, 0n], 0n);
  await fails(kit, bob, "buy", [id, ann, 10n], price * 10n - 1n);
  await fails(kit, bob, "buy", [id, ann, 10n], price * 10n + 1n);
  await fails(kit, bob, "buy", [id, bob, 1n], price); // bob has no listing
  const before = await money(ann);
  await send(kit, bob, "buy", [id, ann, 10n], price * 10n);
  assert.equal((await money(ann)) - before, price * 10n);
  assert.equal(await balOf(kit, id, bob), 10n);
  assert.equal((await listingOf(kit, id, ann)).amount, 30n);
  await fails(kit, bob, "buy", [id, ann, 31n], price * 31n);
  await send(kit, bob, "buy", [id, ann, 30n], price * 30n);
  const l = await listingOf(kit, id, ann);
  assert.deepEqual([l.amount, l.price], [0n, price], "sold out, but the slot stays for its owner to clear");
  assert.notEqual(l.word, 0n);
  await fails(kit, bob, "buy", [id, ann, 1n], price);
  assert.equal(await money(kit), 0n);
  // a sold-out listing can be replaced, or closed
  await send(kit, ann, "list", [id, price * 2n, 5n]);
  await send(kit, ann, "cancel", [id]);
  assert.equal((await listingOf(kit, id, ann)).word, 0n);
});

test("buy: an old price cannot be charged after the seller re-lists", async () => {
  const [, ann, bob] = accounts;
  const kit = await deploy();
  const id = await issue(kit, ann);
  await send(kit, ann, "list", [id, 5n, 10n]);
  await send(kit, ann, "cancel", [id]);
  await send(kit, ann, "list", [id, 6n, 10n]);
  await fails(kit, bob, "buy", [id, ann, 10n], 50n);
  await works(kit, bob, "buy", [id, ann, 10n], 60n);
});

test("buy and list are refused after settlement (the listed price would be below the payout)", async () => {
  const [, ann, bob, carol] = accounts;
  const kit = await deploy();
  const id = await issue(kit, ann);
  await send(kit, ann, "list", [id, 5n, 40n]);
  await works(kit, bob, "buy", [id, ann, 1n], 5n);
  await send(kit, carol, "settle", [id], E18);
  await fails(kit, bob, "buy", [id, ann, 1n], 5n);
  await fails(kit, ann, "list", [id, 5n, 1n]);
  // an id that only differs in its top bits names no invoice and no listing
  for (const alias of [id + (1n << 248n), id + (1n << 255n)]) {
    await fails(kit, bob, "buy", [alias, ann, 1n], 5n);
    await fails(kit, ann, "list", [alias, 5n, 1n]);
    await fails(kit, ann, "cancel", [alias]);
    await fails(kit, ann, "claim", [alias]);
    await fails(kit, ann, "redeem", [alias]);
    await fails(kit, carol, "settle", [alias], E18);
  }
});

test("cancel: only your own listing, once; it also works after settlement and returns only the unsold shares", async () => {
  const [, ann, bob, carol] = accounts;
  const kit = await deploy();
  const id = await issue(kit, ann);
  await send(kit, ann, "list", [id, 5n, 40n]);
  await fails(kit, bob, "cancel", [id]); // not the seller: bob has no listing
  await send(kit, bob, "buy", [id, ann, 15n], 75n);
  await fails(kit, bob, "cancel", [id]); // still not the seller, although bob now holds shares
  assert.equal((await listingOf(kit, id, ann)).amount, 25n);
  await send(kit, carol, "settle", [id], E18);
  await send(kit, ann, "cancel", [id]);
  assert.equal(await balOf(kit, id, ann), 85n);
  await fails(kit, ann, "cancel", [id]);
});

// ---- settlement -------------------------------------------------------------
test("settle: exactly the face value, once, only for an existing invoice", async () => {
  const [, ann, bob] = accounts;
  const kit = await deploy();
  const face = 123_456_789n;
  const id = await issue(kit, ann, { face });
  for (const v of [0n, face - 1n, face + 1n]) await fails(kit, bob, "settle", [id], v);
  await fails(kit, bob, "settle", [id + 1n], face);
  await fails(kit, bob, "settle", [id + 1n], 0n);
  await send(kit, bob, "settle", [id], face);
  assert.equal((await invoice(kit, id)).settled, true);
  assert.equal(await money(kit), face);
  await fails(kit, bob, "settle", [id], face);
  const gone = await issue(kit, ann, { face });
  await send(kit, ann, "redeem", [gone]);
  await fails(kit, bob, "settle", [gone], face);
  await fails(kit, bob, "settle", [gone], 0n);
});

test("claim: not before settlement, not twice, not without shares, and listed shares only after cancel", async () => {
  const [, ann, bob, carol, dave] = accounts;
  const kit = await deploy();
  // another settled invoice keeps POT in the contract, so an early claim cannot fail just because the pool is empty
  const funded = await issue(kit, dave, { face: 10n * E18 });
  await send(kit, carol, "settle", [funded], 10n * E18);
  const id = await issue(kit, ann);
  await send(kit, ann, "list", [id, 5n, 40n]);
  await send(kit, bob, "buy", [id, ann, 30n], 150n);
  await fails(kit, bob, "claim", [id]); // not settled
  await fails(kit, ann, "claim", [id]);
  await send(kit, carol, "settle", [id], E18);
  await fails(kit, dave, "claim", [id]); // no shares
  await fails(kit, carol, "claim", [id]); // paying gives no shares
  const bob0 = await money(bob);
  const r = await send(kit, bob, "claim", [id]);
  assert.equal((await money(bob)) - bob0 + r.gasUsed * r.effectiveGasPrice, (E18 * 30n) / 100n);
  await fails(kit, bob, "claim", [id]); // double claim
  await send(kit, ann, "claim", [id]); // ann's 60 free shares; the 10 still listed stay in escrow
  assert.equal(await money(kit), 10n * E18 + (E18 * 10n) / 100n);
  await fails(kit, ann, "claim", [id]);
  await send(kit, ann, "cancel", [id]);
  await send(kit, ann, "claim", [id]);
  assert.equal(await money(kit), 10n * E18);
  assert.equal((await invoice(kit, id)).claimed, 100n);
});

test("redeem: only the issuer; before settlement with every share, after it once every share is claimed", async () => {
  const [, ann, bob, carol] = accounts;
  const kit = await deploy();
  const id = await issue(kit, ann);
  await fails(kit, bob, "redeem", [id]);
  await works(kit, ann, "redeem", [id]);
  await send(kit, ann, "list", [id, 5n, 1n]);
  await fails(kit, ann, "redeem", [id]); // one share is in escrow
  await send(kit, bob, "buy", [id, ann, 1n], 5n);
  await fails(kit, ann, "redeem", [id]); // one share is with bob
  await fails(kit, bob, "redeem", [id]); // holding shares does not make bob the issuer
  await send(kit, carol, "settle", [id], E18);
  await fails(kit, ann, "redeem", [id]); // nothing claimed
  await send(kit, ann, "claim", [id]);
  await fails(kit, ann, "redeem", [id]); // bob has not claimed
  await send(kit, bob, "claim", [id]);
  await fails(kit, bob, "redeem", [id]);
  await send(kit, ann, "redeem", [id]);
  assert.deepEqual([await slot(kit, slotIssuer(id)), await slot(kit, slotInvoice(id)), await slot(kit, slotBal(id, ann)), await slot(kit, slotBal(id, bob))], [0n, 0n, 0n, 0n]);
  await fails(kit, ann, "redeem", [id]);
  // the sold-out listing was ann's: ann can still close it and get that deposit back
  assert.notEqual((await listingOf(kit, id, ann)).word, 0n);
  await send(kit, ann, "cancel", [id]);
  assert.equal((await listingOf(kit, id, ann)).word, 0n);
  assert.equal(await balOf(kit, id, ann), 0n);
});

// ---- rounding ---------------------------------------------------------------
test("rounding: payouts add up to exactly the face value for awkward face / share ratios and any claim order", async () => {
  const [, ann, ...others] = accounts;
  const kit = await deploy();
  for (const [face, parts] of [[1n, [1n, 1n, 1n]], [10n, [3n, 3n, 1n]], [100n, [1n, 2n, 4n]], [E18, [333333n, 1n, 7n]], [(1n << 96n) - 1n, [999_999_999_999n - 2n, 1n, 1n]], [5n, [1000n, 1000n, 1001n]]]) {
    for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0]]) {
      const units = parts.reduce((a, b) => a + b, 0n);
      // the largest face value is more than the test wallets hold: scale the wallets
      await provider.request({ method: "evm_setAccountBalance", params: [others[3], `0x${(1n << 100n).toString(16)}`] });
      const id = await issue(kit, ann, { face, units });
      const holders = others.slice(0, 3);
      for (let i = 0; i < 3; i++) { await send(kit, ann, "list", [id, 1n, parts[i]]); await send(kit, holders[i], "buy", [id, ann, parts[i]], parts[i]); }
      await send(kit, others[3], "settle", [id], face);
      let paid = 0n, burned = 0n;
      for (const i of order) {
        const before = await money(holders[i]);
        const r = await send(kit, holders[i], "claim", [id]);
        const got = (await money(holders[i])) - before + r.gasUsed * r.effectiveGasPrice;
        assert.equal(got, (face * (burned + parts[i])) / units - (face * burned) / units);
        const floor = (face * parts[i]) / units;
        assert.ok(got === floor || got === floor + 1n, "within one wei of the exact share");
        paid += got; burned += parts[i];
      }
      assert.equal(paid, face);
      assert.equal(await money(kit), 0n);
      await send(kit, ann, "redeem", [id]);
    }
  }
});

// ---- contracts that refuse POT, re-entrancy ----------------------------------
test("a seller that refuses POT: its listing cannot be bought, and only that seller is affected", async () => {
  const [, ann, bob, carol] = accounts;
  const kit = await deploy();
  const shop = await proxy();
  const id = await issue(kit, ann);
  await send(kit, ann, "list", [id, 5n, 20n]);
  await via(shop, kit, "buy", [id, ann, 20n], 100n);
  await via(shop, kit, "list", [id, 9n, 20n]);
  await proxySet(shop, "setRefuse", [true]);
  await fails(kit, bob, "buy", [id, shop, 5n], 45n);
  assert.deepEqual([(await listingOf(kit, id, shop)).amount, await balOf(kit, id, bob)], [20n, 0n], "nothing moved");
  // everyone else trades and is paid as usual
  await send(kit, ann, "list", [id, 5n, 10n]);
  await send(kit, bob, "buy", [id, ann, 10n], 50n);
  // the seller can always take its shares back
  await via(shop, kit, "cancel", [id]);
  assert.equal(await balOf(kit, id, shop), 20n);
});

test("a holder that refuses POT: only its own payout waits; others are paid; the issuer's redeem waits for it", async () => {
  const [, ann, bob, carol] = accounts;
  const kit = await deploy();
  const holder = await proxy();
  const id = await issue(kit, ann);
  await send(kit, ann, "list", [id, 5n, 40n]);
  await via(holder, kit, "buy", [id, ann, 25n], 125n);
  await send(kit, bob, "buy", [id, ann, 15n], 75n);
  await proxySet(holder, "setRefuse", [true]);
  await send(kit, carol, "settle", [id], E18);
  await viaFails(holder, kit, "claim", [id]);
  await send(kit, bob, "claim", [id]);
  await send(kit, ann, "claim", [id]);
  assert.equal(await money(kit), (E18 * 25n) / 100n, "exactly the refusing holder's part is left");
  assert.equal(await balOf(kit, id, holder), 25n);
  // KNOWN LIMIT (reported to the owner): while a holder has not claimed, the issuer cannot clear the invoice, so the
  // issuer's storage deposit for it stays locked
  await fails(kit, ann, "redeem", [id]);
  await proxySet(holder, "setRefuse", [false]);
  await via(holder, kit, "claim", [id]);
  assert.equal(await money(kit), 0n);
  await send(kit, ann, "redeem", [id]);
});

test("re-entrancy: a payout recipient calling back cannot claim twice, buy more than listed or drain the pool", async () => {
  const [, ann, bob, carol] = accounts;
  const kit = await deploy();
  const p = await proxy();
  const flag = async () => [await pub.readContract({ address: p, abi: P, functionName: "hookRan" }), await pub.readContract({ address: p, abi: P, functionName: "hookOk" })];
  // a second invoice whose pool must never be touched
  const other = await issue(kit, bob, { face: 5n * E18 });
  await send(kit, carol, "settle", [other], 5n * E18);

  const id = await issue(kit, ann);
  await send(kit, ann, "list", [id, 5n, 50n]);
  await via(p, kit, "buy", [id, ann, 50n], 250n);
  // as a seller: re-enter cancel while being paid by buy
  await via(p, kit, "list", [id, 1000n, 20n]);
  await proxySet(p, "setHook", [kit, data("cancel", [id])]);
  await send(kit, bob, "buy", [id, p, 5n], 5000n);
  assert.deepEqual(await flag(), [true, true], "cancel inside the payment is allowed and sees the updated listing");
  assert.deepEqual([await balOf(kit, id, p), await balOf(kit, id, bob), (await listingOf(kit, id, p)).word], [45n, 5n, 0n]);
  // as a holder: re-enter claim while being paid by claim
  await send(kit, carol, "settle", [id], E18);
  await proxySet(p, "setHook", [kit, data("claim", [id])]);
  const before = await money(kit);
  await via(p, kit, "claim", [id]);
  assert.deepEqual(await flag(), [true, false], "the second claim reverts");
  assert.equal(before - (await money(kit)), (E18 * 45n) / 100n);
});

// ---- random lifecycles --------------------------------------------------------
/** deterministic pseudo-random numbers so a failure can be replayed with PROP_SEED */
function rng(seed) { let s = BigInt(seed) || 1n; return (n) => { s = (s * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n); return Number((s >> 16n) % BigInt(n)); }; }

test("random lifecycles: exact POT ledger, share conservation, and no slot is ever cleared by someone who did not create it", async () => {
  const seed = Number(process.env.PROP_SEED ?? 20261218), steps = Number(process.env.PROP_STEPS ?? 900);
  const R = rng(seed);
  const kit = await deploy();
  const users = accounts.slice(1, 5);
  const model = []; // invoices: { id, issuer, face, units, settled, claimed, paid, gone, bal: Map, list: Map }
  const creator = new Map(); // slot -> the sender of the transaction that made it non-zero
  let pool = 0n; // what the contract must hold
  let accepted = 0;
  const slotsOf = (id) => [slotIssuer(id), slotInvoice(id), ...users.flatMap((u) => [slotBal(id, u), slotList(id, u)])];
  const read = (id) => Promise.all(slotsOf(id).map((s) => slot(kit, s)));
  const get = (m, u) => m.get(u) ?? 0n;
  const count = {};

  for (let step = 0; step < steps; step++) {
    let who = users[R(users.length)];
    const open = model.filter((x) => !x.gone);
    const op = open.length < 1 || R(100) < 12 ? "issue" : ["list", "list", "list", "buy", "buy", "buy", "cancel", "cancel", "settle", "claim", "claim", "claim", "redeem", "redeem"][R(14)];
    // mostly an invoice that is still there and a wallet that has something to act on, sometimes anything at all
    let inv = op === "issue" ? null : R(10) ? open[R(open.length)] : model[R(model.length)];
    if (inv && R(4)) {
      const can = users.filter((u) => (op === "list" || op === "claim" ? (inv.bal.get(u) ?? 0n) > 0n : op === "cancel" ? inv.list.has(u) : false));
      if (can.length) who = can[R(can.length)];
    }
    let args, value = 0n, ok, apply;
    if (op === "issue") {
      const units = BigInt(1 + R(20)), face = BigInt(1 + R(1000)) * (R(2) ? 1n : 10n ** 15n);
      args = [units, face, 0n, 0n, "p"]; ok = true;
      apply = () => model.push({ id: BigInt(model.length + 1), issuer: who, face, units, settled: false, claimed: 0n, paid: 0n, gone: false, bal: new Map([[who, units]]), list: new Map() });
    } else if (op === "list") {
      const have = get(inv.bal, who), amount = BigInt(R(Number(have) + 3)), price = BigInt(R(50));
      const cur = inv.list.get(who);
      args = [inv.id, price, amount];
      ok = !inv.gone && !inv.settled && price > 0n && amount > 0n && amount <= have && !(cur && cur.amount > 0n);
      apply = () => { inv.bal.set(who, have - amount); inv.list.set(who, { price, amount }); };
    } else if (op === "buy") {
      const sellers = [...inv.list.keys()];
      const seller = sellers.length && R(10) ? sellers[R(sellers.length)] : users[R(users.length)];
      const l = inv.list.get(seller), amount = BigInt(R(Number(l?.amount ?? 0n) + 3));
      const wrong = R(8) === 0;
      value = (l?.price ?? 1n) * amount + (wrong ? 1n : 0n);
      args = [inv.id, seller, amount];
      ok = !inv.gone && !inv.settled && !!l && amount > 0n && amount <= l.amount && !wrong;
      apply = () => { l.amount -= amount; inv.bal.set(who, get(inv.bal, who) + amount); };
    } else if (op === "cancel") {
      const l = inv.list.get(who);
      args = [inv.id]; ok = !!l;
      apply = () => { inv.bal.set(who, get(inv.bal, who) + l.amount); inv.list.delete(who); };
    } else if (op === "settle") {
      const wrong = R(5) === 0 ? BigInt(R(2) ? 1 : -1) : 0n;
      args = [inv.id]; value = inv.face + wrong;
      ok = !inv.gone && !inv.settled && !wrong;
      apply = () => { inv.settled = true; pool += inv.face; };
    } else if (op === "claim") {
      const shares = get(inv.bal, who);
      args = [inv.id]; ok = !inv.gone && inv.settled && shares > 0n;
      apply = () => { const pay = (inv.face * (inv.claimed + shares)) / inv.units - (inv.face * inv.claimed) / inv.units; inv.claimed += shares; inv.paid += pay; pool -= pay; inv.bal.set(who, 0n); };
    } else {
      if (R(2)) inv = model[R(model.length)];
      const by = R(4) ? inv.issuer : who;
      args = [inv.id];
      ok = !inv.gone && by === inv.issuer && (inv.settled ? inv.claimed === inv.units : get(inv.bal, by) === inv.units);
      apply = () => { inv.gone = true; inv.bal.set(by, 0n); };
      await run(by);
      continue;
    }
    await run(who);

    async function run(sender) {
      const id = op === "issue" ? BigInt(model.length + 1) : inv.id;
      if (!ok) { await fails(kit, sender, op, args, value); return; }
      const before = await read(id);
      await send(kit, sender, op, args, value);
      apply();
      accepted++; count[op] = (count[op] ?? 0) + 1;
      const after_ = await read(id);
      slotsOf(id).forEach((s, i) => {
        if (before[i] === 0n && after_[i] !== 0n) creator.set(s, sender);
        if (before[i] !== 0n && after_[i] === 0n) assert.equal(sender, creator.get(s), `seed ${seed} step ${step}: ${op} by ${sender} cleared a slot created by ${creator.get(s)}`);
      });
      assert.equal(await money(kit), pool, `seed ${seed} step ${step}: ${op} pool`);
      const x = model[Number(id) - 1];
      if (!x.gone) {
        const chain = await invoice(kit, id);
        assert.equal(chain.claimed, x.claimed);
        const balances = await Promise.all(users.map((u) => balOf(kit, id, u)));
        const listed = await Promise.all(users.map(async (u) => (await listingOf(kit, id, u)).amount));
        users.forEach((u, i) => { assert.equal(balances[i], get(x.bal, u)); assert.equal(listed[i], x.list.get(u)?.amount ?? 0n); });
        assert.equal(balances.reduce((a, b) => a + b, 0n) + listed.reduce((a, b) => a + b, 0n) + x.claimed, x.units, "shares are conserved");
      }
    }
  }
  // finish everything: every holder can always get out without anyone's help, and nothing stays in the contract
  for (const x of model.filter((m) => !m.gone)) {
    if (!x.settled) { await send(kit, users[0], "settle", [x.id], x.face); x.settled = true; pool += x.face; }
    for (const u of users) {
      if (x.list.has(u)) { await send(kit, u, "cancel", [x.id]); x.bal.set(u, get(x.bal, u) + x.list.get(u).amount); x.list.delete(u); }
      if (get(x.bal, u) > 0n) await send(kit, u, "claim", [x.id]);
    }
    await send(kit, x.issuer, "redeem", [x.id]);
  }
  assert.equal(await money(kit), 0n, "no wei left");
  for (const x of model) for (const s of slotsOf(x.id)) {
    const v = await slot(kit, s);
    if (v !== 0n) assert.equal(v & U40, 0n, "only sold-out listings of redeemed invoices can remain, holding no shares");
  }
  assert.ok(accepted > 150, `only ${accepted} accepted`);
  for (const op of ["issue", "list", "buy", "cancel", "settle", "claim", "redeem"]) assert.ok((count[op] ?? 0) > 0, `${op} never happened (seed ${seed}): ${JSON.stringify(count)}`);
});
