import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeAbiParameters,
  defineChain,
  encodeAbiParameters,
  encodeDeployData,
  encodeFunctionData,
  fallback,
  formatUnits,
  getAddress,
  http,
  isAddress,
  keccak256,
  parseUnits,
  toBytes,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { PotKit } from "../generated/artifacts";
import { isPortaldot, selectedProvider } from "./wallets";
import { portaldotAccount, portaldotSigner, USE_EVM } from "./portaldotWallet";
import { signFail } from "./signFlow";
import { saveWalletTx, type WalletTx } from "./walletLog";
import { encodeSs58, evmAccountId } from "./ss58";
import { shareUnit } from "./shares";
import { IS_TESTNET, NETWORK, TOKEN } from "./network";
import { settleValue } from "./settlecheck";
import { backoffMs, isTransient, loadStep, onScanOk, onScanRefused, saveStep, SCAN_MIN, startScan, TRANSIENT_RETRIES } from "./scanstep";

const env = import.meta.env as Record<string, string | undefined>;
/** VITE_RPC_URL (primary, see ./network) and optional VITE_RPC_URL2 (comma-separated lists allowed) — baked in at build time. */
export const RPC_URLS = [
  ...new Set([...NETWORK.rpcUrls, ...(env.VITE_RPC_URL2 ?? "").split(",")].map((v) => v.trim()).filter(Boolean)),
];
// batched JSON-RPC: the app reads invoices straight from contract storage, many slots at once
const rpc = (url: string) => http(url, { retryCount: 3, retryDelay: 400, timeout: 20_000, batch: { batchSize: 50, wait: 8 } });
const transport = RPC_URLS.length > 1 ? fallback(RPC_URLS.map(rpc)) : rpc(RPC_URLS[0]);
/** First block worth scanning for events (set after deploying; see .env.example). */
export const ENV_FROM_BLOCK = (env.VITE_FROM_BLOCK ?? "").trim();

/** Chain id, name and native symbol come from VITE_CHAIN_ID / VITE_CHAIN_NAME / VITE_NATIVE_SYMBOL (./network);
 *  without them this is the Portaldot V3 testnet. */
export const portaldot = defineChain({
  id: NETWORK.id,
  name: NETWORK.name,
  // The Substrate side of POT uses 14 decimals, but the Ethereum JSON-RPC adapter reports balances in
  // 18-decimal wei (like every EVM chain), and wallets refuse anything other than 18 here.
  nativeCurrency: { name: NETWORK.symbol, symbol: NETWORK.symbol, decimals: 18 },
  // VITE_RPC_URL overrides the RPC (used for local ganache screenshots / dev); defaults to the public testnet RPC.
  rpcUrls: { default: { http: RPC_URLS } },
});

export const CONSOLE = "https://node-console.portaldot.dev/";
/** the V3 testnet guide; empty on mainnet, where the app does not link it */
export const GUIDE = IS_TESTNET ? "https://github.com/ItsCogumellum/portaldot-v3-testnet-guide" : "";
export const KINDS = ["Invoice", "Content right", "Equipment"] as const;
export const ZERO = "0x0000000000000000000000000000000000000000";

