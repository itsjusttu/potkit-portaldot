// The status box, the fees of the wallet in use, who a saved History row belongs to, and the two style rules that keep
// side panels usable.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "vite";

let vite, Box, Q, Log, N;
before(async () => {
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
  [Box, Q, Log, N] = await Promise.all(["lib/txBox.ts", "lib/quote.ts", "lib/localLog.ts", "lib/netconfig.js"].map((m) => vite.ssrLoadModule(`/src/${m}`)));
});
after(async () => { await vite?.close(); });

test("the status box never covers the review, and for Portaldot Wallet waits until something was sent", () => {
  const at = (o) => Box.txBoxVisible({ shown: true, portaldot: false, sent: false, panelOpen: false, ...o });
  assert.equal(at({}), true); // MetaMask: "Confirm in your wallet" as before
  assert.equal(at({ portaldot: true }), false); // Buy or Claim clicked, not signed yet
  assert.equal(at({ portaldot: true, sent: true }), true);
  assert.equal(at({ portaldot: true, sent: true, panelOpen: true }), false); // the panel shows the same steps
  assert.equal(at({ shown: false, sent: true }), false);
});

test("Portaldot Wallet's estimates use its own fees; MetaMask and OKX keep theirs", () => {
  const E18 = 10n ** 18n, cost = (9n * E18) / 1000n, payout = E18 / 100n; // one share: 0.009 paid, 0.01 back
  for (const key of ["testnet", "mainnet"]) {
    const costs = N.resolveNetwork({ VITE_NETWORK: key }).costs;
    assert.equal(Q.walletRates(costs, false), costs);
    const mine = Q.walletRates(costs, true);
    assert.equal(Q.afterFees(cost, payout, 1, 1, mine).net, -42_006_000_000_000_000n); // what buying and claiming really cost
    assert.equal(Q.afterFees(cost, payout, 1, 1, costs).net, -36_300_000_000_000_000n);
    assert.equal(Q.buyNeeds(cost, 1, 1, mine).total, 803_803_000_000_000_000n);
  }
});

test("History shows a saved row only to the wallet that made it", () => {
  const mine = "0x75EeA3704f9D0f71B51E76f09b7eBC2055735880", other = "0xd1AffC3b88E23bCBfF209b36267744f8e2035BFB";
  const row = (action, extra) => ({ at: "2026-12-25T00:00:00Z", action, detail: "", ...extra });
  const log = [row("a", { from: mine.toLowerCase(), hash: "0x01" }), row("b", { from: other, hash: "0x02" }), row("old", { hash: "0x03" }), row("signature only", {})];
  assert.deepEqual(Log.ownLog(log, mine).map((l) => l.action), ["a"]);
  assert.deepEqual(Log.ownLog(log, ""), []);
  assert.deepEqual(Log.unknownSenders(log), ["0x03"]);
  const filled = Log.withSenders(log, new Map([["0x03", mine]]));
  assert.deepEqual(Log.ownLog(filled, mine).map((l) => l.action), ["a", "old"]);
  assert.equal(Log.withSenders(log, new Map([["0x09", mine]])), log); // nothing new: the same list, so nothing is saved again
});

test("side panels stay pinned to the window, and the light claim row has its own colours", () => {
  const css = readFileSync(new URL("../src/styles/clean.css", import.meta.url), "utf8");
  // a transform left on .tabbody by its entrance animation turns it into the frame of every fixed panel inside it
  assert.match(css, /\.tabbody \{ animation-fill-mode: backwards; \}/);
  assert.match(css, /\[data-theme="light"\] \.shell \.pf2-claim \.rtable tbody tr[^{]*\{ background: var\(--bk-surface\)/);
});
