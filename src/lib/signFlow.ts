// What the person sees around a Portaldot Wallet signature: the review before the wallet opens, then the progress and the
// result. The extension may show only raw bytes, so nothing is signed unless this screen was shown and confirmed.

export type Review = {
  action: string;
  /** label of the amount sent with the call, e.g. "Face value" */
  amountLabel: string;
  // all in native units (14 decimals)
  amount: bigint;
  deposit: bigint;
  /** storage deposit that comes back to this account */
  refund: bigint;
  /** what the contract pays this account (claim) */
  receive: bigint;
  /** the network fee at the signed limits; the charged fee is usually lower */
  fee: bigint;
  spendable: bigint;
  account: string;
  contract: string;
};
export type SignState = { step: "review" | "wallet" | "chain" | "done" | "failed"; /** absent when it failed before there was anything to review */ review?: Review; hash?: string; block?: number; paidFee?: bigint; /** what the account can spend once the transaction is in its block */ spendableAfter?: bigint; error?: string } | null;

let state: SignState = null;
let answer: ((ok: boolean) => void) | null = null;
const listeners = new Set<() => void>();
const set = (next: SignState) => { state = next; listeners.forEach((f) => f()); };
const settle = (ok: boolean) => { const a = answer; answer = null; a?.(ok); };

export const signState = () => state;
export const subscribeSign = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** Resolves true only when the person confirms on the review screen; false when there is no screen to show it on. */
export function askReview(review: Review): Promise<boolean> {
  settle(false);
  if (!listeners.size) return Promise.resolve(false);
  return new Promise((resolve) => { answer = resolve; set({ step: "review", review }); });
}
export function confirmReview() { if (state?.step === "review" && answer) { set({ ...state, step: "wallet" }); settle(true); } }
export function signProgress(patch: Partial<NonNullable<SignState>>) { if (state) set({ ...state, ...patch }); }
/** The balance read after a signature arrives late: it is kept only if its own transaction is still on screen. */
export function signBalance(hash: string, spendableAfter: bigint) { if (state?.hash === hash) set({ ...state, spendableAfter }); }
/** Something stopped a signature, maybe before the review: the screen says what, so it is not lost behind another panel. */
export function signFail(error: string) { settle(false); set({ ...state, step: "failed", error }); }
/** Closes the screen. Before signing that cancels; after it, the transaction goes on. */
export function closeSign() { set(null); settle(false); }
