// Screens for Portaldot Wallet: the balance card shown while it is connected, and the review and result of every signature.
// The extension may show only raw data, so the figures to check are shown here first.
import { useEffect, useState, useSyncExternalStore } from "react";
import { Addr, Drawer, Ico, toast } from "./AppUi";
import { FundWithIBridge } from "./IBridge";
import { choosePortaldotAccount, portaldotAccount, portaldotAccounts, USE_EVM } from "./lib/portaldotWallet";
import { POT_DECIMALS } from "./lib/nodeRpc";
import { closeSign, confirmReview, signState, subscribeSign, type Review } from "./lib/signFlow";
import { fmt, short } from "./lib/chain";
import { IS_TESTNET, TOKEN } from "./lib/network";
import { blockUrl } from "./tabs/shared";

const exact = (v: bigint) => `${fmt(v, POT_DECIMALS)} ${TOKEN}`;
/** Six decimals, rounded up, so a figure shown is never below what it stands for; the exact value is in the tooltip. */
const upTo6 = (v: bigint) => { const unit = 10n ** 8n; return `${fmt((v + unit - 1n) / unit, 6)} ${TOKEN}`; };
/** Six decimals, rounded down: for balances, so they are never overstated. */
const atMost6 = (v: bigint) => `${fmt(v / 10n ** 8n, 6)} ${TOKEN}`;
const Pot = ({ v, show = upTo6 }: { v: bigint; show?: (v: bigint) => string }) => <span className="num" title={exact(v)}>{show(v)}</span>;
const copy = (text: string, what: string) => void (navigator.clipboard?.writeText(text) ?? Promise.reject())
  .then(() => toast({ kind: "ok", title: `${what} copied`, detail: text }))
  .catch(() => toast({ kind: "err", title: "Copy failed", detail: text }));

export type Pot = { total: bigint; spendable: bigint };

/** `full` shows the address and notes open; elsewhere they fold away so the page itself stays in view. */
export function PortaldotCard({ account, pot, loading, full, onRefresh }: { account: string; pot: Pot | null; loading: boolean; full: boolean; onRefresh: () => void }) {
  useEffect(() => { void import("./lib/substrate").then((s) => s.warmUp()).catch(() => {}); }, []); // the signing library, loaded only for this wallet
  const who = portaldotAccount();
  if (!who || who.h160 !== account) return null;
  const all = portaldotAccounts();
  const details = <>
    <p className="potw-addr"><span>Address</span><code className="mono">{who.ss58}</code><button type="button" className="btn sm" onClick={() => copy(who.ss58, "Address")}><Ico n="copy" size={14} /> Copy</button></p>
    <ul className="potw-notes">
      <li><b>Keep 0.1 {TOKEN} in this account.</b> Below that the network closes it and the remainder is lost.</li>
      <li>Invoices and shares held in MetaMask or OKX do not appear here. This wallet has its own 0x address: <Addr a={who.h160} /></li>
      <li>It can buy, pay and claim. To issue, list, close a listing or redeem: {USE_EVM}.</li>
    </ul>
  </>;
  return (
    <section className="potw" aria-label="Portaldot Wallet balance">
      <header>
        <b>Portaldot Wallet</b>
        {all.length > 1 && <select aria-label="Portaldot Wallet account" value={who.ss58} onChange={(e) => choosePortaldotAccount(e.target.value)}>{all.map((a) => <option key={a.ss58} value={a.ss58}>{a.name} · {short(a.ss58)}</option>)}</select>}
        <button type="button" className="btn sm" disabled={loading} onClick={onRefresh}>{loading ? "Reading…" : "Refresh"}</button>
      </header>
      <dl className="potw-figures">
        <div><dt>Balance</dt><dd>{pot ? <Pot v={pot.total} show={atMost6} /> : loading ? "Reading…" : "Balance unavailable"}</dd></div>
        <div><dt>Spendable, after the 0.1 {TOKEN} minimum</dt><dd>{pot ? <Pot v={pot.spendable} show={atMost6} /> : "—"}</dd></div>
      </dl>
      {pot?.total === 0n && (IS_TESTNET ? <p className="potw-note">This account has no {TOKEN} yet. Send {TOKEN} to the address below.</p> : <FundWithIBridge account={account} />)}
      {full ? details : <details className="potw-more"><summary>Address, the 0.1 {TOKEN} minimum and what this wallet can do</summary>{details}</details>}
    </section>
  );
}