type Eth = {
  request: (a: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (e: string, h: (...a: any[]) => void) => void;
  removeListener?: (e: string, h: (...a: any[]) => void) => void;
};

/** The provider of the wallet the user picked (see lib/wallets). Null until one is selected. */
export function ethereum(): Eth | null {
  return (selectedProvider() as Eth | null) ?? null;
}
/** Is any EVM wallet present in the browser at all? */
export const anyWallet = () => typeof window !== "undefined" && Boolean((window as unknown as { ethereum?: Eth }).ethereum);

export const inFrame = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

/** Read-only client: talks to the RPC directly, never through the wallet, so judges can browse without one. */
const reader = createPublicClient({ chain: portaldot, transport, pollingInterval: 2_000 });
const MIN_VALID_BLOCK_TIME = Date.UTC(2020, 0, 1) / 1000;
let latestBlockClock: { number: bigint; timestamp: number; cachedAt: number } | undefined;
/** Estimate old block times from one recent block; old Portaldot testnet state may be pruned. */
export async function estimateBlockTimestamps(blockNumbers: bigint[]) {
  const result = new Map<bigint, number>();
  let clock = latestBlockClock;
  if (!clock || Date.now() - clock.cachedAt > 30_000) {
    const latest = await reader.getBlock().catch(() => null);
    const timestamp = latest ? Number(latest.timestamp) : 0;
    if (!latest || !Number.isFinite(timestamp) || timestamp < MIN_VALID_BLOCK_TIME || timestamp > Date.now() / 1000 + 3600) return result;
    clock = { number: latest.number, timestamp, cachedAt: Date.now() };
    latestBlockClock = clock;
  }
  for (const block of new Set(blockNumbers)) {
    if (block > clock.number) continue;
    const estimate = clock.timestamp - Number(clock.number - block) * 6;
    if (estimate >= MIN_VALID_BLOCK_TIME && estimate <= clock.timestamp) result.set(block, estimate);
  }
  return result;
}
const rawWallet = () => {
  const eth = ethereum();
  if (!eth) throw new Error("No wallet selected. Click Connect wallet and pick one.");
  return createWalletClient({ chain: portaldot, transport: custom(eth) });
};
/** Gas + fee plan for a write.
 *  - gas: +20% on top of the RPC's estimate (Portaldot's eth_estimateGas can come in slightly low). On Portaldot the
 *    estimate also covers the storage deposit, so the gas limit is worth tens to hundreds of tokens on a deploy (see costs in netconfig.js): the buffer is
 *    capped so gas × fee + value never exceeds the sender's balance (a wallet / node rejects a tx whose *maximum*
 *    cost is above the balance, even though only the used gas is charged). Never below the raw estimate.
 *  - fee: we pass the chain's own gas price as maxFeePerGas with a zero tip. Left to itself a wallet adds its usual
 *    priority fee (e.g. 1.5 gwei) and a base-fee multiplier, which on Portaldot (base fee ≈ 39,000 wei) would show
 *    an absurd maximum fee and fail with "insufficient funds". Portaldot's base fee is constant. */
const KEEP = 10n ** 18n; // keep 1 token of headroom (existential deposit + per-tx fee) when the buffer has to shrink
export function gasPlan(estimate: bigint, fee: bigint, balance: bigint | undefined, value = 0n): bigint {
  const want = (estimate * 12n) / 10n;
  if (balance === undefined || fee <= 0n) return want;
  const room = balance > value + KEEP ? (balance - value - KEEP) / fee : 0n;
  return want <= room ? want : room > estimate ? room : estimate;
}
const NO_FUNDS = /insufficient funds|gas required exceeds|lack of funds/i;
const errorText = (e: unknown) => { const x = e as { shortMessage?: string; message?: string; details?: string }; return `${x?.shortMessage ?? ""} ${x?.details ?? ""} ${x?.message ?? ""}`; };
const about = (v: bigint) => Number(formatUnits(v, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 });
/** Says what is missing when `balance` does not cover the amount sent plus what the chain charges on top, else "". On Portaldot
 *  the gas estimate includes the storage deposit, so `network` (estimate × price) is both. */
export function fundsShort(balance: bigint, value: bigint, network: bigint): string {
  if (balance >= value + network) return "";
  return `Not enough ${TOKEN} for this transaction: it needs about ${about(value + network)} ${TOKEN} (${value > 0n ? `${about(value)} to send and about ${about(network)}` : `about ${about(network)}`} for the storage deposit and gas). This wallet holds ${about(balance)} ${TOKEN}.`;
}
async function feeFields(account: Address, estimate: bigint, value: bigint | undefined) {
  const [price, block, balance] = await Promise.all([
    reader.getGasPrice(),
    reader.getBlock().catch(() => undefined),
    reader.getBalance({ address: account }).catch(() => undefined),
  ]);
  const base = block?.baseFeePerGas ?? null;
  const fee = base !== null && base > price ? base : price;
  const gas = gasPlan(estimate, fee, balance, value ?? 0n);
  // Legacy (type 0) tx with an explicit gasPrice: some wallets (e.g. OKX) re-price EIP-1559 fields with their own
  // multiplier, which on Portaldot inflates the shown max fee past the balance. Portaldot's base fee is constant.
  // gasPlan never goes below the estimate, so with less than this the wallet or the node refuses the transaction
  const short = balance === undefined ? "" : fundsShort(balance, value ?? 0n, estimate * fee);
  return { fields: { gas, gasPrice: fee, type: "legacy" as const }, short };
}
/** Gas and fee for one write, or the reason it cannot be paid for. When the RPC cannot answer, the wallet decides alone. */
async function plannedFees(estimate: Promise<bigint>, account: Address, value: bigint | undefined) {
  const gas = await estimate.catch((e) => { if (NO_FUNDS.test(errorText(e))) throw e; return undefined; });
  const plan = gas ? await feeFields(account, gas, value).catch(() => undefined) : undefined;
  if (plan?.short) throw new Error(plan.short);
  return plan?.fields ?? {};
}
const accountOf = (a: unknown) => (typeof a === "string" ? a : (a as { address: Address }).address) as Address;
const wallet = () => {
  const w = rawWallet();
  return {
    requestAddresses: () => w.requestAddresses(),
    getChainId: () => w.getChainId(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    writeContract: async (args: any): Promise<Hash> => {
      const fees = await plannedFees(reader.estimateContractGas(args), accountOf(args.account), args.value);
      return w.writeContract({ ...args, ...fees });
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    deployContract: async (args: any): Promise<Hash> => {
      const data = encodeDeployData({ abi: args.abi, bytecode: args.bytecode, args: args.args ?? [] } as never);
      const fees = await plannedFees(reader.estimateGas({ account: args.account, data }), accountOf(args.account), 0n);
      return w.deployContract({ ...args, ...fees });
    },
  };
};

export const addr = (v: string): Address | "" => (isAddress(v) ? getAddress(v) : "");
export const short = (v: string) => (v.length < 12 ? v : `${v.slice(0, 6)}…${v.slice(-4)}`);
/** shares are whole numbers; this is the exact form used in inputs, tooltips and CSV */
export const units = (raw: bigint) => raw.toString();

/** Error that carries the hash of the transaction it belongs to, so the UI can show it. */
export class TxError extends Error {
  constructor(message: string, public hash: Hash, public cause?: unknown) { super(message); }
}
export const NO_CODE = "This address doesn't match this PotKit version or isn't deployed on this network.";
export const isNoCode = (e: unknown) => /returned no data|zero data/i.test(`${(e as Error)?.message ?? ""} ${(e as { shortMessage?: string })?.shortMessage ?? ""}`);

export function explain(error: unknown): string {
  const tx = error instanceof TxError ? ` · tx ${error.hash}` : "";
  return explainRaw(error instanceof TxError ? error.cause ?? error : error) + tx;
}
function explainRaw(error: unknown): string {
  if (error instanceof TxError) return error.message;
  if (isNoCode(error)) return NO_CODE;
  const e = error as { shortMessage?: string; message?: string; details?: string };
  const raw = errorText(error);
  if (/user rejected|user denied|rejected the request/i.test(raw)) return "Rejected in wallet.";
  if (NO_FUNDS.test(raw))
    return `Not enough ${TOKEN} for this transaction. The balance must cover the amount you send, the storage deposit and gas.`;
  // PotKit reverts without a reason; the write functions below check the same conditions first and explain them
  if (/execution reverted|transaction reverted|reverted with/i.test(raw) && !(error instanceof Error && error.constructor === Error && !e.shortMessage))
    return "The contract rejected this: its state may have just changed. Reload and try again.";
  // our own input checks throw plain Errors whose text is already meant for the user
  if (error instanceof Error && error.constructor === Error && !e.shortMessage) return error.message;
  return (e?.shortMessage ?? e?.message ?? String(error)).replace(/\s+/g, " ").slice(0, 180);
}

// ---- wallet --------------------------------------------------------------
export async function connect() {
  const [account] = await wallet().requestAddresses();
  if (!account) throw new Error("Wallet returned no account");
  return account;
}
export async function silentAccount(): Promise<Address | ""> {
  const eth = ethereum();
  if (!eth) return "";
  const list = (await eth.request({ method: "eth_accounts" })) as string[];
  return list[0] ? getAddress(list[0]) : "";
}
export const walletChainId = () => wallet().getChainId();

import { switchToPortaldotWith } from "./netswitch";
export { PORTALDOT_ADD_PARAMS, isUnknownChain } from "./netswitch";
export const switchToPortaldot = () => switchToPortaldotWith(ethereum());

export async function disconnectWallet() {
  // EIP-2255 revoke (MetaMask & others); harmless if unsupported
  await ethereum()?.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }).catch(() => {});
}

// ---- tx lifecycle events (UI toasts subscribe) -----------------------------
export type TxEvent = { hash: Hash; state: "pending" | "slow" | "confirmed" | "failed"; block?: number };
const txListeners = new Set<(e: TxEvent) => void>();
export const onTx = (f: (e: TxEvent) => void) => { txListeners.add(f); return () => { txListeners.delete(f); }; };
const emitTx = (e: TxEvent) => txListeners.forEach((f) => f(e));

async function confirm(hash: Hash) {
  emitTx({ hash, state: "pending" });
  let block: number | undefined;
  try {
    const r = await reader.waitForTransactionReceipt({ hash, pollingInterval: 2_000, timeout: 60_000 }).catch((e) => {
      if (!/timed? ?out|WaitForTransactionReceiptTimeout/i.test(`${(e as Error).name} ${(e as Error).message}`))
        throw new TxError("Could not confirm the transaction", hash, e);
      emitTx({ hash, state: "slow" });
      return reader.waitForTransactionReceipt({ hash, pollingInterval: 2_000, timeout: 600_000 }).catch((retryError) => {
        if (/timed? ?out|WaitForTransactionReceiptTimeout/i.test(`${(retryError as Error).name} ${(retryError as Error).message}`))
          throw new TxError(`Still unconfirmed after 10 minutes — ${IS_TESTNET ? "the testnet" : "the network"} may be slow. Check the hash before retrying`, hash);
        throw new TxError("Could not confirm the transaction", hash, retryError);
      });
    });
    block = Number(r.blockNumber);
    if (r.status !== "success") throw new TxError("Transaction reverted on-chain", hash);
    emitTx({ hash, state: "confirmed", block });
    return r;
  } catch (e) {
    emitTx({ hash, state: "failed", ...(block === undefined ? {} : { block }) });
    throw e instanceof TxError ? e : new TxError("Transaction failed", hash, e);
  }
}

/** Who sent an EVM transaction, or undefined when the RPC does not know it. */
export const txSender = (hash: Hash): Promise<Address | undefined> => reader.getTransaction({ hash }).then((t) => t.from, () => undefined);

// ---- contract storage (layout at the top of contracts/PotKit.yul) -------------------------------------------------
/** Pseudo-address for "native POT" as a payment token (settlement and market prices are in POT). */
export const NATIVE = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" as Address;
export const PAY_SYMBOL = TOKEN;
export const PAY_DECIMALS = 18;
export const MAX_SHARES = 1_000_000_000_000n;
export const MAX_AMOUNT = (1n << 96n) - 1n;
const U40 = (1n << 40n) - 1n;
const M160 = (1n << 160n) - 1n;

const hashPair = (a: bigint, b: bigint) => keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [a, b]));
export const slots = {
  count: `0x${"0".repeat(64)}` as Hex,
  issuer: (id: number) => hashPair(BigInt(id), 1n),
  invoice: (id: number) => hashPair(BigInt(id), 2n),
  balance: (id: number, holder: Address) => hashPair(BigInt(hashPair(BigInt(id), 3n)), BigInt(holder)),
  listing: (id: number, seller: Address) => hashPair(BigInt(hashPair(BigInt(id), 4n)), BigInt(seller)),
};

