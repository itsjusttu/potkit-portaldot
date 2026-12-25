// Portaldot Wallet (Polkadot-style extension) against PotKit D on the V3 TESTNET: connect, dry run, fund, sign.
// Test tooling only: not part of the app, never built or deployed. Every signature happens in the wallet; no key is read
// or stored. Run: npm install --prefix scripts/testnet/wallet && npx vite --config scripts/testnet/vite.config.mjs
// then open http://localhost:5180/wallet/
import { ApiPromise, WsProvider } from "@polkadot/api";
import type { SubmittableExtrinsic } from "@polkadot/api/types";
import type { ISubmittableResult, Signer } from "@polkadot/types/types";
import { TypeRegistry } from "@polkadot/types";
import { decodeAddress, encodeAddress, keccakAsU8a } from "@polkadot/util-crypto";
import { u8aToHex } from "@polkadot/util";
import { createPublicClient, createWalletClient, custom, encodeFunctionData, formatUnits, getAddress, http, parseEther, parseUnits, type Address, type Hex } from "viem";
import { decodeLog, gasPlan, portaldot, RPC_URLS, slots } from "../../../src/lib/chain";
import { switchToPortaldotWith } from "../../../src/lib/netswitch";
import { listWallets, onWalletsChanged, startDiscovery, type Eip1193 } from "../../../src/lib/wallets";
import { PotKit } from "../../../src/generated/artifacts";

const NODE_WS = "wss://test-node-v3.portaldot.dev";
const GENESIS = "0xd4f9acbcf7f52388d8b095abe3c198d19fc510e0343e643e87cfbccb155283bd"; // testnet, read on 25 Dec 2026
const KIT = getAddress("0xE0b17AcE5FF16565C30e08d41667c528478F322A");
const MARGIN = 125n; // percent of the dry run's weight and deposit that is signed as the limit (as @parity/product-sdk-tx does)
const EXTENSIONS = ["portaldot extension", "portaldot-extension", "polkadot-js"]; // keys of window.injectedWeb3

type Account = { address: string; name?: string; type?: string; genesisHash?: string | null };
type Injected = { accounts: { get: () => Promise<Account[]> }; signer: Signer };
type Extension = { version?: string; enable: (origin: string) => Promise<Injected> };
type Dry = { ok: boolean; error: string; data: Hex; weight: { refTime: bigint; proofSize: bigint }; deposit: bigint; maxDeposit: bigint };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const why = (e: unknown) => ((e as { shortMessage?: string })?.shortMessage ?? (e as Error)?.message ?? String(e)).slice(0, 300);
const chip = (ok: boolean, good: string, bad: string) => `<span class="chip ${ok ? "ok" : "bad"}">${ok ? good : bad}</span>`;
const rows = (r: [string, string][]) => `<table>${r.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</table>`;
const log = (html: string) => {
  const box = $("log");
  if (box.textContent === "Nothing yet.") box.innerHTML = "";
  const d = document.createElement("div");
  d.innerHTML = `<span class="muted">${new Date().toLocaleTimeString()}</span> ${html}`;
  box.prepend(d);
  return d;
};

// ---------------- saved results ----------------
type Report = { wallet?: string; account?: string; h160?: string; invoice?: number; steps: Record<string, string>[] };
const KEY = "potkit.walletpage";
let report: Report = (() => { try { return { steps: [], ...JSON.parse(localStorage.getItem(KEY) ?? "{}") } as Report; } catch { return { steps: [] }; } })();
function save() {
  localStorage.setItem(KEY, JSON.stringify(report));
  $<HTMLTextAreaElement>("report").value = JSON.stringify({ chain: "testnet", kit: KIT, ...report }, null, 1);
}

// ---------------- chain ----------------
const pc = createPublicClient({ chain: portaldot, transport: http(RPC_URLS[0], { retryCount: 3, timeout: 20_000 }) });
let api: ApiPromise;
let ed = 0n, ratio = 0n, decimals = 0;
const pot = (planck: bigint) => `<span title="${planck} native units">${formatUnits(planck, decimals)}</span>`;
const h160Of = (ss58: string) => getAddress(u8aToHex(keccakAsU8a(decodeAddress(ss58)).slice(12))); // pallet-revive's rule, checked against reviveApi.address below

