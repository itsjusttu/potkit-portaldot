// PotKit D testnet helper: deploys the minimal contract and runs one full invoice cycle, one button per transaction,
// measuring what each signer really paid. Writes go through the wallet the user picks (EIP-6963) and are signed there; no
// private key is ever read or stored. Test tooling only: not part of the app.
import { createPublicClient, createWalletClient, custom, encodeFunctionData, formatEther, getAddress, http, parseEther, type Address, type Hex } from "viem";
import { decodeLog, gasPlan, portaldot, RPC_URLS, slots } from "../../src/lib/chain";
import { switchToPortaldotWith } from "../../src/lib/netswitch";
import { listWallets, onWalletsChanged, startDiscovery, type Eip1193 } from "../../src/lib/wallets";
import { PotKit } from "../../src/generated/artifacts";
import built from "../../src/generated/artifacts.json";

const ROLES = { A: "0xd1affc3b88e23bcbff209b36267744f8e2035bfb", B: "0x4De2308D558E01B0Aa1b5371A4d0b26D2e2988d1" } as const;
type Role = keyof typeof ROLES;
const RUNTIME = (built as unknown as { PotKitRuntime: Hex }).PotKitRuntime;
const pc = createPublicClient({ chain: portaldot, transport: http(RPC_URLS[0], { retryCount: 3, timeout: 20_000 }) });

const UNITS = 100n, LISTED = 40n, FACE = parseEther("1"), PRICE = parseEther("0.009");

// ---------------- saved run ----------------
type Result = { step: string; who: string; hash: Hex; block: string; status: string; fee: string; sent: string; received: string; cost: string; gasUsed: string; gasPrice: string };
type Run = { kit?: Address; codeMatches?: boolean; id?: number; second?: number; results: Result[] };
const KEY = "potkit.dhelper";
let run: Run = (() => { try { return { results: [], ...JSON.parse(localStorage.getItem(KEY) ?? "{}") } as Run; } catch { return { results: [] }; } })();
const save = () => localStorage.setItem(KEY, JSON.stringify(run));

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const pot = (v: bigint) => `<span title="${v} wei">${formatEther(v)}</span>`;
const log = (html: string) => {
  const box = $("log");
  if (box.textContent === "Nothing yet.") box.innerHTML = "";
  const d = document.createElement("div");
  d.innerHTML = `<span class="muted">${new Date().toLocaleTimeString()}</span> ${html}`;
  box.prepend(d);
  return d;
};
const why = (e: unknown) => esc(((e as { shortMessage?: string })?.shortMessage ?? (e as Error)?.message ?? String(e)).slice(0, 300));

// ---------------- wallet ----------------
let provider: Eip1193 | null = null;
let account: Address | null = null;
const roleOf = (a: string | null) => (Object.keys(ROLES) as Role[]).find((r) => a && ROLES[r].toLowerCase() === a.toLowerCase());
function renderWallets() {
  const box = $("wallets");
  box.innerHTML = "";
  const found = listWallets().filter((w) => w.provider);
  if (!found.length) { box.textContent = "No browser wallet detected."; return; }
  for (const w of found) {
    const b = document.createElement("button");
    b.textContent = `Connect ${w.name}`;
    b.onclick = () => void connect(w.provider!);
    box.append(b);
  }
}
async function connect(p: Eip1193) {
  try {
    const accs = (await p.request({ method: "eth_requestAccounts" })) as string[];
    provider = p; account = getAddress(accs[0]!);
    p.on?.("accountsChanged", (a: string[]) => { account = a[0] ? getAddress(a[0]) : null; void render(); });
    p.on?.("chainChanged", () => void render());
    await render();
  } catch (e) { log(`Connect: ${why(e)}`); }
}
async function who() {
  if (!provider || !account) { $("who").textContent = "Not connected."; return; }
  const chain = Number(await provider.request({ method: "eth_chainId" }));
  const bals = await Promise.all((Object.keys(ROLES) as Role[]).map(async (r) => `${r}: ${pot((await pc.getBalance({ address: ROLES[r] as Address }).catch(() => 0n)))}`));
  $("who").innerHTML = `Connected <code>${account}</code> (${roleOf(account) ? `wallet ${roleOf(account)}` : "neither A nor B"}) · ${chain === portaldot.id ? '<span class="chip ok">Portaldot V3 testnet</span>' : '<span class="chip bad">wrong network</span> <button id="sw">Switch</button>'} · balances in tPOT: ${bals.join(" · ")}`;
  const sw = document.getElementById("sw");
  if (sw) sw.onclick = () => void switchToPortaldotWith(provider).then(render, (e) => log(`Switch network: ${why(e)}`));
}