async function word(kit: Address, slot: Hex): Promise<bigint> {
  const v = await reader.getStorageAt({ address: kit, slot });
  return v && v !== "0x" ? BigInt(v) : 0n;
}

// this build's contract: the constructor only returns the runtime, so the deployed code is the tail of the bytecode
const knownKits = new Set<string>();
/** throws NO_CODE unless `kit` holds exactly the contract this app was built for */
export async function assertKit(kit: Address) {
  if (knownKits.has(kit.toLowerCase())) return;
  const code = (await reader.getCode({ address: kit })) ?? "0x";
  if (code.length < 100 || !PotKit.bytecode.endsWith(code.slice(2).toLowerCase())) throw new Error(`${NO_CODE} (returned no data)`);
  knownKits.add(kit.toLowerCase());
}

export const invoiceCount = async (kit: Address) => { await assertKit(kit); return Number(await word(kit, slots.count)); };
export const receiptCount = invoiceCount;

type State = { id: number; exists: boolean; issuer: Address; face: bigint; units: bigint; claimed: bigint; due: number; block: bigint; settled: boolean };
async function readState(kit: Address, id: number): Promise<State> {
  const [a, t] = await Promise.all([word(kit, slots.issuer(id)), word(kit, slots.invoice(id))]);
  return {
    id, exists: t !== 0n, issuer: t ? getAddress(`0x${(a & M160).toString(16).padStart(40, "0")}`) : (ZERO as Address), face: a >> 160n,
    units: t & U40, claimed: (t >> 40n) & U40, due: Number((t >> 80n) & U40), block: (t >> 120n) & U40, settled: t >> 255n === 1n,
  };
}
export const shareBalance = (kit: Address, id: number, holder: Address) => word(kit, slots.balance(id, holder));
export async function readListing(kit: Address, id: number, seller: Address) {
  const w = await word(kit, slots.listing(id, seller));
  return { open: w !== 0n, price: w >> 64n, remaining: w & U40 };
}

