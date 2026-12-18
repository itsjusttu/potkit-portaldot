import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

const code = transformSync(readFileSync(new URL("../src/tabs/ctx.ts", import.meta.url), "utf8"), { loader: "ts", format: "esm" }).code;
const { issuedSupply, faceShare, faceOfShares } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
const E18 = 10n ** 18n;

test("issued supply: face value per share uses the shares issued, not the unclaimed count", () => {
  // 100 shares issued, face 1 tPOT, 25 claimed, so 75 outstanding
  const row = { supply: 75n, settle: { supply: 100n, faceValue: E18 } };
  assert.equal(issuedSupply(row), 100n);
  assert.equal(faceShare(row), E18 / 100n); // 0.01 tPOT a share
  assert.equal(faceOfShares(row, 60n), (E18 * 6n) / 10n);
  assert.equal(issuedSupply({ supply: 0n, settle: { supply: 0n, faceValue: 0n } }), 0n);
  assert.equal(faceShare({ supply: 0n, settle: { supply: 0n, faceValue: 0n } }), 0n);
});

test("face of shares: multiplied before dividing, so all shares are exactly the face value", () => {
  const row = { supply: 3n, settle: { supply: 3n, faceValue: 10n } };
  assert.equal(faceShare(row), 3n);
  assert.equal(faceOfShares(row, 3n), 10n);
});
