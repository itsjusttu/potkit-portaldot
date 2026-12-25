import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { explain, fmt, KINDS, loadRows, PAY_SYMBOL, short, type ChainEvent, type Row } from "../lib/chain";
import { fmtShares, shareUnit } from "../lib/shares";
import { issuedSupply } from "./ctx";
import { NETWORK } from "../lib/network";
import { Addr, Ico } from "../AppUi";
import { type Ctx } from "./ctx";
import { blockUrl, day } from "./shared";
import { kitQuery } from "../routes";
import { readReceiptHistory, settlementPayer } from "./receipt-history";

/** `credit` marks a row about the debtor's payment: an unpaid, overdue invoice is a credit status, not a failed verification. */
type Check = { ok: boolean | null; k: string; v: ReactNode; credit?: boolean };

export function Verify({ c }: { c: Ctx }) {
  const [input, setInput] = useState(c.param("id") || "");
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);
  const [res, setRes] = useState<{ row: Row; at: Date } | null>(null);
  const [copied, setCopied] = useState("");
  const copy = async (value: string, key: string) => {
    try { await navigator.clipboard.writeText(value); setCopied(key); window.setTimeout(() => setCopied(""), 1500); } catch { /* Clipboard may be unavailable outside a secure context. */ }
  };
  const check = useCallback(async (raw: string) => {
    setRes(null);
    if (!c.addrs) return setMsg("No contracts configured. Open a PotKit link or deploy from Issue.");
    const v = raw.trim();
    const n = /^#?[1-9]\d*$/.test(v) ? Number(v.replace(/^#/, "")) : NaN;
    if (!Number.isSafeInteger(n) || n < 1) return setMsg("Enter a positive invoice id, for example 1.");
    setMsg(""); setLoading(true); setRes(null);
    try {
      const [row] = await loadRows(c.addrs.vault, n, 1);
      if (!row) { setMsg(`Invoice #${n} does not exist on this contract.`); return; }
      setRes({ row, at: new Date() });
      lastLookup.current = `${c.addrs.vault}:${n}`;
      const q = new URLSearchParams(location.search); q.set("tab", "verify"); q.set("id", String(n)); history.replaceState(null, "", `${location.pathname}?${q}`);
    } catch (e) { const m = explain(e); setMsg(/HTTP request failed|fetch failed|Failed to fetch|timed out/i.test(m) ? "Could not reach the Portaldot node. Check your connection and try again." : m); } finally { setLoading(false); }
  }, [c.addrs]);
  const lastLookup = useRef("");
  const routeId = c.param("id");
  useEffect(() => {
    if (!routeId || !c.addrs || lastLookup.current === `${c.addrs.vault}:${routeId}`) return;
    lastLookup.current = `${c.addrs.vault}:${routeId}`;
    setInput(routeId);
    void check(routeId);
  }, [routeId, c.addrs, check]);

  const r = res?.row;
  const hist = r ? c.events.filter((e) => e.id === r.id) : [];
  const receiptHistory = r ? readReceiptHistory(c.events).get(r.id) : undefined;
  const payerInfo = r ? settlementPayer(receiptHistory, r.depositor) : null;
  const whoPaid: Check | null = payerInfo ? { ok: null, k: "Who paid", v: payerInfo.byIssuer ? <><Addr a={payerInfo.payer} /> is the issuer's own wallet. Nothing on-chain shows the debtor and the issuer are different people.</> : <><Addr a={payerInfo.payer} /> is not the issuer's wallet. The contract does not know who the real debtor is.</> } : null;
  const redeemed = Boolean(r?.redeemed);
  const paid = Boolean(r?.settle.settled);
  const shares = r ? issuedSupply(r) : 0n;
  const claimed = r ? shares - r.supply : 0n;
  const faceValue = r?.settle.faceValue ?? 0n;
  const dueDate = r?.dueDate ?? 0;
  type ProofStep = { key: string; title: string; done: boolean; fallback: string; event?: ChainEvent; rank: number };
  const proofSteps: ProofStep[] = r ? [
    { key: "lock", title: "Invoice created", done: true, fallback: "The invoice exists on this contract", event: receiptHistory?.lock, rank: 0 },
    { key: "settle", title: "Debtor payment settled", done: paid, fallback: paid ? "Paid, per the contract. The payment itself is not in the event log, as with Portaldot Wallet payments" : "No settlement recorded", event: receiptHistory?.settle, rank: 2 },
    { key: "redeem", title: "Invoice redeemed", done: redeemed, fallback: "Not redeemed", event: receiptHistory?.redeem, rank: 5 },
    ...hist.filter((e) => e.kind === "list").map((event, i) => ({ key: `list-${event.hash}-${i}`, title: `Shares listed · ${fmtShares(event.amount ?? 0n)}`, done: true, fallback: "", event, rank: 1 })),
    ...hist.filter((e) => e.kind === "buy").map((event, i) => ({ key: `buy-${event.hash}-${i}`, title: `Shares sold · ${fmtShares(event.amount ?? 0n)}`, done: true, fallback: "", event, rank: 1 })),
    ...hist.filter((e) => e.kind === "cancel").map((event, i) => ({ key: `cancel-${event.hash}-${i}`, title: "Listing closed", done: true, fallback: "", event, rank: 3 })),
    ...hist.filter((e) => e.kind === "claim").map((event, i) => ({ key: `claim-${event.hash}-${i}`, title: `Payout claimed${event.value ? ` · +${fmt(event.value, 18)} ${PAY_SYMBOL}` : ""}`, done: true, fallback: "", event, rank: 4 })),
  ].sort((a, b) => a.event && b.event
    ? a.event.block === b.event.block ? a.event.logIndex - b.event.logIndex : a.event.block < b.event.block ? -1 : 1
    : a.rank - b.rank) : [];
  const checks: Check[] = r ? [
    c.kitOk ? { ok: true, k: "PotKit contract", v: "The contract this app was made for" } : { ok: false, k: "Not the official PotKit contract", v: "Whoever deployed this contract can invent its issuers, invoices and payment history. Do not rely on anything shown here." },
    { ok: true, k: "Invoice exists on this contract", v: <>PotKit invoice #{r.id} · {KINDS[r.kind]}</> },
    { ok: null, k: "Issuer", v: r.depositor ? <><Addr a={r.depositor} />. Anyone can create an invoice: check that this address belongs to who you expect.</> : "Not found in the readable event range" },
    { ok: true, k: "Record", v: redeemed ? "Redeemed by the issuer. The storage record was cleared; the figures here come from the event log." : "Live in contract storage" },
    { ok: faceValue > 0n ? true : null, k: "Payment terms on-chain", v: faceValue > 0n ? <>{fmt(faceValue, 18)} {PAY_SYMBOL}{dueDate ? ` · due ${day(dueDate)}` : " · no due date"}</> : "Not found in the readable event range" },
    { ok: paid ? true : r.status === "Overdue" ? false : null, credit: true, k: "Debtor payment", v: paid ? <>Paid {fmt(faceValue, 18)} {PAY_SYMBOL}. The contract accepts only the exact face value.</> : redeemed ? "No payment is logged. Payments signed with Portaldot Wallet are not in the event log, so this does not prove the invoice went unpaid" : r.status === "Overdue" ? "Overdue, not paid" : "Not yet due" },
    { ok: paid ? (claimed === shares ? true : null) : null, k: "Shares claimed", v: paid ? <>{fmtShares(claimed)} of {fmtShares(shares)} {shareUnit(shares)} claimed</> : <>{fmtShares(shares)} {shareUnit(shares)} issued; nothing to claim until payment</> },
    ...(whoPaid ? [whoPaid] : []),
  ] : [];
  const fails = checks.filter((x) => x.ok === false && !x.credit).length;
  const overdueUnpaid = Boolean(r && !redeemed && !paid && r.status === "Overdue");
  const verdict = !r ? "" : !c.kitOk ? "NOT OFFICIAL" : redeemed ? (paid ? "PAID · REDEEMED" : "REDEEMED · NO PAYMENT LOGGED") : overdueUnpaid ? "OVERDUE · UNPAID" : paid ? "SETTLED" : "OPEN · UNPAID";
  const link = r && c.addrs ? `${location.origin}${location.pathname}${kitQuery(c.addrs.vault, `tab=verify&id=${r.id}`)}` : "";

  return (
    <div className="verify">
      <section className="verify-intro"><div><p className="kicker">Public verification · Portaldot V3</p><h1>Verify an invoice</h1><p>Read the terms, shares and settlement state directly from the selected PotKit contract.</p></div><span className="verify-network"><i /> Chain {NETWORK.id}</span></section>
      <div className="verify-scope"><Ico n="info" /><p><b>What this proof checks:</b> the invoice terms, shares and settlement events read from Portaldot. Anyone can create an invoice: this does not confirm that the off-chain invoice or claim is genuine, or that it will be paid.</p></div>
      <div className="verify-lookup">
        <div className="verify-lookup-copy"><h2 className="h-sub">Look up an invoice</h2><p>Enter an invoice ID to read current contract state.</p></div>
        <form className="v-search" onSubmit={(e) => { e.preventDefault(); void check(input); }}>
          <label htmlFor="v-in" className="sr-only">Invoice ID</label>
          <div className="tb-search"><Ico n="search" /><input id="v-in" inputMode="numeric" placeholder="Invoice id (e.g. 4)" value={input} onChange={(e) => setInput(e.target.value)} /></div>
          <button className="btn primary" type="submit" disabled={loading}>{loading ? "Reading…" : "Verify on-chain"}</button>
        </form>
      </div>
      {msg && <p className="banner err" role="alert">{msg}</p>}
      {loading && !res && <div className="verify-skel" role="status" aria-busy="true" aria-label="Reading Portaldot"><i className="skel h3 w40" /><i className="skel w80" /><i className="skel w60" /><i className="skel h3 w100" /><i className="skel w70" /></div>}
      {!res && !loading && !msg && <p className="muted verify-empty">Enter an invoice id to inspect its current on-chain state.</p>}
      {!res && !loading && c.rows.length > 0 && (
        <section className="verify-picks" aria-label="Invoices on this contract">
          <h2 className="h-sub">Or pick an invoice on this contract</h2>
          <div className="verify-pick-list">
            {[...c.rows].sort((a, b) => b.id - a.id).slice(0, 6).map((row) => (
              <button key={row.id} type="button" className="verify-pick" onClick={() => { setInput(String(row.id)); void check(String(row.id)); }}>
                <b className="num">#{row.id}</b><span>{row.note || KINDS[row.kind]}</span>
                <small>{row.redeemed ? "Redeemed" : row.settle.settled ? "Settled" : row.status === "Pending" ? "Open" : row.status}</small>
              </button>
            ))}
          </div>
        </section>
      )}
      {res && r && (
        <div className="verify-result" aria-live="polite">
          <article className={`cert ${fails || overdueUnpaid ? "bad" : redeemed && !paid ? "warn" : "good"}`}>
            <i className="c-c tl" /><i className="c-c tr" /><i className="c-c bl" /><i className="c-c br" />
            <header className="cert-head">
              <div>
                <p className="kicker">PotKit invoice #{r.id}</p>
                <h2 className="cert-title">{r.note || KINDS[r.kind]}</h2>
                <p className="cert-note">{KINDS[r.kind]} · issuer-provided</p>
              <div className="cert-status">{paid && <span className="is-paid">● SETTLED</span>}{!paid && <span>{redeemed ? "● NO PAYMENT LOGGED" : "● UNPAID"}</span>}{redeemed && <span className="is-redeemed">● REDEEMED</span>}</div>
              </div>
              <div className="seal" aria-label={`Verdict: ${verdict}`}>
                <svg viewBox="0 0 120 120" aria-hidden><circle cx="60" cy="60" r="54" /><circle cx="60" cy="60" r="44" /><path d={fails ? "M44 44l32 32M76 44 44 76" : overdueUnpaid ? "M60 36v28M60 80v1" : "M40 61l14 14 27-30"} /></svg>
                <b>{verdict}</b>
              </div>
            </header>
            <dl className="cert-facts">
              <div><dt>FACE VALUE</dt><dd>{faceValue ? `${fmt(faceValue, 18)} ${PAY_SYMBOL}` : "Not found"}</dd></div>
              <div><dt>SHARES ISSUED</dt><dd>{shares > 0n ? fmtShares(shares) : "Not found"}</dd></div>
              <div><dt>DUE DATE</dt><dd>{dueDate ? day(dueDate) : "Not set"}</dd></div>
              <div><dt>ISSUER</dt><dd>{r.depositor ? <Addr a={r.depositor} /> : "Not found"}</dd></div>
            </dl>
            {redeemed && paid && <div className="cert-summary"><Ico n="check" size={16} /><span>Settled {fmt(faceValue, 18)} {PAY_SYMBOL} · {fmtShares(shares)}/{fmtShares(shares)} shares paid out · Lifecycle complete</span></div>}
            <section className="cert-checks" aria-labelledby="cert-checks-t">
              <h3 id="cert-checks-t" className="h-sub">On-chain state checks</h3>
              <ul className="vchecks">{checks.map((x) => (
                <li key={x.k} className={x.ok === true ? "pass" : x.ok === false ? "fail" : "na"}>
                  <span className="vc-i"><Ico n={x.ok === true ? "check" : x.ok === false ? "x" : "dash"} /></span>
                  <span className="vc-k">{x.k}<span className="sr-only">: {x.ok === true ? "pass" : x.ok === false ? "fail" : "not applicable"}</span><small>{x.v}</small></span>
                </li>
              ))}</ul>
            </section>
            <footer className="cert-foot">
              <div className="cert-contract"><span>CONTRACT</span><Addr a={c.addrs!.vault} label={c.kitOk ? "PotKit · Portaldot V3" : "Not the official contract"} /></div>
              <button className="btn" onClick={() => void copy(link, "proof")}><Ico n={copied === "proof" ? "check" : "link"} /> {copied === "proof" ? "Link copied" : "Share proof"}</button>
            </footer>
            {overdueUnpaid && <p className="cert-disclaimer">Past due and unpaid. The contract still accepts purchases of this invoice's shares after the due date; this app hides Buy on overdue listings.</p>}
            <p className="cert-disclaimer">Read {res.at.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })} from chain {NETWORK.id}. This proves on-chain state, not the authenticity of off-chain invoice documents.</p>
          </article>
          <aside className="proof-trail">
            <header><div><h2 className="h-sub">On-chain proof trail</h2><p className="muted">Current status is shown above; the events below come from the readable history.</p></div><span>{hist.length}<small>events loaded</small></span></header>
            {!c.eventsOk && <p className="proof-scan-note">The RPC event scan is incomplete. Missing steps below may exist outside the range that could be read.</p>}
            <ol className="proof-events">{proofSteps.map((step) => (
              <li key={step.key} className={step.done ? "done" : "pending"}>
                <span className="proof-event-icon"><Ico n={step.done ? "check" : "dash"} size={14} /></span>
                <div className="proof-event-body"><b>{step.title}</b>
                  {step.event ? <><small>Block {step.event.block.toString()}{step.event.time ? ` · ${step.event.timeApprox ? "~" : ""}${new Date(step.event.time * 1000).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}</small><div className="proof-tx-actions"><a className="proof-tx" href={blockUrl(step.event.block)} target="_blank" rel="noreferrer" aria-label={`Open block ${step.event.block} (contains transaction ${step.event.hash}) in the node console`}><code>{short(step.event.hash)}</code><span>Open block ↗</span></a><button type="button" className="proof-tx" title="Copy full transaction hash" onClick={() => void copy(step.event!.hash, step.event!.hash)}>{copied === step.event.hash ? "Copied" : "Copy tx"}</button></div></>
                    : <small>{step.done ? step.fallback : c.eventsOk ? step.fallback : "Not found in the readable event range"}</small>}
                </div>
              </li>
            ))}</ol>
          </aside>
        </div>
      )}
    </div>
  );
}