// ---------------- chain state ----------------
const word = async (slot: Hex) => { const v = await pc.getStorageAt({ address: run.kit!, slot }); return v && v !== "0x" ? BigInt(v) : 0n; };
async function state(id: number) {
  const [head, t] = await Promise.all([word(slots.issuer(id)), word(slots.invoice(id))]);
  return { exists: t !== 0n, face: head >> 160n, units: t & 0xffffffffffn, claimed: (t >> 40n) & 0xffffffffffn, settled: t >> 255n === 1n };
}
const balanceAt = async (address: Address, blockNumber: bigint) => pc.getBalance({ address, blockNumber }).catch(() => null);

// ---------------- send and measure ----------------
type Call = { to?: Address; data: Hex; value?: bigint };
const data = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi: PotKit.abi, functionName, args } as never);
async function send(step: Step) {
  if (!provider || !account) throw new Error("Connect a wallet first.");
  if (roleOf(account) !== step.who) throw new Error(`Switch your wallet to account ${step.who} (${ROLES[step.who]}).`);
  if (step.id !== "deploy" && !run.kit) throw new Error("Deploy first.");
  if (Number(await provider.request({ method: "eth_chainId" })) !== portaldot.id) await switchToPortaldotWith(provider);
  const from = account;
  const call = await step.call(from);
  const gasPrice = await pc.getGasPrice();
  const before0 = await pc.getBalance({ address: from });
  const estimate = await pc.estimateGas({ account: from, ...call }); // throws if the call would be refused
  const gas = gasPlan(estimate, gasPrice, before0, call.value ?? 0n);
  const wc = createWalletClient({ chain: portaldot, transport: custom(provider) });
  const hash = await wc.sendTransaction({ account: from, to: call.to ?? null, data: call.data, value: call.value ?? 0n, gas, gasPrice, type: "legacy", chain: portaldot } as never);
  const line = log(`<b>${esc(step.label)}</b> sent <code>${hash}</code> · waiting…`);
  const r = await pc.waitForTransactionReceipt({ hash, timeout: 180_000 });
  // balances of the blocks around the transaction; if the node cannot serve them, the readings before and after
  const before = (await balanceAt(from, r.blockNumber - 1n)) ?? before0;
  const after = (await balanceAt(from, r.blockNumber)) ?? (await pc.getBalance({ address: from }));
  const ok = r.status === "success";
  const sent = ok ? call.value ?? 0n : 0n;
  let received = 0n;
  for (const l of r.logs) { const e = decodeLog(l as never); if (e?.kind === 5 && e.actor.toLowerCase() === from.toLowerCase()) received += e.b; }
  const cost = before - after - sent + received; // what the signer is out, apart from the POT that changed hands
  const fee = r.gasUsed * r.effectiveGasPrice;
  run.results = [...run.results.filter((x) => x.step !== step.id), { step: step.id, who: step.who, hash, block: r.blockNumber.toString(), status: r.status, fee: formatEther(fee), sent: formatEther(sent), received: formatEther(received), cost: formatEther(cost), gasUsed: r.gasUsed.toString(), gasPrice: r.effectiveGasPrice.toString() }];
  line.innerHTML += ` <span class="chip ${ok ? "ok" : "bad"}">${r.status}</span> block ${r.blockNumber} · ${cost >= 0n ? "cost" : "got back"} ${pot(cost >= 0n ? cost : -cost)} tPOT (receipt fee ${pot(fee)})`;
  if (ok && step.id === "deploy" && r.contractAddress) {
    run.kit = getAddress(r.contractAddress);
    const code = await pc.getCode({ address: run.kit });
    run.codeMatches = code?.toLowerCase() === RUNTIME.toLowerCase();
    log(`Contract <code>${run.kit}</code>, ${((code?.length ?? 2) - 2) / 2} bytes, ${run.codeMatches ? '<span class="chip ok">matches the build</span>' : '<span class="chip bad">does not match the build</span>'}`);
  }
  if (ok && step.id === "issue") run.id = Number(await word(slots.count));
  if (ok && step.id === "issue2") run.second = Number(await word(slots.count));
  save();
}