async function dryRun(origin: string, input: Hex, value = 0n): Promise<Dry> {
  const r = (await api.call.reviveApi.call(origin, KIT, value, null, null, input)) as unknown as {
    weightRequired: { refTime: { toString(): string }; proofSize: { toString(): string } };
    storageDeposit: { isCharge: boolean; asCharge: { toString(): string } };
    maxStorageDeposit: { isCharge: boolean; asCharge: { toString(): string } };
    result: { isOk: boolean; asOk: { flags: { bits: { toNumber(): number } }; data: { toHex(): Hex } }; asErr: { isModule: boolean; asModule: never; toString(): string } };
  };
  const charge = (d: { isCharge: boolean; asCharge: { toString(): string } }) => (d.isCharge ? BigInt(d.asCharge.toString()) : 0n);
  const reverted = r.result.isOk && r.result.asOk.flags.bits.toNumber() !== 0;
  let error = reverted ? "the contract reverted" : "";
  if (!r.result.isOk) error = r.result.asErr.isModule ? (({ section, name }) => `${section}.${name}`)(api.registry.findMetaError(r.result.asErr.asModule)) : r.result.asErr.toString();
  return {
    ok: !error, error, data: r.result.isOk ? r.result.asOk.data.toHex() : "0x",
    weight: { refTime: BigInt(r.weightRequired.refTime.toString()), proofSize: BigInt(r.weightRequired.proofSize.toString()) },
    deposit: charge(r.storageDeposit), maxDeposit: charge(r.maxStorageDeposit),
  };
}
const plus = (v: bigint) => (v * MARGIN) / 100n;
const callTx = (input: Hex, d: Dry) =>
  api.tx.revive.call(KIT, 0, { refTime: plus(d.weight.refTime), proofSize: plus(d.weight.proofSize) } as never, plus(d.maxDeposit), input);
const fee = async (tx: SubmittableExtrinsic<"promise">, who: string) => BigInt((await tx.paymentInfo(who)).partialFee.toString());

async function loadChain() {
  api = await ApiPromise.create({ provider: new WsProvider(NODE_WS), throwOnConnect: true, noInitWarn: true });
  if (api.genesisHash.toHex() !== GENESIS) throw new Error(`This is not the Portaldot testnet (genesis ${api.genesisHash.toHex()}). Nothing is enabled.`);
  decimals = api.registry.chainDecimals[0]!;
  ed = BigInt(api.consts.balances.existentialDeposit.toString());
  ratio = BigInt(api.consts.revive.nativeToEthRatio!.toString());
  const autoMap = api.consts.revive.autoMap?.toString() === "true";
  // What a contract sees as msg.value for 1 native unit: init code that reverts with CALLVALUE. A dry run only.
  const origin = encodeAddress(new Uint8Array(32).fill(1), 42);
  let seen = "could not be checked (the dry run needs a funded origin; connect an account)";
  const probe = async (from: string) => {
    const r = (await api.call.reviveApi.instantiate(from, 1, null, null, { Upload: "0x3460005260206000fd" }, "0x", null)).toJSON() as { result?: { ok?: { result?: { data?: string }; data?: string } } };
    const data = r.result?.ok?.result?.data ?? r.result?.ok?.data;
    return data && data !== "0x" ? BigInt(data) : undefined;
  };
  checkRatio = async (from: string) => {
    const got = await probe(from).catch(() => undefined);
    if (got !== undefined) seen = `${got} wei ${chip(got === ratio, "matches the ratio", "does not match")}`;
    paint();
  };
  const paint = () => {
    $("chain").className = "";
    $("chain").innerHTML = rows([
      ["Chain", `${esc(api.runtimeChain)} · spec ${api.runtimeVersion.specVersion} · ${chip(true, "testnet genesis", "")}`],
      ["Native token", `${decimals} decimals · existential deposit ${pot(ed)} tPOT`],
      ["Native to EVM", `× ${ratio}: a <code>revive.call</code> value of 1 native unit is ${ratio} wei in the contract`],
      ["msg.value for 1 native unit", seen],
      ["Automatic mapping", autoMap ? `${chip(true, "on", "")} an account is mapped when it first receives tPOT; <code>revive.mapAccount</code> does nothing` : chip(false, "", "off: revive.mapAccount is required")],
    ]);
  };
  paint();
  await checkRatio(origin);
}
let checkRatio: (from: string) => Promise<void> = async () => {};