// ---- logs -----------------------------------------------------------------------------------------------------------
/** keccak256("Activity(uint256,address,uint256,uint256,uint256,uint256)"): PotKit's only event topic */
export const ACTIVITY_TOPIC = keccak256(toBytes("Activity(uint256,address,uint256,uint256,uint256,uint256)"));
export type Entry = {
  id: number; actor: Address; kind: number; a: bigint; b: bigint; c: bigint; hash: Hash; block: bigint; logIndex: number;
  /** kind 1 (issue) only */
  issue?: { units: bigint; face: bigint; due: number; kind: number; note: string };
};
type RawLog = { topics: readonly Hex[]; data: Hex; transactionHash: Hash | null; blockNumber: bigint | null; logIndex: number | null };

/** Anyone can issue, so a note is untrusted text: control and text-direction characters are removed and it is cut to 140. */
export const cleanNote = (v: string) => [...v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ")].slice(0, 140).join("").trim();

export function decodeLog(l: RawLog): Entry | null {
  if (l.topics[0] !== ACTIVITY_TOPIC || l.topics.length !== 3 || l.data.length < 2 + 4 * 64) return null;
  const at = (i: number) => BigInt(`0x${l.data.slice(2 + i * 64, 2 + (i + 1) * 64)}`);
  const e: Entry = {
    id: Number(BigInt(l.topics[1]!)), actor: getAddress(`0x${l.topics[2]!.slice(26)}`), kind: Number(at(0)), a: at(1), b: at(2), c: at(3),
    hash: l.transactionHash!, block: l.blockNumber ?? 0n, logIndex: l.logIndex ?? 0,
  };
  if (e.kind === 1) {
    let note = "", invoiceKind = 0n;
    try {
      // the log data is the word 1 followed by the arguments of issue() as they were sent
      const args = decodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "string" }], `0x${l.data.slice(66)}`);
      invoiceKind = args[3]; note = args[4];
    } catch { /* hand-made calldata: the note cannot be decoded, the figures still can */ }
    e.issue = { units: e.a, face: e.b, due: Number(e.c), kind: invoiceKind < BigInt(KINDS.length) ? Number(invoiceKind) : 0, note: cleanNote(note) };
  }
  return e;
}

const getLogs = async (kit: Address, from: bigint, to: bigint) =>
  (await reader.getLogs({ address: kit, fromBlock: from, toBlock: to })) as unknown as RawLog[];

// The whole event history of a kit, read once and then only for new blocks. Listings, notes and History all come from it.
type Store = { from: bigint; to: bigint; entries: Map<string, Entry>; ok: boolean; queue: Promise<unknown> };
const stores = new Map<string, Store>();
const keyOf = (e: Entry) => `${e.block}:${e.logIndex}:${e.hash}`;
const RESCAN = 3n; // the newest blocks are read again each time, so a late or reorganised log is not missed

/** where to start when nothing says (no saved deploy block): the oldest issue still in storage, else the last 50,000 blocks */
async function defaultFrom(kit: Address, latest: bigint) {
  const n = Number(await word(kit, slots.count));
  for (let id = 1; id <= Math.min(n, 10); id++) {
    const s = await readState(kit, id);
    if (s.exists) return s.block;
  }
  return latest > 50_000n ? latest - 50_000n : 0n;
}

/** Reads logs from `fromHint` (the deploy block) to the latest block in chunks, because RPCs cap the eth_getLogs range.
 *  `ok` is false when some chunk could not be read. Calls for one kit run one after another. */
export function syncLogs(kit: Address, fromHint?: bigint): Promise<{ entries: Entry[]; ok: boolean }> {
  const key = kit.toLowerCase();
  let st = stores.get(key);
  if (!st) { st = { from: -1n, to: -1n, entries: new Map(), ok: true, queue: Promise.resolve() }; stores.set(key, st); }
  const store = st;
  const run = async () => {
    const latest = await reader.getBlockNumber({ cacheTime: 0 });
    const want = fromHint !== undefined && fromHint <= latest ? fromHint : store.from >= 0n ? store.from : await defaultFrom(kit, latest);
    // Window size comes from ./scanstep: large by default, halved when the RPC refuses a range (and never grown back past
    // that size), retried with a backoff when the gateway fails transiently, and remembered for this browser session.
    const stepKey = `potkit.scanStep.v1:${RPC_URLS[0]}`;
    let scanState = startScan(loadStep(stepKey));
    let ok = true;
    const scan = async (from: bigint, to: bigint) => {
      for (let f = from; f <= to; ) {
        const t = f + scanState.step - 1n > to ? to : f + scanState.step - 1n;
        let attempt = 0;
        for (;;) {
          try {
            for (const l of await getLogs(kit, f, t)) { const e = decodeLog(l); if (e) store.entries.set(keyOf(e), e); }
            f = t + 1n;
            scanState = onScanOk(scanState);
            break;
          } catch (e) {
            if (isTransient(e)) {
              if (attempt < TRANSIENT_RETRIES) { await new Promise((r) => setTimeout(r, backoffMs(attempt++))); continue; }
              ok = false; f = t + 1n; break; // the gateway kept failing: skip this window and say the history is incomplete
            }
            if (scanState.step > SCAN_MIN) { scanState = onScanRefused(scanState); break; } // retry the same start with a smaller window
            ok = false; f = t + 1n; break;
          }
        }
      }
    };
    if (store.from < 0n) { await scan(want, latest); store.from = want; }
    else {
      if (want < store.from) { await scan(want, store.from - 1n); store.from = want; }
      const next = store.to + 1n > RESCAN ? store.to + 1n - RESCAN : 0n;
      await scan(next > store.from ? next : store.from, latest);
    }
    saveStep(stepKey, scanState.ceiling);
    store.to = latest;
    store.ok = store.ok && ok;
    const entries = [...store.entries.values()].sort((p, q) => (p.block === q.block ? p.logIndex - q.logIndex : p.block < q.block ? -1 : 1));
    return { entries, ok: store.ok };
  };
  const next = store.queue.then(run, run);
  store.queue = next.catch(() => undefined);
  return next;
}

// an issue log never changes, so it is read once: straight from the block the contract recorded for it
const issues = new Map<string, Entry>();
async function issueEntry(kit: Address, s: State): Promise<Entry | undefined> {
  const key = `${kit.toLowerCase()}:${s.id}`;
  const have = issues.get(key);
  if (have) return have;
  const found = [...(stores.get(kit.toLowerCase())?.entries.values() ?? [])].find((e) => e.kind === 1 && e.id === s.id)
    ?? (await getLogs(kit, s.block, s.block).catch(() => [] as RawLog[])).map(decodeLog).find((e) => e?.kind === 1 && e.id === s.id) ?? undefined;
  if (found) issues.set(key, found);
  return found;
}

