// The actions this browser saved, shown only to the wallet that made them.
import type { Log } from "../tabs/ctx";

/** Rows of `account`. A row whose wallet is not known belongs to nobody, so it is shown to nobody. */
export const ownLog = (log: Log[], account: string) =>
  account ? log.filter((l) => l.from?.toLowerCase() === account.toLowerCase()) : [];

/** Hashes of older rows that were saved without a wallet: their sender can be looked up on chain. */
export const unknownSenders = (log: Log[]) => [...new Set(log.flatMap((l) => (l.hash && !l.from ? [l.hash] : [])))];

/** Fills in the senders that were found; returns the same list when there is nothing new. */
export function withSenders(log: Log[], found: ReadonlyMap<string, string>): Log[] {
  if (!log.some((l) => !l.from && l.hash && found.has(l.hash))) return log;
  return log.map((l) => (!l.from && l.hash && found.has(l.hash) ? { ...l, from: found.get(l.hash)! } : l));
}
