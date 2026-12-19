import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { blockLink, buildKit, DEFAULT_NETWORK, NETWORKS, resolveNetwork } from "../src/lib/netconfig.js";

const root = fileURLToPath(new URL("..", import.meta.url));

test("no variables: the testnet, with the values the app has always used", () => {
  const n = resolveNetwork({});
  assert.equal(DEFAULT_NETWORK, "testnet");
  assert.deepEqual([n.key, n.id, n.name, n.symbol, n.token], ["testnet", 420420777, "Portaldot V3 Testnet", "tPOTv3", "tPOT"]);
  assert.deepEqual(n.rpcUrls, ["https://test-evm-rpc-v3.portaldot.dev"]);
  assert.deepEqual([n.kit, n.kitBlock], ["0xE0b17AcE5FF16565C30e08d41667c528478F322A", 952358]); // deployed 18 Dec 2026
  // blank variables (an empty line in .env) count as unset
  assert.equal(resolveNetwork({ VITE_NETWORK: " ", VITE_CHAIN_ID: "", VITE_RPC_URL: "  " }).id, 420420777);
});

test("mainnet: the chain id and RPC checked on 18 Dec 2026, POT, the live node, the deployed PotKit", () => {
  const n = resolveNetwork({ VITE_NETWORK: "mainnet" });
  assert.deepEqual([n.key, n.testnet, n.id, n.token, n.symbol, n.name], ["mainnet", false, 780780777, "POT", "POT", "Portaldot Mainnet"]);
  assert.deepEqual(n.rpcUrls, ["https://live-evm-rpc-v3.portaldot.dev"]);
  assert.equal(n.nodeWs, "wss://live-v3-node.portaldot.dev");
  assert.deepEqual([n.kit, n.kitBlock], ["0x3c26351Ad8b9DC7Bb4F837c5B921879C35e20fb7", 1575254]); // deployed 19 Dec 2026
  assert.equal(resolveNetwork({}).testnet, true);
  // the name is case-insensitive and does not fall back to the testnet
  assert.equal(resolveNetwork({ VITE_NETWORK: " Mainnet " }).id, 780780777);
  // single values still override it
  assert.equal(resolveNetwork({ VITE_NETWORK: "mainnet", VITE_RPC_URL: "https://rpc2.invalid" }).rpcUrls[0], "https://rpc2.invalid");
});

test("a mainnet build without VITE_KIT uses the recorded contract, so it cannot offer a second deploy", () => {
  const main = resolveNetwork({ VITE_NETWORK: "mainnet" }), testnet = resolveNetwork({});
  const other = "0x1111111111111111111111111111111111111111";
  for (const env of [{}, { VITE_KIT: "" }, { VITE_KIT: "   " }, { VITE_KIT: "0x3c26" }, { VITE_KIT: "not an address" }]) assert.equal(buildKit(main, env), NETWORKS.mainnet.kit, JSON.stringify(env));
  // an address that was set on purpose still wins, under the current or an older name
  assert.equal(buildKit(main, { VITE_KIT: other }), other);
  assert.equal(buildKit(main, { VITE_VAULT: other }), other);
  // the testnet is unchanged: no address set means "deploy your own"
  assert.equal(buildKit(testnet, {}), "");
  assert.equal(buildKit(testnet, { VITE_KIT: other }), other);
  // a mainnet entry without a deployment has nothing to fall back to
  assert.equal(buildKit({ key: "mainnet", kit: "" }, {}), "");
});

test("an entry with a missing chain id or RPC is refused with a message that names what is missing", () => {
  const entry = (over) => ({ ...NETWORKS.mainnet, ...over });
  assert.throws(() => resolveNetwork({ VITE_NETWORK: "mainnet" }, { mainnet: entry({ chainId: null, rpcUrls: [] }) }), (e) => /mainnet/.test(e.message) && /chain id/.test(e.message) && /RPC URL/.test(e.message));
  assert.throws(() => resolveNetwork({ VITE_NETWORK: "mainnet" }, { mainnet: entry({ rpcUrls: [] }) }), (e) => /RPC URL/.test(e.message) && !/chain id/.test(e.message));
  // the variables can complete it
  assert.equal(resolveNetwork({ VITE_NETWORK: "mainnet", VITE_CHAIN_ID: "7", VITE_RPC_URL: "https://x.invalid" }, { mainnet: entry({ chainId: null, rpcUrls: [] }) }).id, 7);
});