// ---- reads (work without a wallet) ----------------------------------------------------------------------------------
/** receipt and vault are the same PotKit contract (kept as two fields so the UI reads naturally) */
export type Addrs = { receipt: Address; vault: Address };
export const kitAddrs = (kit: Address): Addrs => ({ receipt: kit, vault: kit });
export type Row = {
  id: number;
  /** the wallet that issued the invoice. Anyone can issue: the app always shows this address */
  depositor: Address | "";
  kind: number; note: string;
  /** shares not yet claimed; whole numbers */
  supply: bigint;
  settle: Settle;
  status: Status; dueDate: number; // unix seconds, 0 = none
  /** the issuer cleared the invoice: its storage is gone and the figures below come from its events */
  redeemed: boolean;
};
export const STATUSES = ["Pending", "Due soon", "Overdue", "Settled", "Redeemed"] as const;
export type Status = (typeof STATUSES)[number];
export type Settle = {
  token: Address | ""; faceValue: bigint; settled: boolean; amount: bigint;
  /** shares issued */
  supply: bigint;
  /** wei already claimed */
  paidOut: bigint;
  decimals: number; symbol: string;
};

export const statusOf = (settled: boolean, due: number, now = Date.now() / 1000): Status =>
  settled ? "Settled" : !due ? "Pending" : now > due ? "Overdue" : due - now <= 3 * 86_400 ? "Due soon" : "Pending";
const terms = (face: bigint, settled: boolean, issued: bigint, claimed: bigint): Settle => ({
  token: NATIVE, faceValue: face, settled, amount: settled ? face : 0n, supply: issued,
  paidOut: settled && issued ? (face * claimed) / issued : 0n, decimals: PAY_DECIMALS, symbol: PAY_SYMBOL,
});

/** Invoices [start, start+limit), newest first; start 0 = the newest `limit`. */
export async function loadRows(kit: Address, start = 0, limit = 20, fromHint?: bigint): Promise<Row[]> {
  const n = await invoiceCount(kit);
  const from = start || Math.max(1, n - limit + 1);
  const end = Math.min(n, from + limit - 1);
  return readRows(kit, Array.from({ length: Math.max(0, end - from + 1) }, (_, i) => from + i), fromHint);
}

/** The invoices with these numbers, newest first; numbers that were never issued are left out. */
export async function loadRowsById(kit: Address, ids: number[], fromHint?: bigint): Promise<Row[]> {
  if (!ids.length) return [];
  const n = await invoiceCount(kit);
  const want = [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id >= 1 && id <= n).sort((a, b) => a - b);
  const out: Row[] = [];
  for (let i = 0; i < want.length; i += 40) out.push(...await readRows(kit, want.slice(i, i + 40), fromHint)); // in steps, so a long list does not flood the RPC
  return out.sort((a, b) => b.id - a.id);
}

/** Every invoice `who` has issued, listed, bought, claimed or paid. Shares only move through these, so nothing it holds is missed. */
export async function walletInvoiceIds(kit: Address, who: Address, fromHint?: bigint): Promise<number[]> {
  const me = getAddress(who);
  return [...new Set((await syncLogs(kit, fromHint)).entries.filter((e) => e.actor === me).map((e) => e.id))];
}

async function readRows(kit: Address, ids: number[], fromHint?: bigint): Promise<Row[]> {
  const states = await Promise.all(ids.map((id) => readState(kit, id)));
  // a redeemed invoice left nothing in storage: its figures are in the event history
  const history = states.some((s) => !s.exists) ? (await syncLogs(kit, fromHint).catch(() => ({ entries: [] as Entry[] }))).entries : [];
  const rows = await Promise.all(states.map(async (s): Promise<Row> => {
    if (s.exists) {
      const log = await issueEntry(kit, s);
      return {
        id: s.id, depositor: s.issuer, kind: log?.issue?.kind ?? 0, note: log?.issue?.note ?? "",
        supply: s.units - s.claimed, settle: terms(s.face, s.settled, s.units, s.claimed),
        status: statusOf(s.settled, s.due), dueDate: s.due, redeemed: false,
      };
    }
    const log = history.find((e) => e.kind === 1 && e.id === s.id);
    // claim() only works on a paid invoice, so a claim proves payment even when the payment left no log (Portaldot Wallet)
    const paid = history.some((e) => (e.kind === 4 || e.kind === 5) && e.id === s.id);
    const units = log?.issue?.units ?? 0n;
    return {
      id: s.id, depositor: log?.actor ?? "", kind: log?.issue?.kind ?? 0, note: log?.issue?.note ?? "",
      supply: 0n, settle: terms(log?.issue?.face ?? 0n, paid, units, paid ? units : 0n),
      status: "Redeemed", dueDate: log?.issue?.due ?? 0, redeemed: true,
    };
  }));
  return rows.reverse();
}

/** Every invoice `who` issued, holds shares of or has a listing for, read from contract storage alone. For a Portaldot
 *  Wallet: its purchases leave no event log, so walletInvoiceIds would miss them. Three slots per invoice. */
export async function stateInvoiceIds(kit: Address, who: Address): Promise<number[]> {
  const me = getAddress(who), n = await invoiceCount(kit), out: number[] = [];
  for (let top = n; top >= 1; top -= 40) {
    const ids = Array.from({ length: Math.min(40, top) }, (_, i) => top - i);
    const found = await Promise.all(ids.map(async (id) => {
      const [held, listed, issuer] = await Promise.all([shareBalance(kit, id, me), word(kit, slots.listing(id, me)), word(kit, slots.issuer(id))]);
      return held > 0n || listed !== 0n || (issuer & M160) === BigInt(me);
    }));
    out.push(...ids.filter((_, i) => found[i]));
  }
  return out;
}

