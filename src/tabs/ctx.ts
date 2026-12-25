import type { Address, Hash } from "viem";
import type { TxPhase } from "../hooks/useTx";
import type { Addrs, ChainEvent, DeployStep, Listing, Row } from "../lib/chain";

export type Tab = "dashboard" | "issue" | "trade" | "portfolio" | "explore" | "verify" | "history" | "profile" | "pay";
export const TABS: Tab[] = ["dashboard", "issue", "trade", "portfolio", "explore", "verify", "history"];
/** `from` is the wallet that did it; rows saved before 25 Dec 2026 have none. */
export type Log = { at: string; action: string; detail: string; hash?: Hash; from?: string };

export type Ctx = {
  account: Address | ""; chainOk: boolean | null; gated: boolean; busy: string; phase: TxPhase;
  addrs: Addrs | null; setAddrs: (a: Addrs | null) => void; shared: boolean;
  /** payment token: always NATIVE (tPOT); market: the PotKit contract (same as addrs.vault) */
  usd: Address | ""; market: Address | "";
  rows: Row[]; held: Map<number, bigint>; claims: Map<number, bigint>; listings: Listing[];
  events: ChainEvent[]; eventsLoading: boolean; loading: boolean; eventsOk: boolean;
  total: number; loadOlder: () => void;
  /** loads one invoice by number, however old; false when it does not exist */
  ensureRow: (id: number) => Promise<boolean>;
  /** false when a link opened a contract other than the official one: buying and paying are off (src/lib/kit.ts) */
  kitOk: boolean; readyToPay: () => Address;
  saveStep: (s: DeployStep) => void; resetDeployment: () => void;
    /** usdBal / usdRaw: the wallet's tPOT balance (what settlement and market payments use) */
  usdBal: string; usdRaw: bigint; native: bigint | null; nativeLoading: boolean; nativeError: boolean;
  log: Log[]; note: (action: string, detail: string, hash?: Hash) => void;
  run: (label: string, job: () => Promise<void>) => Promise<void>; ready: () => Address; refresh: () => Promise<void>;
  setTab: (t: Tab, params?: Record<string, string>) => void; connect: () => void;
  /** absolute link into the app on the loaded contract, e.g. shareLink("tab=pay&id=1"); it names the contract only when that is not the official one */
  shareLink: (query?: string) => string;
  switchNetwork: () => void;
  walletName: string; openPay: (id: number) => void; param: (k: string) => string;
  /** why issue, list, close and redeem are off for this wallet ("" when they are on): Portaldot Wallet only buys, pays and claims */
  evmOnly: string;
  /** Portaldot Wallet's account in native units (14 decimals), null for other wallets */
  pot: { total: bigint; spendable: bigint } | null;
};

/** shares issued with the invoice; `r.supply` is the outstanding count, which falls as shares are claimed */
export const issuedSupply = (r: Row) => (r.settle.supply > 0n ? r.settle.supply : r.supply);
/** face value per share in wei, rounded down (for display and estimates; payouts use the contract's own rounding) */
export const faceShare = (r: Row) => { const s = issuedSupply(r); return r.settle.faceValue > 0n && s > 0n ? r.settle.faceValue / s : 0n; };
/** face value of `n` shares: multiplied before dividing, so all shares are exactly the face value */
export const faceOfShares = (r: Row, n: bigint) => { const s = issuedSupply(r); return s > 0n ? (r.settle.faceValue * n) / s : 0n; };
export const daysTo = (ts: number) => (ts ? (ts * 1000 - Date.now()) / 86_400_000 : 0);
