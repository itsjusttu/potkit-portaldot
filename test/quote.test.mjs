import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { NETWORKS } from "../src/lib/netconfig.js";

const load = (f) => import("data:text/javascript;base64," + Buffer.from(transformSync(readFileSync(new URL(f, import.meta.url), "utf8"), { loader: "ts", format: "esm" }).code).toString("base64"));
const { afterFees, belowFace, buyNeeds, quickQuote } = await load("../src/lib/quote.ts");
const E18 = 10n ** 18n, m = (n) => (E18 * BigInt(n)) / 1000n; // thousandths of a token
const honest = { name: "honest", price: m(9), remaining: 90n, face: E18, supply: 100n, block: 1n }; // 10% below face
const bait = { name: "bait", price: m(5), remaining: 1_000_000n, face: E18 / 1_000_000n, supply: 1_000_000n, block: 2n };
const names = (q) => q.map((f) => [f.item.name, f.amount]);

test("quick buy: a near-worthless invoice with a lower price per share gets nothing (audit finding 1)", () => {
  const q = quickQuote([bait, honest], m(500));
  assert.deepEqual(names(q), [["honest", 55n]]); // the old rule bought 100 bait shares for 0.5
  assert.deepEqual([q[0].cost, q[0].payout], [m(495), m(550)]);
  assert.deepEqual(quickQuote([bait], m(500)), []);
});

test("quick buy: ranked by price against face value, then older first, and the budget runs on to the next listing", () => {
  const deep = { name: "deep", price: m(80), remaining: 2n, face: 10n * E18, supply: 100n, block: 3n }; // 20% below, dearer per share
  const twin = { ...honest, name: "twin", block: 9n };
  assert.deepEqual(names(quickQuote([twin, honest, deep], m(1000))), [["deep", 2n], ["honest", 90n], ["twin", 3n]]);
});

test("quick buy: listings at or above face value, sold out, or without terms are never quoted", () => {
  const at = { ...honest, price: m(10) }, above = { ...honest, price: m(11) };
  assert.deepEqual([at, above, { ...honest, face: 0n }, { ...honest, supply: 0n }, { ...honest, price: 0n }].map(belowFace), [false, false, false, false, false]);
  assert.deepEqual(quickQuote([at, above, { ...honest, remaining: 0n }, { ...honest, face: 0n }], E18), []);
  assert.deepEqual(quickQuote([honest], m(9) - 1n), []); // less than one share
  // below face before rounding (3 < 10/3), but one share pays out 3 wei, no more than it costs
  assert.deepEqual(quickQuote([{ name: "round", price: 3n, remaining: 1n, face: 10n, supply: 3n, block: 1n }], 3n), []);
});

test("quick buy: over random listings it never exceeds the budget or a listing, and every fill pays out more than it costs", () => {
  let s = 7; const r = (n) => BigInt((s = (s * 48271) % 2147483647) % n);
  for (let i = 0; i < 2000; i++) {
    const items = Array.from({ length: 5 }, (_, k) => ({ name: String(k), price: r(50), remaining: r(40), face: r(3000), supply: r(100), block: r(9) })), budget = r(4000);
    const q = quickQuote(items, budget);
    assert.ok(q.reduce((t, f) => t + f.cost, 0n) <= budget);
    for (const f of q) assert.ok(f.amount > 0n && f.amount <= f.item.remaining && f.cost === f.amount * f.item.price && f.payout > f.cost);
  }
});

test("the cost shown before buying: price, one deposit per new invoice, one fee per transaction (audit finding 4)", () => {
  const rates = NETWORKS.mainnet.costs;
  const one = buyNeeds(m(500), 1, 1, rates);
  assert.deepEqual([one.deposit, one.fee], [(E18 * 7695n) / 10000n, (E18 * 223n) / 10000n]);
  assert.equal(one.total, (E18 * 12918n) / 10000n); // 0.5 + 0.7918, the total measured for a purchase on the testnet
  assert.equal(buyNeeds(m(500), 0, 1, rates).total, (E18 * 5223n) / 10000n); // already holds shares: no new slot
  const two = buyNeeds(0n, 1, 2, rates); // two sellers of the same invoice
  assert.deepEqual([two.deposit, two.fee], [one.deposit, 2n * one.fee]);
});

test("profit after fees: a small purchase below face value still loses once buying and claiming are paid for", () => {
  for (const { costs } of Object.values(NETWORKS)) {
    const small = afterFees(m(90), m(100), 1, 1, costs); // the purchase that showed "Estimated profit 0.01"
    assert.deepEqual([small.fees, small.net], [(E18 * 373n) / 10000n, -(E18 * 273n) / 10000n]);
    const big = afterFees(m(495), m(550), 1, 1, costs);
    assert.equal(big.net, (E18 * 177n) / 10000n);
    assert.equal(afterFees(m(100), m(100) + small.fees, 1, 1, costs).net, 0n); // exactly break-even is not a loss
  }
});

test("profit after fees: one buy fee per transaction, one claim fee per invoice, nothing for an empty quote", () => {
  const rates = NETWORKS.mainnet.costs, one = afterFees(0n, 0n, 1, 1, rates);
  const twoSellers = afterFees(0n, 0n, 2, 1, rates), twoInvoices = afterFees(0n, 0n, 2, 2, rates);
  assert.equal(twoSellers.claimFee, one.claimFee);
  assert.equal(twoSellers.fees - one.fees, one.fees - one.claimFee);
  assert.equal(twoInvoices.fees, 2n * one.fees);
  assert.deepEqual(afterFees(0n, 0n, 0, 0, rates), { gain: 0n, claimFee: 0n, fees: 0n, net: 0n });
});