export async function loadBalances(kit: Address, who: Address, rows: Row[]) {
  const values = await Promise.all(rows.map((r) => (r.redeemed ? Promise.resolve(0n) : shareBalance(kit, r.id, who))));
  return new Map(rows.map((r, i) => [r.id, values[i]!]));
}

/** what claim() pays for `shares` now: the contract's cumulative rounding over the shares claimed so far */
export function payoutOf(r: Pick<Row, "supply" | "settle">, shares: bigint) {
  const { faceValue: face, supply: issued, settled } = r.settle;
  if (!settled || !issued || !shares) return 0n;
  const claimed = issued - r.supply;
  return (face * (claimed + shares)) / issued - (face * claimed) / issued;
}

export async function loadClaimables(kit: Address, who: Address, rows: Row[]) {
  const balances = await loadBalances(kit, who, rows);
  return new Map(rows.map((r) => [r.id, payoutOf(r, balances.get(r.id) ?? 0n)]));
}

// ---- market ---------------------------------------------------------------------------------------------------------
export type Listing = {
  /** `${receiptId}:${seller}`: one listing per seller and invoice */
  lid: string; seller: Address; price: bigint;
  /** shares still for sale; 0 = sold out, the seller can still close it to get its storage deposit back */
  remaining: bigint; receiptId: number;
  /** block of the newest listing event, for sorting */
  block: bigint;
};
export const listingKey = (id: number, seller: string) => `${id}:${seller.toLowerCase()}`;

/** Every listing whose storage is still set, newest first. Who listed what comes from events, the figures from storage. */
export async function loadListings(kit: Address, fromHint?: bigint): Promise<Listing[]> {
  await assertKit(kit);
  const { entries } = await syncLogs(kit, fromHint);
  const seen = new Map<string, { id: number; seller: Address; block: bigint }>();
  for (const e of entries) if (e.kind === 6) seen.set(listingKey(e.id, e.actor), { id: e.id, seller: e.actor, block: e.block });
  const out = await Promise.all([...seen.values()].map(async (x) => {
    const l = await readListing(kit, x.id, x.seller);
    return l.open ? { lid: listingKey(x.id, x.seller), seller: x.seller, price: l.price, remaining: l.remaining, receiptId: x.id, block: x.block } : null;
  }));
  return out.filter((x): x is Listing => x !== null).sort((a, b) => (a.block < b.block ? 1 : a.block > b.block ? -1 : b.receiptId - a.receiptId));
}
/** what buy() must be sent: price per share times a whole number of shares */
export const listingCost = (price: bigint, amount: bigint) => price * amount;

// ---- writes ---------------------------------------------------------------------------------------------------------
// The contract gives no revert reason, so every write checks the same conditions first and says what is wrong. The call is
// then simulated (by the gas estimate) before the wallet opens.
export type DeployStep = { key: "kit"; address: Address; block: bigint; hash: Hash };
const fail = (message: string): never => { throw new Error(message); };

/** Deploys PotKit — one transaction. `onStep` fires as soon as it confirms (persist it!). */
export async function deployKit(account: Address, onStep?: (s: DeployStep) => void) {
  evmOnly();
  const h = await wallet().deployContract({ abi: PotKit.abi, bytecode: PotKit.bytecode, account, chain: portaldot });
  const r = await confirm(h);
  if (!r.contractAddress) throw new TxError("PotKit deploy returned no address", h);
  const kit = getAddress(r.contractAddress);
  onStep?.({ key: "kit", address: kit, block: r.blockNumber, hash: h });
  return { kit, hash: h };
}

/** Issue, list, close, redeem and deploy are signed by MetaMask or OKX only. */
const evmOnly = () => { if (isPortaldot()) fail(USE_EVM); };

/** What a Portaldot Wallet call is, for its review screen and its record in this browser. */
type Signing = { action: string; amountLabel: string; record: Pick<WalletTx, "action" | "id" | "shares">; receive?: bigint };

/** The signing library is loaded only when needed; tests replace it. */
export const substrateModule = { load: () => import("./substrate") };

