// What a purchase leaves after network fees, shown the same way in Quick buy and in the Buy window of one listing.
import { fmt } from "../lib/chain";
import { TOKEN } from "../lib/network";
import type { afterFees } from "../lib/quote";

type After = ReturnType<typeof afterFees>;
export const displayToken = (v: bigint, d = 18, places = 4) => Number(fmt(v, d)).toLocaleString("en-US", { maximumFractionDigits: places });

/** Claim fee and profit after both fees; `after` is null while there is nothing to price. `num` is the figure style of the Buy window. */
export function FeeRows({ after, num = "" }: { after: After | null; num?: "num" | "" }) {
  return <>
    <div><dt>Claim fee, paid later</dt><dd className={num}>{after ? `≈ ${displayToken(after.claimFee)} ${TOKEN}` : "—"}</dd></div>
    <div><dt>Est. profit after fees</dt><dd className={`${num} ${after && after.net < 0n ? "fee-loss neg" : "yield-text"}`.trim()}>{after ? `≈ ${displayToken(after.net)} ${TOKEN}` : "—"}</dd></div>
  </>;
}

/** Says so when the purchase loses money even if the debtor pays in full. It informs; it does not block the purchase. */
export function LossNote({ after }: { after: After | null }) {
  if (!after || after.net >= 0n) return null;
  return <p className="trade-quote-note fee-loss-note" role="status"><b className="fee-loss neg">Loss after fees.</b> Even if paid in full, this purchase loses about {displayToken(-after.net)} {TOKEN}: buying and claiming cost about {displayToken(after.fees)} {TOKEN} in network fees, and {after.gain > 0n ? `the shares earn ${displayToken(after.gain)} ${TOKEN}` : after.gain === 0n ? "the shares pay out no more than their price" : `the shares pay out ${displayToken(-after.gain)} ${TOKEN} less than their price`}.</p>;
}