test("single-value overrides apply on top of the chosen entry; bad values are refused", () => {
  const n = resolveNetwork({ VITE_CHAIN_ID: "12345", VITE_CHAIN_NAME: "Example Net", VITE_NATIVE_SYMBOL: "EXM", VITE_TOKEN_SYMBOL: "EX", VITE_RPC_URL: "https://x.invalid" });
  assert.deepEqual([n.id, n.name, n.symbol, n.token, n.rpcUrls.join()], [12345, "Example Net", "EXM", "EX", "https://x.invalid"]);
  assert.throws(() => resolveNetwork({ VITE_CHAIN_ID: "abc" }), /VITE_CHAIN_ID/);
  assert.throws(() => resolveNetwork({ VITE_CHAIN_ID: "-5" }), /VITE_CHAIN_ID/);
  assert.throws(() => resolveNetwork({ VITE_NETWORK: "stagenet" }), /VITE_NETWORK/);
});

test("cost figures: both networks run the cut deposit rates; both deploys measured, the source of each figure stated", () => {
  const t = NETWORKS.testnet.costs, m = NETWORKS.mainnet.costs;
  assert.deepEqual([t.perByte, t.perItem, m.perByte, m.perItem], [0.012, 0.03, 0.012, 0.03]); // mainnet runtime constants read 18 Dec 2026
  assert.equal(t.deploy, 19.84); // measured, block 952358
  assert.equal(m.deploy, 19.84); // measured, mainnet block 1575254
  assert.equal(m.invoice, t.invoice);
  // the size shown on the site is the size of the contract in the repository
  const art = JSON.parse(readFileSync(path.join(root, "src/generated/artifacts.json"), "utf8"));
  assert.equal(t.bytes, (art.PotKitRuntime.length - 2) / 2);
  assert.equal(m.bytes, t.bytes);
  for (const s of [t.basis, t.caption]) assert.match(s, /measured/i);
  for (const s of [m.basis, m.caption]) assert.match(s, /measured on mainnet/i);
  assert.match(m.basis, /invoice figures were measured on the testnet/); // not measured on mainnet
  for (const c of [t, m]) assert.ok(c.level && c.basis && c.caption);
});

test("explorer links keep the exact form the app has always used", () => {
  assert.equal(blockLink(resolveNetwork({}), 656197), "https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/656197");
  assert.equal(blockLink(NETWORKS.mainnet, 5n), "https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Flive-v3-node.portaldot.dev#/explorer/query/5");
});

// Guard: the chain id and the token symbol come from the network table only. A literal in the app, the functions or the
// functions would silently ignore VITE_NETWORK.
const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = path.join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const sources = [...walk(path.join(root, "src")), ...walk(path.join(root, "api"))]
  .filter((f) => /\.(tsx?|mjs|js)$/.test(f) && !f.endsWith(path.join("lib", "netconfig.js")) && !f.endsWith(".d.ts"));
const code = (f) => readFileSync(f, "utf8").split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\/\*|\*).*$/, "").replace(/\s\/\/ .*$/, "")); // drop comment lines and trailing comments

test("guard: no hard-coded chain id in the app or the functions", () => {
  const hits = sources.flatMap((f) => code(f).flatMap((l, i) => (/\b420420777\b/.test(l) ? [`${path.relative(root, f)}:${i + 1}`] : [])));
  assert.deepEqual(hits, []);
});

test("guard: no hard-coded token symbol in strings (use TOKEN / GAS_SYMBOL from src/lib/network.ts)", () => {
  const hits = sources.flatMap((f) => code(f).flatMap((l, i) => (/tPOT/.test(l) ? [`${path.relative(root, f)}:${i + 1}: ${l.trim().slice(0, 80)}`] : [])));
  assert.deepEqual(hits, []);
});
