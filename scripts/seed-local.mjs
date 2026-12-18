// Seeds a local ganache (chain id 420420777, http://localhost:8545) with demo data for screenshots / local UI testing.
// Usage: start ganache with --chain.chainId 420420777 --wallet.deterministic, then `node scripts/seed-local.mjs`.
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, getAddress, http } from "viem";
const A = JSON.parse(readFileSync(new URL("../src/generated/artifacts.json", import.meta.url), "utf8"));
const chain = defineChain({ id: 420420777, name: "local", nativeCurrency: { name: "E", symbol: "E", decimals: 18 }, rpcUrls: { default: { http: ["http://localhost:8545"] } } });
const pub = createPublicClient({ chain, transport: http() });
const wal = createWalletClient({ chain, transport: http() });
const [alice, bob, carol] = await wal.getAddresses();
const E18 = 10n ** 18n;
const ok = async (h) => { const r = await pub.waitForTransactionReceipt({ hash: h }); if (r.status !== "success") throw new Error("revert"); return r; };
const kit = getAddress((await ok(await wal.deployContract({ abi: A.PotKit.abi, bytecode: A.PotKit.bytecode, account: alice, gas: 8_000_000n }))).contractAddress);
const w = (functionName, args, account = alice, value) => wal.writeContract({ address: kit, abi: A.PotKit.abi, functionName, args, account, gas: 1_000_000n, ...(value ? { value } : {}) }).then(ok);
const now = async () => (await pub.getBlock()).timestamp;
let ids = 0n;
const issue = async (units, face, due, kind, note) => { await w("issue", [units, face, due, kind, note]); return ++ids; };
// overdue invoice (due tomorrow, then time-warp 2 days)
await issue(1000n, 8n * E18, (await now()) + 86400n, 0n, "Invoice 017: brand identity");
await pub.request({ method: "evm_increaseTime", params: [2 * 86400] }); await pub.request({ method: "evm_mine", params: [] });
// due soon, listed and partly bought (0.009 per share against 0.01 face)
const i2 = await issue(1000n, 10n * E18, (await now()) + 2n * 86400n, 0n, "Invoice 042: content delivery");
await w("list", [i2, 9n * 10n ** 15n, 900n]);
await w("buy", [i2, alice, 300n], bob, 27n * 10n ** 17n);
// open with a far due date, listed
const i3 = await issue(500n, 6n * E18, (await now()) + 30n * 86400n, 1n, "Clip rights, episode 3");
await w("list", [i3, 11n * 10n ** 15n, 200n]);
// settled, partly claimed
const i4 = await issue(1000n, 12n * E18, 0n, 0n, "Invoice 031: UX audit");
await w("list", [i4, 10n ** 16n, 400n]);
await w("buy", [i4, alice, 400n], bob, 4n * E18);
await w("settle", [i4], carol, 12n * E18);
await w("claim", [i4], bob);
console.log(JSON.stringify({ kit, alice, bob }));