// ---------------- the cycle ----------------
type Step = { id: string; who: Role; label: string; note: string; call: (from: Address) => Promise<Call> | Call };
const idOf = (n: number | undefined) => { if (!n) throw new Error("Create the invoice first."); return BigInt(n); };
const kit = () => run.kit!;
const issue = async (note: string): Promise<Call> => {
  const now = (await pc.getBlock()).timestamp;
  return { to: kit(), data: data("issue", [UNITS, FACE, now + 30n * 86_400n, 0n, note]) };
};
const STEPS: Step[] = [
  { id: "deploy", who: "A", label: "Deploy PotKit D", note: "A new contract. The deploy deposit is permanent.", call: () => ({ data: PotKit.bytecode as Hex }) },
  { id: "issue", who: "A", label: "Create invoice #1", note: "100 shares, face 1 tPOT, due in 30 days. The first invoice also creates the invoice counter.", call: () => issue("PotKit D test invoice 1") },
  { id: "list", who: "A", label: "List 40 shares", note: "0.009 tPOT per share.", call: () => ({ to: kit(), data: data("list", [idOf(run.id), PRICE, LISTED]) }) },
  { id: "buy", who: "B", label: "Buy all 40 shares", note: "Sends 0.36 tPOT to A.", call: () => ({ to: kit(), data: data("buy", [idOf(run.id), ROLES.A, LISTED]), value: PRICE * LISTED }) },
  { id: "settle", who: "B", label: "Settle: pay 1 tPOT", note: "B plays the debtor.", call: () => ({ to: kit(), data: data("settle", [idOf(run.id)]), value: FACE }) },
  { id: "claimB", who: "B", label: "B claims", note: "Receives 0.4 tPOT.", call: () => ({ to: kit(), data: data("claim", [idOf(run.id)]) }) },
  { id: "cancel", who: "A", label: "Close the sold-out listing", note: "Returns the listing's storage deposit.", call: () => ({ to: kit(), data: data("cancel", [idOf(run.id)]) }) },
  { id: "claimA", who: "A", label: "A claims", note: "Receives 0.6 tPOT.", call: () => ({ to: kit(), data: data("claim", [idOf(run.id)]) }) },
  { id: "redeem", who: "A", label: "Redeem invoice #1", note: "Clears the record.", call: () => ({ to: kit(), data: data("redeem", [idOf(run.id)]) }) },
  { id: "issue2", who: "A", label: "Create invoice #2", note: "A normal invoice (the counter exists already): this is the per-invoice figure.", call: () => issue("PotKit D test invoice 2") },
  { id: "redeem2", who: "A", label: "Redeem invoice #2", note: "Shows what of that comes back.", call: () => ({ to: kit(), data: data("redeem", [idOf(run.second)]) }) },
];

