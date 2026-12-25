// This browser's record of what was signed with Portaldot Wallet. Those transactions leave no EVM event log, so History and
// the purchase price cannot be read back from the chain the app scans.
const KEY = "potkit.portaldot.tx";

export type WalletTx = {
  at: string; chain: number; kit: string; account: string; action: "buy" | "settle" | "claim"; id: number;
  shares?: string;
  /** wei sent with the call, and wei the contract paid out */
  value: string; receive?: string;
  /** network fee charged, native units */
  fee?: string;
  hash: string; block?: number; status: "pending" | "confirmed" | "failed"; error?: string;
};

export function readWalletTxs(): WalletTx[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]") as WalletTx[];
    return Array.isArray(list) ? list.filter((t) => t && typeof t.hash === "string" && typeof t.value === "string") : [];
  } catch { return []; }
}
/** Adds a transaction, or updates the one with the same hash. */
export function saveWalletTx(tx: WalletTx) {
  try { localStorage.setItem(KEY, JSON.stringify([tx, ...readWalletTxs().filter((t) => t.hash !== tx.hash)].slice(0, 200))); }
  catch { /* storage blocked: the transaction itself is unaffected */ }
}
export function walletTxsFor(chain: number, kit: string, account: string): WalletTx[] {
  const k = kit.toLowerCase(), a = account.toLowerCase();
  return readWalletTxs().filter((t) => t.chain === chain && t.kit.toLowerCase() === k && t.account.toLowerCase() === a);
}
