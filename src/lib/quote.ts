// What a purchase is worth and what it costs, as pure bigint maths (no viem, no React) so it can be unit tested.

/** One open listing. `face` is the whole invoice's face value and `supply` the shares issued with it. */
export type Quotable = { price: bigint; remaining: bigint; face: bigint; supply: bigint; block: bigint };
export type Fill<T> = { item: T; amount: bigint; cost: bigint; payout: bigint };

/** Listed for less than the share pays out when the invoice is paid in full. */
export const belowFace = (x: Pick<Quotable, "price" | "face" | "supply">) => x.price > 0n && x.supply > 0n && x.price * x.supply < x.face;

/** Splits `budget` over the listings, cheapest against face value first. The price per share alone says nothing: a share of a
 *  near-worthless invoice is always "cheap". Listings at or above face value are left out, and so is any fill whose payout,
 *  rounded down, would not be more than it costs. Face values are what issuers typed: a good ratio is not a safe invoice. */
export function quickQuote<T extends Quotable>(items: T[], budget: bigint): Fill<T>[] {
  const ranked = items.filter((x) => x.remaining > 0n && belowFace(x)).sort((a, b) => {
    const l = a.price * a.supply * b.face, r = b.price * b.supply * a.face; // price / face per share, without dividing
    return l < r ? -1 : l > r ? 1 : a.block < b.block ? -1 : a.block > b.block ? 1 : 0;
  });
  const out: Fill<T>[] = [];
  let left = budget;
  for (const item of ranked) {
    const max = left / item.price;
    const amount = item.remaining < max ? item.remaining : max;
    if (amount <= 0n) continue;
    const cost = item.price * amount, payout = (item.face * amount) / item.supply;
    if (payout <= cost) continue;
    out.push({ item, amount, cost, payout });
    left -= cost;
  }
  return out;
}

/** The measured fees of the wallet that will sign: Portaldot Wallet pays different ones from MetaMask and OKX. */
export const walletRates = <T extends { buyFee: number; claimFee: number; portaldot: { buyFee: number; claimFee: number } }>(costs: T, portaldot: boolean): T =>
  portaldot ? { ...costs, ...costs.portaldot } : costs;

const wei = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;

/** Everything a purchase takes out of the wallet: the price, one storage deposit for each invoice the buyer holds no shares of
 *  yet (returned later) and the network fee of each transaction. Deposit and fee are the measured figures of netconfig.js;
 *  the exact amount is read from the chain just before the wallet opens. */
export function buyNeeds(cost: bigint, newInvoices: number, transactions: number, rates: { slot: number; buyFee: number }) {
  const deposit = wei(rates.slot) * BigInt(newInvoices), fee = wei(rates.buyFee) * BigInt(transactions);
  return { deposit, fee, total: cost + deposit + fee };
}

/** What is left of a purchase if its invoices are paid in full: payout minus price, the fee of each buy transaction and the fee
 *  of one claim per invoice. A small purchase can earn less than those fees, so `net` can be negative. The storage deposit is
 *  not in it: it comes back with the claim. */
export function afterFees(cost: bigint, payout: bigint, transactions: number, invoices: number, rates: { buyFee: number; claimFee: number }) {
  const gain = payout - cost, claimFee = wei(rates.claimFee) * BigInt(invoices), fees = wei(rates.buyFee) * BigInt(transactions) + claimFee;
  return { gain, claimFee, fees, net: gain - fees };
}
