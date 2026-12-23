// Which invoices the app has to load, beyond the newest page. Pure, so it can be unit tested.
// Anyone can issue and redeem invoices cheaply, so "the newest 20" can be all noise: what a wallet holds, what is for sale and
// what a link names must be found whatever its number.

/** Loaded rows and newly read ones as one list, newest first; a newer reading of the same invoice wins. */
export function mergeRows<T extends { id: number }>(have: T[], next: T[]): T[] {
  return [...new Map([...have, ...next].map((r) => [r.id, r])).values()].sort((a, b) => b.id - a.id);
}

/** The newest `n` invoice numbers that are not loaded yet; loaded rows may have gaps. */
export function nextOlder(total: number, have: Iterable<number>, n = 20): number[] {
  const got = new Set(have), out: number[] = [];
  for (let id = total; id >= 1 && out.length < n; id--) if (!got.has(id)) out.push(id);
  return out;
}

/** Invoices that must be loaded: every one this wallet issued or traded, every one with shares for sale, and this wallet's own
 *  listings, sold-out ones too. `mine` comes from walletInvoiceIds (chain.ts). */
export function neededIds(mine: Iterable<number>, listings: { receiptId: number; seller: string; remaining: bigint }[], account: string): number[] {
  const me = account.toLowerCase();
  return [...new Set([...mine, ...listings.filter((l) => l.remaining > 0n || (me !== "" && l.seller.toLowerCase() === me)).map((l) => l.receiptId)])];
}
