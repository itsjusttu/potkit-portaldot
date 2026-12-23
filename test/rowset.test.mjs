import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

const load = (f) => import("data:text/javascript;base64," + Buffer.from(transformSync(readFileSync(new URL(f, import.meta.url), "utf8"), { loader: "ts", format: "esm" }).code).toString("base64"));
const { mergeRows, neededIds, nextOlder } = await load("../src/lib/rowset.ts");
const { isTrustedKit } = await load("../src/lib/kit.ts");

test("merge: newest first, no duplicates, the newer reading wins", () => {
  assert.deepEqual(mergeRows([{ id: 5, v: "old" }, { id: 1, v: "kept" }], [{ id: 7, v: "new" }, { id: 5, v: "new" }]), [{ id: 7, v: "new" }, { id: 5, v: "new" }, { id: 1, v: "kept" }]);
});

test("load older: fills the gaps from the top and ends at 1", () => {
  assert.deepEqual(nextOlder(30, [30, 29, 28, 3], 4), [27, 26, 25, 24]);
  assert.deepEqual(nextOlder(5, [5, 4, 1], 20), [3, 2]); // invoice 1 is loaded already, 3 and 2 are not
  assert.deepEqual(nextOlder(2, [1, 2]), []);
});

test("needed: the wallet's invoices, everything for sale, and its own sold-out listings but not another seller's", () => {
  const l = (receiptId, seller, remaining) => ({ receiptId, seller, remaining });
  const listings = [l(4, "0xAA", 0n), l(6, "0xBB", 0n), l(8, "0xBB", 5n), l(2, "0xAA", 1n)];
  assert.deepEqual(neededIds([2, 9], listings, "0xaa").sort(), [2, 4, 8, 9]);
  assert.deepEqual(neededIds([], listings, "").sort(), [2, 8]);
});

test("official contract: the recorded, built or self-deployed address in any case; anything else and empty settings are not", () => {
  const known = { recorded: "0xAb01", built: "", own: "" };
  assert.equal(isTrustedKit("0xaB01", known), true);
  assert.equal(isTrustedKit("0xcd02", known), false);
  assert.equal(isTrustedKit("0xcd02", { ...known, built: " 0xCD02 " }), true);
  assert.equal(isTrustedKit("0xcd02", { ...known, own: "0xcd02" }), true);
  assert.equal(isTrustedKit("", known), false); // empty never equals an unset address
});
