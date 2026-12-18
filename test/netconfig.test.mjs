import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { blockLink, DEFAULT_NETWORK, NETWORKS, resolveNetwork } from "../src/lib/netconfig.js";

const root = fileURLToPath(new URL("..", import.meta.url));

test("no variables: the testnet, with the values the app has always used", () => {
  const n = resolveNetwork({});
  assert.equal(DEFAULT_NETWORK, "testnet");
  assert.deepEqual([n.key, n.id, n.name, n.symbol, n.token], ["testnet", 420420777, "Portaldot V3 Testnet", "tPOTv3", "tPOT"]);
  assert.deepEqual(n.rpcUrls, ["https://test-evm-rpc-v3.portaldot.dev"]);
  assert.equal(n.kit, "0x3c26351ad8b9dc7bb4f837c5b921879c35e20fb7");
  // blank variables (an empty line in .env) count as unset
  assert.equal(resolveNetwork({ VITE_NETWORK: " ", VITE_CHAIN_ID: "", VITE_RPC_URL: "  " }).id, 420420777);
});

test("mainnet is not usable until its TODO values are filled: the error says what is missing", () => {
  assert.equal(NETWORKS.mainnet.chainId, null);
  assert.deepEqual(NETWORKS.mainnet.rpcUrls, []);
  assert.equal(NETWORKS.mainnet.kit, "");
  assert.throws(() => resolveNetwork({ VITE_NETWORK: "mainnet" }), (e) => /mainnet/.test(e.message) && /chain id/.test(e.message) && /RPC URL/.test(e.message));
  // one missing value is named alone
  assert.throws(() => resolveNetwork({ VITE_NETWORK: "mainnet", VITE_CHAIN_ID: "1234" }), (e) => /RPC URL/.test(e.message) && !/chain id/.test(e.message));
  // it never falls back to the testnet by itself
  assert.throws(() => resolveNetwork({ VITE_NETWORK: "Mainnet" }));
});

test("mainnet with the two missing values given: POT, the old deposit level, the live node", () => {
  const n = resolveNetwork({ VITE_NETWORK: "mainnet", VITE_CHAIN_ID: "4242", VITE_RPC_URL: "https://rpc.example.invalid, https://rpc2.example.invalid" });
  assert.deepEqual([n.key, n.id, n.token, n.symbol], ["mainnet", 4242, "POT", "POT"]);
  assert.deepEqual(n.rpcUrls, ["https://rpc.example.invalid", "https://rpc2.example.invalid"]);
  assert.equal(n.nodeWs, "wss://live-v3-node.portaldot.dev");
  assert.equal(n.costs.perByte, 0.06);
  assert.equal(n.costs.perItem, 0.15);
});

test("single-value overrides apply on top of the chosen entry; bad values are refused", () => {
  const n = resolveNetwork({ VITE_CHAIN_ID: "12345", VITE_CHAIN_NAME: "Example Net", VITE_NATIVE_SYMBOL: "EXM", VITE_TOKEN_SYMBOL: "EX", VITE_RPC_URL: "https://x.invalid" });
  assert.deepEqual([n.id, n.name, n.symbol, n.token, n.rpcUrls.join()], [12345, "Example Net", "EXM", "EX", "https://x.invalid"]);
  assert.throws(() => resolveNetwork({ VITE_CHAIN_ID: "abc" }), /VITE_CHAIN_ID/);
  assert.throws(() => resolveNetwork({ VITE_CHAIN_ID: "-5" }), /VITE_CHAIN_ID/);
  assert.throws(() => resolveNetwork({ VITE_NETWORK: "stagenet" }), /VITE_NETWORK/);
});

test("cost figures: the mainnet column is the old level, the testnet one is a fifth of it", () => {
  const t = NETWORKS.testnet.costs, m = NETWORKS.mainnet.costs;
  assert.ok(Math.abs(t.perByte * 5 - m.perByte) < 1e-9);
  assert.ok(Math.abs(t.perItem * 5 - m.perItem) < 1e-9);
  assert.equal(t.deploy, 72.19); // measured 9 Dec 2026 (DEVLOG)
  assert.equal(t.mint, 1.57);
  assert.equal(m.deploy, 359.12); // measured on the testnet at the old level, 27 Nov 2026
  assert.equal(m.mint, 7.71);
  for (const c of [t, m]) assert.ok(c.level && c.basis && c.caption);
});

test("explorer links keep the exact form the app has always used", () => {
  assert.equal(blockLink(resolveNetwork({}), 656197), "https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/656197");
  assert.equal(blockLink(NETWORKS.mainnet, 5n), "https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Flive-v3-node.portaldot.dev#/explorer/query/5");
});

// Guard: the chain id and the token symbol come from the network table only. A literal in the app, the functions or the
// admin script would silently ignore VITE_NETWORK.
const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = path.join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const sources = [...walk(path.join(root, "src")), ...walk(path.join(root, "api")), path.join(root, "scripts/set-minter.mjs")]
  .filter((f) => /\.(tsx?|mjs|js)$/.test(f) && !f.endsWith(path.join("lib", "netconfig.js")) && !f.endsWith(".d.ts"));
const code = (f) => readFileSync(f, "utf8").split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\/\*|\*).*$/, "").replace(/\s\/\/ .*$/, "")); // drop comment lines and trailing comments

test("guard: no hard-coded chain id in the app, the functions or the admin script", () => {
  const hits = sources.flatMap((f) => code(f).flatMap((l, i) => (/\b420420777\b/.test(l) ? [`${path.relative(root, f)}:${i + 1}`] : [])));
  assert.deepEqual(hits, []);
});

test("guard: no hard-coded token symbol in strings (use TOKEN / GAS_SYMBOL from src/lib/network.ts)", () => {
  const hits = sources.flatMap((f) => code(f).flatMap((l, i) => (/tPOT/.test(l) ? [`${path.relative(root, f)}:${i + 1}: ${l.trim().slice(0, 80)}`] : [])));
  assert.deepEqual(hits, []);
});