/** `spendable` is left out when no current figure is known: after sending, the one from the review is out of date. */
function Figures({ r, spendable }: { r: Review; spendable?: bigint }) {
  const total = r.amount + r.deposit + r.fee;
  return (
    <dl className="facts">
      <div><dt>Action</dt><dd>{r.action}</dd></div>
      <div><dt>{r.amountLabel}</dt><dd><Pot v={r.amount} show={exact} /></dd></div>
      <div><dt>Storage deposit</dt><dd>{r.deposit ? <Pot v={r.deposit} /> : "none"}</dd></div>
      {r.refund > 0n && <div><dt>Storage deposit returned to you</dt><dd><Pot v={r.refund} show={atMost6} /></dd></div>}
      <div><dt>Network fee, at most</dt><dd><Pot v={r.fee} /></dd></div>
      <div className="you-pay"><dt>Total leaving your wallet, at most</dt><dd><Pot v={total} /></dd></div>
      {r.receive > 0n && <div className="you-get"><dt>You receive</dt><dd><Pot v={r.receive} show={exact} /></dd></div>}
      {spendable !== undefined && <div><dt>Spendable now</dt><dd><Pot v={spendable} show={atMost6} /></dd></div>}
      <div><dt>Signing account</dt><dd><Addr a={r.account} /></dd></div>
      <div><dt>PotKit contract</dt><dd><Addr a={r.contract} /></dd></div>
    </dl>
  );
}

export function SignDialog() {
  const s = useSyncExternalStore(subscribeSign, signState, () => null);
  const [copied, setCopied] = useState(false);
  const open = s !== null;
  // another drawer can be open underneath (Pay, Buy): keys belong to this one while it is up
  useEffect(() => {
    if (!open) return;
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); closeSign(); return; }
      if (e.key !== "Tab") return;
      e.stopPropagation(); e.preventDefault();
      const box = [...document.querySelectorAll<HTMLElement>(".dr-back.sign-dialog .drawer :is(button:not(:disabled), a[href])")];
      if (!box.length) return;
      const i = box.indexOf(document.activeElement as HTMLElement);
      box[(i + (e.shiftKey ? -1 : 1) + box.length) % box.length]!.focus();
    };
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, [open]);
  const title = !s ? "" : s.step === "review" ? "Review before signing" : s.step === "wallet" ? "Approve in Portaldot Wallet" : s.step === "chain" ? "Waiting for a block" : s.step === "done" ? "Done" : "Not completed";
  return (
    <Drawer open={open} onClose={closeSign} kicker="Portaldot Wallet" title={title} className="sign-dialog">
      {s && <>
        {(s.step === "done" || s.step === "failed") && <div className="tags"><span className={`tag ${s.step === "done" ? "paid" : "bad"}`}>{s.step === "done" ? "Confirmed" : "Failed"}</span></div>}
        {s.step === "failed" && <p role="alert">{s.error}</p>}
        {s.review && <Figures r={s.review} spendable={s.step === "review" || s.step === "wallet" ? s.review.spendable : s.step === "done" ? s.spendableAfter : undefined} />}
        {s.step === "review" && <>
          <p className="muted">Portaldot Wallet may show only raw data, so check the figures here. PotKit does not verify the invoice behind a payment or purchase, and a payment cannot be taken back.</p>
          <div className="row confirm-acts">
            <button type="button" className="btn" onClick={closeSign}>Cancel</button>
            <button type="button" className="btn primary" onClick={confirmReview}>Sign in Portaldot Wallet</button>
          </div>
        </>}
        {s.step === "wallet" && <p role="status">Approve the request in the wallet window. Cancel it there to stop.</p>}
        {(s.step === "chain" || s.step === "done" || s.step === "failed") && s.hash && <>
          {s.step === "chain" && <p role="status">The transaction was sent. Keep this tab open.</p>}
          <dl className="facts">
            {s.block !== undefined && <div><dt>Block</dt><dd className="num">{s.block}</dd></div>}
            {s.paidFee !== undefined && <div><dt>Network fee charged</dt><dd><Pot v={s.paidFee} /></dd></div>}
            <div><dt>Transaction</dt><dd><code className="mono">{short(s.hash)}</code> <button type="button" className="btn sm" onClick={() => void navigator.clipboard?.writeText(s.hash!).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button></dd></div>
          </dl>
          {s.block !== undefined && <a className="btn" href={blockUrl(s.block)} target="_blank" rel="noreferrer">View block {s.block} in the Portaldot explorer <Ico n="ext" size={13} /></a>}
          {s.step !== "chain" && <div className="row confirm-acts"><button type="button" className="btn primary" onClick={closeSign}>Close</button></div>}
        </>}
        {s.step === "failed" && !s.hash && <div className="row confirm-acts"><button type="button" className="btn" onClick={closeSign}>Close</button></div>}
      </>}
    </Drawer>
  );
}