// ---------------- Portaldot Wallet ----------------
let injected: Injected | null = null;
let account: Account | null = null;
let state = { mapped: false, free: 0n };
const injectedWeb3 = () => (window as unknown as { injectedWeb3?: Record<string, Extension> }).injectedWeb3 ?? {};

async function connect() {
  const name = EXTENSIONS.find((n) => injectedWeb3()[n]);
  if (!name) throw new Error("No Portaldot Wallet (or polkadot{.js}) extension found in this browser. Install or unlock it, then reload.");
  const ext = injectedWeb3()[name]!;
  injected = await ext.enable("PotKit wallet test");
  const list = (await injected.accounts.get()).filter((a) => !a.type || ["sr25519", "ed25519", "ecdsa"].includes(a.type));
  if (!list.length) throw new Error("The wallet shared no account. Allow this site to see one in the extension, then reload.");
  report.wallet = `${name} ${ext.version ?? ""}`.trim();
  const select = $<HTMLSelectElement>("accounts");
  select.innerHTML = list.map((a, i) => `<option value="${i}">${esc(a.name ?? "account")} · ${esc(encodeAddress(a.address, 42))}</option>`).join("");
  select.onchange = () => { account = list[Number(select.value)]!; void run("Account", showAccount); };
  select.hidden = $("refresh").hidden = false;
  account = list[0]!;
  await showAccount();
}

async function showAccount() {
  if (!account) return;
  const ss58 = encodeAddress(account.address, 42);
  const h160 = h160Of(ss58);
  const [chainH160, original, info, evm] = await Promise.all([
    api.call.reviveApi.address(ss58).then((v) => getAddress(v.toHex())),
    api.query.revive.originalAccount!(h160),
    api.query.system.account(ss58) as unknown as Promise<{ data: { free: { toString(): string } }; nonce: { toString(): string } }>,
    pc.getBalance({ address: h160 }),
  ]);
  const owner = (original as unknown as { isSome: boolean; unwrap: () => { toString(): string } });
  state = { mapped: owner.isSome && u8aToHex(decodeAddress(owner.unwrap().toString())) === u8aToHex(decodeAddress(ss58)), free: BigInt(info.data.free.toString()) };
  report.account = ss58; report.h160 = h160;
  const only = account.genesisHash;
  $("account").className = "";
  $("account").innerHTML = rows([
    ["Wallet", esc(report.wallet)],
    ["SS58 address", `<code>${ss58}</code>`],
    ["0x address on the contract", `<code>${h160}</code> ${chip(chainH160 === h160, "chain agrees", "chain says " + chainH160)}`],
    ["Mapping", state.mapped ? chip(true, "mapped", "") : '<span class="chip open">not mapped yet</span> it is mapped automatically when it first receives tPOT'],
    ["Balance", `${pot(state.free)} tPOT native · ${formatUnits(evm, 18)} tPOT as the EVM RPC shows it (without the existential deposit) · nonce ${info.nonce}`],
    ["Account limited to a chain", !only ? "no (any chain)" : only === GENESIS ? "testnet" : `<span class="warn">another chain (${esc(only.slice(0, 10))}…): set "Allow use on any chain" in the wallet if signing fails</span>`],
  ]);
  save();
  buttons();
  await checkRatio(ss58);
}

// ---------------- simulate ----------------
const ISSUE = () => encodeFunctionData({ abi: PotKit.abi, functionName: "issue", args: [100n, parseEther("1"), 0n, 0n, "Portaldot Wallet test"] } as never);

