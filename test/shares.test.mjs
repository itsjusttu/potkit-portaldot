import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

const code = transformSync(readFileSync(new URL("../src/lib/shares.ts", import.meta.url), "utf8"), { loader: "ts", format: "esm" }).code;
const shares = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
const E18 = 10n ** 18n;
const { eventText } = shares;
// the formatter also handles amounts with decimals; PotKit's own shares are whole numbers (the default, checked at the end)
const fmtShares = (raw, d = 18) => shares.fmtShares(raw, d);
const shareUnit = (raw) => shares.shareUnit(raw, 18);
const approxShares = (raw) => shares.approxShares(raw, 18);

test("share format: the long values seen on the live app are shortened to 2 decimals", () => {
  assert.equal(fmtShares(11_111_111_111_111_111_111n), "11.11");
  assert.equal(fmtShares(487_888_888_888_888_888_889n), "487.89");
});

test("share format: zero, whole numbers and exactly 18 digits of fraction", () => {
  assert.equal(fmtShares(0n), "0");
  assert.equal(fmtShares(E18), "1");
  assert.equal(fmtShares(100n * E18), "100");
  assert.equal(fmtShares(1_500_000_000_000_000_000n), "1.5");
  assert.equal(fmtShares(1_234_567_890_123_456_789n), "1.23");
});

test("share format: very large supplies keep thousands separators (up to the 10^12 unit limit)", () => {
  assert.equal(fmtShares(1_000_000n * E18), "1,000,000");
  assert.equal(fmtShares(10n ** 12n * E18), "1,000,000,000,000");
  assert.equal(fmtShares(1_234_567n * E18 + 5n * 10n ** 17n), "1,234,567.5");
});

test("share format: below 1 share it uses 4 decimals, and a non-zero amount never shows as 0", () => {
  assert.equal(fmtShares(12_345_678_901_234_567n), "0.0123");
  assert.equal(fmtShares(10n ** 14n), "0.0001");
  assert.equal(fmtShares(1n), "<0.0001");
  assert.equal(fmtShares(49_999_999_999_999n), "<0.0001");
  assert.equal(fmtShares(999_999_999_999_999_999n), "1");
});

test("share format: rounds half up, carries into the whole part, handles negatives and other decimals", () => {
  assert.equal(fmtShares(1_005_000_000_000_000_000n), "1.01");
  assert.equal(fmtShares(1_999_500_000_000_000_000n), "2");
  assert.equal(fmtShares(-5n * 10n ** 17n), "-0.5");
  assert.equal(fmtShares(1_500_000n, 6), "1.5");
});

test("event text: listings and buys are rebuilt with whole shares, other events keep their text", () => {
  assert.equal(eventText({ kind: "buy", id: 4, amount: 1_500n, text: "x" }), "1,500 shares of #4 bought");
  assert.equal(eventText({ kind: "list", id: 4, amount: 1n, text: "x" }), "1 share of #4 listed");
  assert.equal(eventText({ kind: "list", id: 4, text: "kept" }), "kept");
  assert.equal(eventText({ kind: "settle", id: 4, amount: 1n, text: "#4 settled" }), "#4 settled");
});

test("share unit follows the displayed number: singular when the amount is shown as 1", () => {
  assert.equal(shareUnit(E18), "share");
  for (const raw of [E18 + 4n * 10n ** 15n, E18 - 10n ** 13n]) { // 1.004 and 0.99999 are both displayed as "1"
    assert.equal(fmtShares(raw), "1");
    assert.equal(shareUnit(raw), "share");
  }
  assert.equal(shareUnit(E18 + 6n * 10n ** 15n), "shares"); // 1.006 is displayed as 1.01
  assert.equal(shareUnit(0n), "shares");
  assert.equal(shareUnit(5n * 10n ** 17n), "shares");
  assert.equal(shareUnit(2n * E18), "shares");
});

test("PotKit shares are whole numbers: that is the default", () => {
  assert.equal(shares.fmtShares(1n), "1");
  assert.equal(shares.fmtShares(1_000_000_000_000n), "1,000,000,000,000");
  assert.equal(shares.approxShares(100n), "100");
  assert.equal(shares.shareUnit(1n), "share");
  assert.equal(shares.shareUnit(2n), "shares");
});

test("approximate marker: a rounded share amount reads ≈, an exact one does not (Portfolio, 49.9999 of 100)", () => {
  assert.equal(approxShares(49_999_900_000_000_000_000n), "≈ 50"); // seen on the v2 testnet run: A held 49.9999 shares
  assert.equal(approxShares(50n * E18), "50");
  assert.equal(approxShares(1_500_000_000_000_000_000n), "1.5");
  assert.equal(approxShares(1_234_567_890_123_456_789n), "≈ 1.23");
  assert.equal(approxShares(10n ** 14n), "0.0001"); // 4 decimals below 1 share: exact
  assert.equal(approxShares(10n ** 14n + 1n), "≈ 0.0001");
  assert.equal(approxShares(1n), "<0.0001"); // already marked as below the shown precision
  assert.equal(approxShares(0n), "0");
});