// ---------------- refused cases (free eth_call, nothing is signed) ----------------
async function refused() {
  if (!run.kit || !run.id) throw new Error("Deploy and create the invoice first.");
  const id = BigInt(run.id), A = ROLES.A as Address, B = ROLES.B as Address;
  const s = await state(run.id);
  if (!s.exists) { log("Invoice #1 is redeemed: run the checks before redeeming."); return; }
  const cases: [string, Address, Call][] = s.settled
    ? [
        ["buy after settlement", B, { to: kit(), data: data("buy", [id, A, 1n]), value: PRICE }],
        ["list after settlement", A, { to: kit(), data: data("list", [id, PRICE, 1n]) }],
        ["settle a second time", B, { to: kit(), data: data("settle", [id]), value: s.face }],
        ["redeem by B (not the issuer)", B, { to: kit(), data: data("redeem", [id]) }],
        ...(s.claimed < s.units ? [["redeem before all shares are claimed", A, { to: kit(), data: data("redeem", [id]) }] as [string, Address, Call]] : []),
      ]
    : [
        ["settle 1 wei short", B, { to: kit(), data: data("settle", [id]), value: s.face - 1n }],
        ["settle 1 wei over", B, { to: kit(), data: data("settle", [id]), value: s.face + 1n }],
        ["claim before settlement", A, { to: kit(), data: data("claim", [id]) }],
        ["buy more than listed", B, { to: kit(), data: data("buy", [id, A, LISTED + 1n]), value: PRICE * (LISTED + 1n) }],
        ["cancel by B (not the seller)", B, { to: kit(), data: data("cancel", [id]) }],
        ["redeem by B (not the issuer)", B, { to: kit(), data: data("redeem", [id]) }],
      ];
  for (const [label, from, call] of cases) {
    try { await pc.call({ account: from, ...call }); log(`${esc(label)}: <span class="chip bad">ACCEPTED, unexpected</span>`); }
    catch (e) { log(`${esc(label)}: <span class="chip ok">refused</span> <span class="muted">${why(e).slice(0, 80)}</span>`); }
  }
}

// ---------------- page ----------------
const report = () => JSON.stringify({ chain: portaldot.id, kit: run.kit, codeMatches: run.codeMatches, results: run.results }, null, 1);
async function render() {
  const done = new Map(run.results.filter((r) => r.status === "success").map((r) => [r.step, r]));
  $("steps").innerHTML = `<table><tr><th>#</th><th>Wallet</th><th>Step</th><th></th><th>Cost (tPOT)</th></tr>${STEPS.map((s, i) => {
    const r = done.get(s.id);
    return `<tr><td>${i + 1}</td><td>${s.who}</td><td><b>${esc(s.label)}</b><br><span class="muted">${esc(s.note)}</span></td><td>${r ? '<span class="chip ok">done</span>' : `<button data-step="${s.id}" class="${roleOf(account) === s.who ? "primary" : ""}">Sign</button>`}</td><td class="mono">${r ? esc(r.cost) : ""}</td></tr>`;
  }).join("")}</table>`;
  for (const b of $("steps").querySelectorAll<HTMLButtonElement>("button[data-step]")) {
    b.onclick = () => {
      const step = STEPS.find((s) => s.id === b.dataset.step)!;
      b.disabled = true;
      void send(step).catch((e) => log(`<b>${esc(step.label)}</b>: ${why(e)}`)).finally(() => void render());
    };
  }
  $("kit").innerHTML = run.kit ? `Contract <code>${run.kit}</code> · <a href="http://localhost:8080/app?kit=${run.kit}" target="_blank" rel="noopener">open the app on it</a> (needs <code>npm run dev</code>)` : "Not deployed in this run.";
  $<HTMLTextAreaElement>("report").value = report();
  await who();
}

$("refused").onclick = () => void refused().catch((e) => log(`Checks: ${why(e)}`));
$("copy").onclick = () => void navigator.clipboard.writeText(report());
$("reset").onclick = () => { if (confirm("Forget this run? The transactions stay on chain; only this page's notes are cleared.")) { run = { results: [] }; save(); void render(); } };
$("slots").onclick = () => void (async () => {
  if (!run.kit) throw new Error("Deploy first.");
  const n = Number(await word(slots.count));
  const bal = await pc.getBalance({ address: run.kit });
  const lines: string[] = [];
  for (let id = 1; id <= n; id++) {
    const s = await state(id);
    const [a, b, l] = await Promise.all([word(slots.balance(id, ROLES.A as Address)), word(slots.balance(id, ROLES.B as Address)), word(slots.listing(id, ROLES.A as Address))]);
    lines.push(`#${id}: ${s.exists ? `${s.settled ? "settled" : "unpaid"}, ${s.claimed}/${s.units} claimed` : "record cleared"} · A shares ${a} · B shares ${b} · A listing word ${l}`);
  }
  log(`Invoices: ${n} · contract balance ${pot(bal)} tPOT<br>${lines.join("<br>")}`);
})().catch((e) => log(`State: ${why(e)}`));

startDiscovery();
renderWallets();
onWalletsChanged(renderWallets);
void render();