/** Does the payload the extension builds from the extension names alone equal the one the runtime expects? */
function samePayload(tx: SubmittableExtrinsic<"promise">, ss58: string) {
  const payload = api.registry.createType("SignerPayload", {
    address: ss58, method: tx, genesisHash: api.genesisHash, blockHash: api.genesisHash, blockNumber: 0, nonce: 0, tip: 0, version: 4,
    era: api.registry.createType("ExtrinsicEra", { current: 100, period: 64 }), runtimeVersion: api.runtimeVersion, signedExtensions: api.registry.signedExtensions,
  }).toPayload();
  const bytes = (r: { createType: (t: string, v: unknown, o: unknown) => unknown }) =>
    u8aToHex((r.createType("ExtrinsicPayload", payload, { version: 4 }) as { toU8a: (o: unknown) => Uint8Array }).toU8a({ method: true }));
  const bare = new TypeRegistry();
  bare.setSignedExtensions(payload.signedExtensions);
  return bytes(api.registry as never) === bytes(bare as never);
}

async function simulate() {
  if (!account) return;
  const ss58 = report.account!;
  $("sim").innerHTML = '<p class="muted">Simulating…</p>';
  const input = ISSUE();
  const d = await dryRun(ss58, input);
  const tx = callTx(input, d);
  const callFee = await fee(tx, ss58);
  const need = ed + d.maxDeposit + 2n * callFee; // issue, then redeem (which costs no deposit and about the same fee at most)
  $("sim").innerHTML = rows([
    ["Result", d.ok ? `${chip(true, "would succeed", "")} invoice #${BigInt(d.data)}` : `<span class="chip bad">refused: ${esc(d.error)}</span>${state.free < need ? " (expected until the account is funded; the figures below still hold)" : ""}`],
    ["Weight needed", `refTime ${d.weight.refTime} · proofSize ${d.weight.proofSize}`],
    ["Storage deposit", `${pot(d.maxDeposit)} tPOT, returned by redeem`],
    ["Limits that would be signed", `weight and deposit of the dry run + ${MARGIN - 100n}% (deposit limit ${pot(plus(d.maxDeposit))} tPOT)`],
    ["Network fee (estimate)", `${pot(callFee)} tPOT`],
    ["Balance needed for B and C", `about ${pot(need)} tPOT, existential deposit included`],
    ["Wallet signing bytes", chip(samePayload(tx, ss58), "match this runtime", "differ: do not sign")],
  ]);
  report.steps = [...report.steps.filter((s) => s.step !== "simulate"), { step: "simulate", result: d.ok ? "ok" : d.error, deposit: formatUnits(d.maxDeposit, decimals), fee: formatUnits(callFee, decimals) }];
  save();
}

// ---------------- fund from an EVM wallet ----------------
async function fund(provider: Eip1193, name: string) {
  if (!account) throw new Error("Connect Portaldot Wallet first: it supplies the address to pay.");
  const to = report.account!;
  const text = $<HTMLInputElement>("amount").value.trim();
  if (!/^\d+(\.\d{1,14})?$/.test(text)) throw new Error("Enter an amount in tPOT, such as 3.");
  const planck = parseUnits(text, decimals);
  if (planck <= ed || planck > parseUnits("20", decimals)) throw new Error("Send more than 0.1 and at most 20 tPOT in this test.");
  const [from] = (await provider.request({ method: "eth_requestAccounts" })) as Address[];
  if (Number(await provider.request({ method: "eth_chainId" })) !== portaldot.id) await switchToPortaldotWith(provider);
  if (Number(await provider.request({ method: "eth_chainId" })) !== portaldot.id) throw new Error("Switch the wallet to the Portaldot V3 testnet first.");
  const pallets = getAddress((await api.call.reviveApi.runtimePalletsAddress()).toHex());
  const data = api.tx.balances.transferKeepAlive!(to, planck).method.toHex() as Hex;
  const [gasPrice, balance] = await Promise.all([pc.getGasPrice(), pc.getBalance({ address: from! })]);
  const estimate = await pc.estimateGas({ account: from!, to: pallets, data }); // runs the transfer as a dry run: refused if it cannot go through
  if (!confirm(`${name} will send a native transfer on the TESTNET:\n\n${text} tPOT\nfrom ${from}\nto ${to}\n\nIn the wallet it looks like 0 tPOT with data. Continue?`)) return;
  const wc = createWalletClient({ chain: portaldot, transport: custom(provider) });
  const hash = await wc.sendTransaction({ account: from!, to: pallets, data, value: 0n, gas: gasPlan(estimate, gasPrice, balance), gasPrice, type: "legacy", chain: portaldot } as never);
  const line = log(`<b>Fund</b> sent <code>${hash}</code> · waiting…`);
  const r = await pc.waitForTransactionReceipt({ hash, timeout: 180_000 });
  await showAccount();
  line.innerHTML += ` ${chip(r.status === "success", "success", "reverted")} balance is now ${pot(state.free)} tPOT`;
  report.steps.push({ step: "fund", status: r.status, hash, block: r.blockNumber.toString(), amount: text, fee: formatUnits(r.gasUsed * r.effectiveGasPrice, 18), balanceAfter: formatUnits(state.free, decimals) });
  save();
}