/** The same call signed by Portaldot Wallet (./substrate). It emits no EVM log and has no EVM receipt. */
async function sendWithSubstrate(account: Address, kit: Address, functionName: string, args: readonly unknown[], value: bigint, refused: string, what: Signing) {
  const who = portaldotAccount();
  if (!who || who.h160 !== getAddress(account)) fail("The account in Portaldot Wallet changed. Check it and try again.");
  await assertKit(kit);
  const data = encodeFunctionData({ abi: PotKit.abi, functionName, args } as never);
  const { sendWithPortaldot } = await substrateModule.load();
  const tx: Omit<WalletTx, "hash" | "status"> = { at: new Date().toISOString(), chain: NETWORK.id, kit, account, ...what.record, value: value.toString(), ...(what.receive === undefined ? {} : { receive: what.receive.toString() }) };
  let sent: Hash | undefined;
  try {
    const out = await sendWithPortaldot(
      { kit, data, value, from: who!.ss58, signer: portaldotSigner(), action: what.action, amountLabel: what.amountLabel, receive: what.receive, refused },
      (e) => { sent = e.hash; if (e.state === "pending") saveWalletTx({ ...tx, hash: e.hash, status: "pending" }); emitTx(e); },
    );
    saveWalletTx({ ...tx, hash: out.hash, status: "confirmed", block: out.block, ...(out.fee === undefined ? {} : { fee: out.fee.toString() }) });
    await evmReached(BigInt(out.block));
    return { hash: out.hash as Hash, receipt: { logs: [] as unknown[] } };
  } catch (e) {
    if (!sent) {
      if ((e as Error)?.name !== "UserRejectedRequestError") signFail((e as Error)?.message ?? String(e));
      throw e;
    }
    const { message, block } = e as Error & { block?: number };
    // still unconfirmed stays "pending": it may yet be included
    saveWalletTx({ ...tx, hash: sent, status: /unconfirmed/i.test(message) ? "pending" : "failed", error: message, ...(block === undefined ? {} : { block }) });
    throw new TxError(message, sent);
  }
}
/** The app reads through the EVM RPC, which can answer a moment behind the node: wait for the block before re-reading. */
async function evmReached(block: bigint) {
  for (let i = 0; i < 20; i++) {
    if ((await reader.getBlockNumber({ cacheTime: 0 }).catch(() => 0n)) >= block) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

async function send(account: Address, kit: Address, functionName: string, args: readonly unknown[], value: bigint | undefined, refused: string, what?: Signing) {
  if (isPortaldot()) return sendWithSubstrate(account, kit, functionName, args, value ?? 0n, refused, what ?? fail(USE_EVM));
  const call = { address: kit, abi: PotKit.abi, functionName, args, account, ...(value === undefined ? {} : { value }) };
  try { await reader.simulateContract(call as never); }
  catch (e) {
    if (/revert/i.test(`${(e as Error)?.message ?? ""}`)) throw new Error(refused);
    throw e;
  }
  const hash = await wallet().writeContract({ ...call, chain: portaldot });
  const receipt = await confirm(hash);
  return { hash, receipt };
}
const CHANGED = "The contract would reject this: the invoice or listing changed. Reload and try again.";

/** shares as typed by a person: a whole number from 1 */
export function parseShares(text: string): bigint {
  const v = text.trim().replace(/,/g, "");
  if (!/^\d+$/.test(v) || BigInt(v) < 1n) fail("Enter a whole number of shares, 1 or more.");
  return BigInt(v);
}
const openState = async (kit: Address, id: number) => {
  await assertKit(kit);
  const s = await readState(kit, id);
  if (!s.exists) fail(`Invoice #${id} does not exist or was redeemed.`);
  return s;
};

export type NewInvoice = { shares: string; face: string; due?: Date; kind: number; note: string };
/** create + lock: one transaction. All shares go to the caller, who is recorded as the issuer. */
export async function issueInvoice(account: Address, kit: Address, v: NewInvoice) {
  evmOnly();
  await assertKit(kit);
  const shares = parseShares(v.shares);
  if (shares > MAX_SHARES) fail("Shares must be a whole number from 1 to 1,000,000,000,000.");
  const face = parseUnits(v.face.trim(), PAY_DECIMALS);
  if (face <= 0n || face > MAX_AMOUNT) fail("Enter a positive face value.");
  const due = v.due ? BigInt(Math.floor(v.due.getTime() / 1000)) : 0n;
  if (v.due && due <= BigInt(Math.floor(Date.now() / 1000))) fail("Due date must be in the future.");
  const note = v.note.trim();
  if (!note || [...note].length > 140) fail("Enter a note of 1 to 140 characters.");
  const { hash, receipt } = await send(account, kit, "issue", [shares, face, due, BigInt(v.kind), note], undefined, CHANGED);
  const log = (receipt.logs as unknown as RawLog[]).map(decodeLog).find((e) => e?.kind === 1);
  if (!log) throw new TxError("Confirmed, but the invoice event was not found", hash);
  return { hash, id: log.id };
}

export async function redeem(account: Address, kit: Address, id: number) {
  evmOnly();
  const s = await openState(kit, id);
  if (s.issuer !== getAddress(account)) fail("Only the wallet that issued this invoice can redeem it.");
  if (s.settled && s.claimed !== s.units) fail("Every share must be claimed before a paid invoice can be redeemed.");
  if (!s.settled && (await shareBalance(kit, id, account)) !== s.units) fail("You must hold every share to redeem an unpaid invoice (close your listings first).");
  return (await send(account, kit, "redeem", [BigInt(id)], undefined, CHANGED)).hash;
}

// ---- settlement (native POT) ----------------------------------------------
export const fmt = (raw: bigint, decimals: number) => {
  const s = formatUnits(raw, decimals);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
};

/** settle(id) with msg.value = exactly the face value. The contract rejects any other amount, so the amount is never
 *  typed: it is read from the chain right before sending. Anyone can pay. */
export async function settle(account: Address, kit: Address, id: number) {
  const s = await openState(kit, id);
  const raw = settleValue(s.face, s.settled) ?? fail("This invoice is already paid.");
  const balance = await reader.getBalance({ address: account });
  // a Portaldot Wallet's funds are checked against its account on the node, with the deposit and fee (./substrate)
  if (!isPortaldot() && balance < raw) fail(`Not enough ${TOKEN} for this transaction: the invoice is ${fmt(raw, PAY_DECIMALS)} ${PAY_SYMBOL} plus gas, and this wallet holds ${fmt(balance, PAY_DECIMALS)} ${PAY_SYMBOL}.`);
  const { hash } = await send(account, kit, "settle", [BigInt(id)], raw, "This invoice can no longer be paid (already paid or redeemed). Reload and check.",
    { action: `Pay invoice #${id}`, amountLabel: "Face value", record: { action: "settle", id } });
  return { hash, value: raw };
}

export async function claim(account: Address, kit: Address, id: number) {
  const s = await openState(kit, id);
  if (!s.settled) fail("That invoice has not been paid yet.");
  const held = await shareBalance(kit, id, account);
  if (!held) fail("You hold no shares of that invoice (shares in your listing must be taken back first).");
  const receive = (s.face * (s.claimed + held)) / s.units - (s.face * s.claimed) / s.units; // the contract's own rounding
  return (await send(account, kit, "claim", [BigInt(id)], undefined, `The payout could not be delivered: this address does not accept ${TOKEN}.`,
    { action: `Claim the payout of invoice #${id}`, amountLabel: "Amount you send", receive, record: { action: "claim", id, shares: held.toString() } })).hash;
}

/** price is POT per share (decimal string); amount is a whole number of shares. The shares move into escrow. */
export async function listShares(account: Address, kit: Address, id: number, price: string, amount: string) {
  evmOnly();
  const s = await openState(kit, id);
  if (s.settled) fail("This invoice is already paid: its shares can only be claimed.");
  const raw = parseShares(amount);
  const each = parseUnits(price.trim(), PAY_DECIMALS);
  if (each <= 0n || each > MAX_AMOUNT) fail("Enter a positive price.");
  const [bal, open] = await Promise.all([shareBalance(kit, id, account), readListing(kit, id, account)]);
  if (open.remaining) fail("You already have a listing for this invoice. Cancel it first to change the price or amount.");
  if (bal < raw) fail(`You hold only ${bal} shares.`);
  return (await send(account, kit, "list", [BigInt(id), each, raw], undefined, CHANGED)).hash;
}

/** buy pays exactly price x shares; the seller is paid in the same transaction */
export async function buyShares(account: Address, kit: Address, l: Pick<Listing, "receiptId" | "seller">, amount: string, expectedPrice?: bigint) {
  const id = l.receiptId;
  const s = await openState(kit, id);
  if (s.settled) fail("This invoice is already paid: its shares can no longer be bought.");
  const raw = parseShares(amount);
  const now = await readListing(kit, id, l.seller);
  if (raw > now.remaining) fail(`Only ${now.remaining} shares are left in that listing.`);
  if (expectedPrice !== undefined && now.price !== expectedPrice) fail("The seller changed the price. Reload and check it before buying.");
  const cost = listingCost(now.price, raw);
  const balance = await reader.getBalance({ address: account });
  if (!isPortaldot() && balance < cost) fail(`Not enough ${TOKEN} for this transaction: the shares cost ${fmt(cost, PAY_DECIMALS)} ${PAY_SYMBOL} plus the storage deposit and gas, and this wallet holds ${fmt(balance, PAY_DECIMALS)} ${PAY_SYMBOL}.`);
  return (await send(account, kit, "buy", [BigInt(id), l.seller, raw], cost, `The purchase cannot go through: the listing changed, or the seller's address does not accept ${TOKEN}.`,
    { action: `Buy ${raw} ${shareUnit(raw)} of invoice #${id}`, amountLabel: "Price of the shares", record: { action: "buy", id, shares: raw.toString() } })).hash;
}

/** closes your own listing and returns the unsold shares (also when sold out, or after the invoice was paid) */
export async function cancelListing(account: Address, kit: Address, id: number) {
  evmOnly();
  await assertKit(kit);
  if (!(await readListing(kit, id, account)).open) fail("You have no listing for this invoice.");
  return (await send(account, kit, "cancel", [BigInt(id)], undefined, CHANGED)).hash;
}

// ---- v17: native balance + on-chain event feed --------------------------------
export const nativeBalance = (who: Address) => reader.getBalance({ address: who });
/** Transactions this 0x address has sent from the EVM side. */
export const transactionCount = (who: Address) => reader.getTransactionCount({ address: who });

export type ChainEvent = {
  kind: "lock" | "terms" | "settle" | "claim" | "redeem" | "list" | "buy" | "cancel";
  hash: Hash; block: bigint; logIndex: number; time: number; // unix s (0 if unknown)
  timeApprox?: boolean;
  dueDate?: number;
  id: number; actors: Address[]; // everyone involved, for "mine" filtering
  amount?: bigint; value?: bigint; lid?: string; text: string;
};

/** The history feed, newest first, built from PotKit's events from `fromBlockHint` (the deploy block) on. ok=false means
 *  part of the range could not be read. */
export async function loadEvents(a: Addrs, fromBlockHint?: bigint): Promise<{ events: ChainEvent[]; ok: boolean }> {
  const { entries, ok } = await syncLogs(a.vault, fromBlockHint);
  const out: ChainEvent[] = [];
  for (const e of entries) {
    const base = { hash: e.hash, block: e.block, logIndex: e.logIndex, time: 0, id: e.id };
    const id = e.id, who = e.actor;
    if (e.kind === 1) {
      out.push({ ...base, kind: "lock", actors: [who], amount: e.a, text: `#${id} issued with ${e.a} shares` });
      out.push({ ...base, kind: "terms", actors: [who], value: e.b, dueDate: e.issue?.due ?? 0, text: `#${id} terms: ${fmt(e.b, PAY_DECIMALS)} ${PAY_SYMBOL}${e.c ? ` due ${new Date(Number(e.c) * 1000).toLocaleDateString()}` : ""}` });
    } else if (e.kind === 2) out.push({ ...base, kind: "redeem", actors: [who], text: `#${id} redeemed` });
    else if (e.kind === 4) out.push({ ...base, kind: "settle", actors: [who], value: e.a, text: `#${id} settled · ${fmt(e.a, PAY_DECIMALS)} ${PAY_SYMBOL} paid` });
    else if (e.kind === 5) out.push({ ...base, kind: "claim", actors: [who], amount: e.a, value: e.b, text: `#${id} payout claimed` });
    else if (e.kind === 6) out.push({ ...base, kind: "list", actors: [who], lid: listingKey(id, who), amount: e.b, value: e.a, text: `${e.b} shares of #${id} listed` });
    else if (e.kind === 7) {
      const seller = getAddress(`0x${e.c.toString(16).padStart(40, "0")}`);
      out.push({ ...base, kind: "buy", actors: [who, seller], lid: listingKey(id, seller), amount: e.a, value: e.b, text: `${e.a} shares of #${id} bought` });
    } else if (e.kind === 8) out.push({ ...base, kind: "cancel", actors: [who], lid: listingKey(id, who), amount: e.a, text: `Listing of #${id} closed` });
  }
  out.reverse();
  const recent = out.slice(0, 200);
  const times = await estimateBlockTimestamps(recent.map((e) => e.block));
  recent.forEach((e) => { e.time = times.get(e.block) ?? 0; e.timeApprox = e.time > 0; });
  return { events: recent, ok };
}
export const formatNative = (v: bigint) => `${Number(formatUnits(v, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${NETWORK.symbol}`;

// ---- B8: Portaldot (pallet-revive) H160 -> mapped Substrate account ----------
/** SS58 (prefix 42) of the account behind an EVM key: the 20 bytes followed by 12 × 0xEE. Only right for MetaMask, OKX and
 *  other EVM wallets; a Substrate account's 0x address is a hash of it (see ./nodeRpc nativeAddressOf).
 *  Verified against the testnet guide: 0xf7eC65d1…4142 → 5Hfmuhj1AHrTBJiC9zUPnJo1cfG2G52LLMwofSigBnjtto8Y. */
export const mappedAddress = (h160: string, prefix = 42): string => encodeSs58(evmAccountId(h160), prefix);
