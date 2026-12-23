// The profit rows and the loss warning that Quick buy and the Buy window of one listing share.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { NETWORKS } from "../src/lib/netconfig.js";

let vite, UI, afterFees;
const m = (n) => (10n ** 18n * BigInt(n)) / 1000n; // thousandths of a token
const text = (part, value) => renderToStaticMarkup(createElement(UI[part], { after: value })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
before(async () => {
  const store = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.localStorage ??= store; globalThis.sessionStorage ??= store;
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
  UI = await vite.ssrLoadModule("/src/tabs/FeeRows.tsx");
  ({ afterFees } = await vite.ssrLoadModule("/src/lib/quote.ts"));
});
after(() => vite?.close());
// one listing, one transaction, one claim: what the Buy window prices
const buy = (cost, payout) => afterFees(m(cost), m(payout), 1, 1, NETWORKS.testnet.costs);

test("buy window: the profit is after the buy and claim fees, and a loss is said in words", () => {
  const small = buy(90, 100); // 10 shares at 0.009 of an invoice that pays 0.01 a share: the old "Estimated spread 0.01"
  assert.match(text("FeeRows", small), /Claim fee, paid later ≈ 0\.015 tPOT Est\. profit after fees ≈ -0\.0273 tPOT/);
  assert.match(text("LossNote", small), /^Loss after fees\. .*loses about 0\.0273 tPOT: .*cost about 0\.0373 tPOT in network fees, and the shares earn 0\.01 tPOT\.$/);
  const big = buy(495, 550);
  assert.match(text("FeeRows", big), /Est\. profit after fees ≈ 0\.0177 tPOT/);
  assert.equal(text("LossNote", big), "");
  assert.equal(text("LossNote", null), ""); // no amount typed yet
  assert.match(text("FeeRows", null), /— .*—$/);
});

test("buy window: a listing at or above face value, which Quick buy never offers, is a loss before any fee", () => {
  assert.match(text("LossNote", buy(100, 100)), /loses about 0\.0373 tPOT: .*the shares pay out no more than their price\.$/);
  assert.match(text("LossNote", buy(120, 100)), /loses about 0\.0573 tPOT: .*the shares pay out 0\.02 tPOT less than their price\.$/);
  // both purchase windows show the shared rows and the warning
  const trade = readFileSync(new URL("../src/tabs/Trade.tsx", import.meta.url), "utf8");
  for (const used of ["<FeeRows after={quoteNet}", "<LossNote after={quoteNet}", "<FeeRows after={buyNet}", "<LossNote after={buyNet}"]) assert.ok(trade.includes(used), used);
});