function renderEvm() {
  const box = $("evm");
  box.innerHTML = "";
  const found = listWallets().filter((w) => w.provider && w.id !== "portaldot"); // this button funds from an EVM wallet
  if (!found.length) { box.textContent = "No MetaMask or OKX detected."; return; }
  for (const w of found) {
    const b = document.createElement("button");
    b.textContent = `Send with ${w.name}`;
    b.onclick = () => void run("Fund", () => fund(w.provider!, w.name), b);
    box.append(b, " ");
  }
}

// ---------------- sign with Portaldot Wallet ----------------
async function sign(step: string, tx: SubmittableExtrinsic<"promise">) {
  const ss58 = report.account!;
  const before = state.free;
  const line = log(`<b>${esc(step)}</b>: approve it in the wallet…`);
  const done = await new Promise<ISubmittableResult>((resolve, reject) => {
    let unsub: (() => void) | undefined;
    tx.signAndSend(ss58, { signer: injected!.signer }, (r) => {
      if (r.status.isInvalid || r.status.isDropped || r.status.isUsurped) reject(new Error(`The node refused it: ${r.status.type}`));
      else if (r.status.isInBlock || r.status.isFinalized) { unsub?.(); resolve(r); }
    }).then((u) => { unsub = u; }, reject);
  });
  const header = await api.rpc.chain.getHeader(done.status.isInBlock ? done.status.asInBlock : done.status.asFinalized);
  let error = "";
  if (done.dispatchError) error = done.dispatchError.isModule ? (({ section, name }) => `${section}.${name}`)(api.registry.findMetaError(done.dispatchError.asModule)) : done.dispatchError.toString();
  const paid = done.events.find((e) => e.event.section === "transactionPayment" && e.event.method === "TransactionFeePaid");
  await showAccount();
  const entry: Record<string, string> = {
    step, status: error || "success", hash: done.txHash.toHex(), block: header.number.toString(), fee: paid ? formatUnits(BigInt(paid.event.data[1]!.toString()), decimals) : "?",
    balanceBefore: formatUnits(before, decimals), balanceAfter: formatUnits(state.free, decimals),
  };
  report.steps.push(entry);
  save();
  line.innerHTML = `<b>${esc(step)}</b> ${chip(!error, "success", esc(error))} block ${entry.block} · fee ${esc(entry.fee)} tPOT · balance ${esc(entry.balanceBefore)} → ${esc(entry.balanceAfter)} · <code>${entry.hash}</code>`;
  if (error) throw new Error(error);
  return done;
}

/** The PotKit event inside a revive.call's ContractEmitted events. */
function activity(done: ISubmittableResult) {
  for (const { event } of done.events) {
    if (event.section !== "revive" || event.method !== "ContractEmitted") continue;
    const [contract, data, topics] = event.data as unknown as [{ toHex(): string }, { toHex(): Hex }, { toHex(): Hex }[]];
    if (getAddress(contract.toHex() as Address) !== KIT) continue;
    const e = decodeLog({ topics: topics.map((t) => t.toHex()), data: data.toHex(), transactionHash: null, blockNumber: null, logIndex: null });
    if (e) return e;
  }
  return null;
}
const issuerOf = async (id: number) => {
  const v = await pc.getStorageAt({ address: KIT, slot: slots.issuer(id) });
  return v && BigInt(v) ? getAddress(`0x${(BigInt(v) & ((1n << 160n) - 1n)).toString(16).padStart(40, "0")}`) : null;
};

async function issue() {
  const input = ISSUE();
  const d = await dryRun(report.account!, input);
  if (!d.ok) throw new Error(`Not signed: the dry run was refused (${d.error}).`);
  const tx = callTx(input, d);
  if (!samePayload(tx, report.account!)) throw new Error("Not signed: the wallet would sign different bytes from what this runtime expects.");
  const e = activity(await sign("issue", tx));
  if (!e) throw new Error("In a block, but no PotKit event was found.");
  report.invoice = e.id;
  save();
  const issuer = await issuerOf(e.id).catch(() => null);
  log(`Invoice #${e.id}: event actor <code>${e.actor}</code>; issuer read from contract storage <code>${issuer ?? "not readable yet"}</code> ${chip(issuer === report.h160, "is your 0x address", "differs")}`);
  buttons();
}

async function redeem() {
  const id = report.invoice!;
  const input = encodeFunctionData({ abi: PotKit.abi, functionName: "redeem", args: [BigInt(id)] } as never);
  const d = await dryRun(report.account!, input);
  if (!d.ok) throw new Error(`Not signed: the dry run was refused (${d.error}). Is this the account that issued #${id}?`);
  await sign("redeem", callTx(input, d));
  delete report.invoice;
  save();
  buttons();
}

// ---------------- page ----------------
function buttons() {
  const funded = state.free > ed;
  $<HTMLButtonElement>("simulate").disabled = !account;
  $<HTMLButtonElement>("map").disabled = !funded;
  $<HTMLButtonElement>("issue").disabled = !funded || !state.mapped || Boolean(report.invoice);
  $<HTMLButtonElement>("redeem").disabled = !funded || !report.invoice;
  $("why").textContent = !account ? "Connect the wallet first." : !funded ? "The account has no tPOT yet: see step 4." : report.invoice ? `Invoice #${report.invoice} is open: redeem it to get the deposit back.` : "";
}
async function run(label: string, f: () => Promise<unknown>, button?: HTMLButtonElement) {
  if (button) button.disabled = true;
  try { await f(); }
  catch (e) { log(`<b>${esc(label)}</b>: <span class="warn">${esc(why(e))}</span>`); }
  finally { if (button) button.disabled = false; buttons(); }
}

$("kit").textContent = KIT;
$<HTMLButtonElement>("connect").onclick = () => void run("Connect", connect);
$<HTMLButtonElement>("refresh").onclick = () => void run("Refresh", showAccount);
$<HTMLButtonElement>("simulate").onclick = () => void run("Simulate", simulate);
$<HTMLButtonElement>("map").onclick = () => void run("mapAccount", () => sign("mapAccount", api.tx.revive.mapAccount!()), $<HTMLButtonElement>("map"));
$<HTMLButtonElement>("issue").onclick = () => void run("issue", issue, $<HTMLButtonElement>("issue"));
$<HTMLButtonElement>("redeem").onclick = () => void run("redeem", redeem, $<HTMLButtonElement>("redeem"));
$("copy").onclick = () => void navigator.clipboard.writeText($<HTMLTextAreaElement>("report").value);
$("reset").onclick = () => { if (confirm("Clear this page's notes? Transactions stay on chain. An open test invoice keeps its deposit until you redeem it.")) { report = { steps: [] }; save(); void run("Refresh", showAccount); } };

save();
startDiscovery();
renderEvm();
onWalletsChanged(renderEvm);
void run("Chain", async () => {
  await loadChain();
  $<HTMLButtonElement>("connect").disabled = false;
});
