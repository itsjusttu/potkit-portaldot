import { useState } from "react";
import type { Address } from "viem";
import { cancelListing, claim, fmt, KINDS, redeem, units, type Row } from "../lib/chain";
import { approxShares, fmtShares, shareUnit } from "../lib/shares";
import { Empty, Ico, toast } from "../AppUi";
import { faceOfShares, issuedSupply, type Ctx } from "./ctx";
import { day, download, issuerName, SettleBadge, Term, txBlock, Why } from "./shared";
import { ReceiptThumb } from "./ReceiptThumb";
import { toCsv, toIcs } from "./insights";
import { SkelRows } from "./Explore";
import { NETWORK, TOKEN } from "../lib/network";
import { walletTxsFor } from "../lib/walletLog";

/** Portfolio grouped like a brokerage account: balances first, then what can be claimed, the shares held,
    open listings and the receipts this wallet issued. Every row states its next step. */
export function Portfolio({ c }: { c: Ctx }) {
  const [receiptScope, setReceiptScope] = useState<"active" | "history">("active");
  const dis = Boolean(c.busy) || c.gated;
  const why = txBlock(c);
  const off = Boolean(c.evmOnly); // Portaldot Wallet: claim only, no list, close or redeem
  const me = c.account.toLowerCase();
  const pctOf = (bal: bigint, supply: bigint) => { if (supply <= 0n) return "0"; const bps = (bal * 10000n) / supply; return (Number(bps) / 100).toFixed(bps % 10n === 0n ? 1 : 2); };
  const holdings = c.rows.filter((r) => (c.held.get(r.id) ?? 0n) > 0n);
  const receipts = c.rows.filter((r) => r.depositor.toLowerCase() === me);
  // every listing of this wallet, sold out ones too: closing one returns its storage deposit
  const myListings = c.listings.filter((l) => l.seller.toLowerCase() === me);
  const claimable = c.rows.filter((r) => r.settle.settled && !r.redeemed && (c.claims.get(r.id) ?? 0n) > 0n);
  const isDepositor = (r: Row) => r.depositor.toLowerCase() === me;
  const redeemBtn = (r: Row) => <button className="btn sm" disabled={dis || off} title={c.evmOnly || undefined} onClick={() => void c.run(`red${r.id}`, async () => { const h = await redeem(c.ready(), c.addrs!.vault, r.id); c.note("Redeemed", `#${r.id} cleared`, h); })}>{c.busy === `red${r.id}` ? "Redeeming…" : "Redeem"}</button>;
  const dec = 18; // native POT
  const valueAt = (id: number, bal: bigint) => { const r = c.rows.find((x) => x.id === id); return r ? faceOfShares(r, bal) : 0n; };
  // cost basis from on-chain Bought events where you were the buyer
  const buys = new Map<number, { shares: bigint; cost: bigint }>();
  for (const e of c.events) if (e.kind === "buy" && e.actors[0]?.toLowerCase() === me) { const b = buys.get(e.id) ?? { shares: 0n, cost: 0n }; buys.set(e.id, { shares: b.shares + (e.amount ?? 0n), cost: b.cost + (e.value ?? 0n) }); }
  // purchases signed with Portaldot Wallet are in no event log: their price is in this browser's own record
  if (c.pot && c.addrs) for (const t of walletTxsFor(NETWORK.id, c.addrs.vault, c.account)) if (t.action === "buy" && t.status === "confirmed") { const b = buys.get(t.id) ?? { shares: 0n, cost: 0n }; buys.set(t.id, { shares: b.shares + BigInt(t.shares ?? "0"), cost: b.cost + BigInt(t.value) }); }
  const listedOf = (id: number) => myListings.filter((l) => l.receiptId === id).reduce((s, l) => s + l.remaining, 0n);
  const totalValue = holdings.reduce((s, r) => s + valueAt(r.id, c.held.get(r.id) ?? 0n), 0n) + myListings.reduce((s, l) => { const r = c.rows.find((x) => x.id === l.receiptId); return r && !r.settle.settled ? s + faceOfShares(r, l.remaining) : s; }, 0n);
  const claimTotal = claimable.reduce((s, r) => s + (c.claims.get(r.id) ?? 0n), 0n);
  const activeReceipts = receipts.filter((r) => !r.redeemed);
  const historyReceipts = receipts.filter((r) => r.redeemed);
  const visibleReceipts = receiptScope === "active" ? activeReceipts : historyReceipts;
  const claimBtn = (r: Row, primary = true) => (
    <button className={`btn sm ${primary ? "primary" : ""}`} disabled={dis} onClick={() => void c.run(`claim${r.id}`, async () => {
      const h = await claim(c.ready(), c.addrs!.vault, r.id); c.note("Payout claimed", `#${r.id} · ${fmt(c.claims.get(r.id) ?? 0n, r.settle.decimals)} ${r.settle.symbol}`, h);
    })}>{c.busy === `claim${r.id}` ? "Claiming…" : `Claim ${fmt(c.claims.get(r.id) ?? 0n, r.settle.decimals)} ${TOKEN}`}</button>
  );
  // one claim per receipt, in order; a rejected signature stops the rest, confirmed claims stay done
  const claimAll = () => void c.run("claim-all", async () => {
    let done = 0;
    for (const r of claimable) {
      try { const h = await claim(c.ready(), c.addrs!.vault, r.id); done++; c.note("Payout claimed", `#${r.id} · ${fmt(c.claims.get(r.id) ?? 0n, r.settle.decimals)} ${r.settle.symbol}`, h); }
      catch (e) { if (!done) throw e; toast({ kind: "err", title: `Stopped after ${done} of ${claimable.length} claims`, detail: "The confirmed claims are done. Claim the rest when ready." }); return; }
    }
  });
  const exportCsv = () => {
    const pos = holdings.map((r) => { const b = buys.get(r.id); return ["share position", r.id, r.note, KINDS[r.kind], r.status, units(c.held.get(r.id) ?? 0n), fmt(valueAt(r.id, c.held.get(r.id) ?? 0n), dec), b ? fmt(b.cost, dec) : "", r.dueDate ? new Date(r.dueDate * 1000).toISOString().slice(0, 10) : "", fmt(c.claims.get(r.id) ?? 0n, dec)]; });
    const iss = receipts.map((r) => ["issued invoice", r.id, r.note, KINDS[r.kind], r.status, units(r.supply), r.settle.faceValue > 0n ? fmt(r.settle.faceValue, dec) : "", "", r.dueDate ? new Date(r.dueDate * 1000).toISOString().slice(0, 10) : "", ""]);
    download(`potkit-portfolio-${c.account.slice(0, 8)}.csv`, toCsv(["type", "invoice", "note", "kind", "status", "shares", `face value ${TOKEN}`, `bought for ${TOKEN}`, "due date", `claimable ${TOKEN}`], [...pos, ...iss]), "text/csv");
  };
  const dated = [...new Map([...holdings, ...activeReceipts].filter((r) => r.dueDate && !r.settle.settled).map((r) => [r.id, r])).values()];
  const exportIcs = () => download("potkit-due-dates.ics", toIcs(dated.map((r) => ({ uid: `potkit-${c.addrs?.vault}-${r.id}@potkit`, due: r.dueDate, title: `PotKit #${r.id} due: ${r.note || KINDS[r.kind]}`, detail: `Face value ${fmt(r.settle.faceValue, dec)} ${TOKEN}. Check status on PotKit before acting; payment is not guaranteed.` }))), "text/calendar");
  const head = (
    <header className="pf2-head">
      <div><h1>Portfolio</h1><p className="muted">Balances, payouts and positions for this wallet, read from the chain.</p></div>
      {c.account && !c.loading && (holdings.length > 0 || receipts.length > 0) && <div className="pf2-tools"><button className="btn sm" onClick={exportCsv}><Ico n="copy" /> Export CSV</button><button className="btn sm" disabled={!dated.length} onClick={exportIcs}><Ico n="terms" /> Add due dates to calendar</button>{!dated.length && <small className="why">No open receipt with a due date.</small>}</div>}
    </header>
  );

  if (!c.account) return <div className="portfolio">{head}<Empty icon="◉" title="Connect a wallet to view your portfolio" body="Your receipts, share positions, listings and claimable payouts are tied to the connected wallet."><button className="btn primary" onClick={c.connect}>Connect wallet</button></Empty></div>;
  if (c.loading) return <div className="portfolio">{head}<section className="card" aria-busy="true"><SkelRows n={4} cols={5} /></section></div>;
  const partial = !c.eventsOk && !c.eventsLoading && <p className="banner" role="status">The event history could not be read in full, so an older invoice of yours may be missing here. Your shares and payouts on-chain are not affected; reload to try again.</p>;
  const lastClaim = c.events.find((e) => e.kind === "claim" && e.actors.some((x) => x.toLowerCase() === c.account.toLowerCase())); // newest first
  if (!holdings.length && !receipts.length && !myListings.length && !claimable.length)
    return <div className="portfolio">{head}{partial}<Empty icon="▤" title="No open positions" body={c.evmOnly ? "You hold no shares or claimable payouts. Buy discounted shares on Trade; past activity is in History." : "You hold no shares, invoices or claimable payouts. Issue an invoice or buy discounted shares on Trade; past activity is in History."}><div className="pf-empty-acts"><div className="row"><button className="btn sm primary" onClick={() => c.setTab("trade")}>Browse Trade</button><button className="btn sm" onClick={() => c.setTab("history")}>See History</button>{!c.evmOnly && <button className="btn sm" onClick={() => c.setTab("issue")}>Issue an invoice</button>}</div>{lastClaim && <p className="pf-lastclaim">Last claim <b className="num">{fmt(lastClaim.value ?? 0n, dec)} {TOKEN}</b> paid to your wallet{lastClaim.time ? ` on ${day(lastClaim.time)}` : ""}</p>}</div></Empty></div>;

  const holdingStep = (r: Row) => {
    const cl = c.claims.get(r.id) ?? 0n;
    if (r.settle.settled && cl > 0n) return { text: "Paid. Claim your part", act: claimBtn(r, false) };
    if (r.settle.settled) return { text: "Paid and claimed", act: null };
    const sell = <><button className="btn sm" disabled={off} onClick={() => c.setTab("trade", { sell: String(r.id) })}>Sell shares</button><Why text={c.evmOnly} /></>;
    if (r.status === "Overdue") return { text: "Past due, unpaid. Wait for settlement or sell.", act: sell };
    return { text: "Waiting for the debtor to pay", act: sell };
  };
  const receiptStep = (r: Row) => {
    if (r.redeemed) return { text: "Lifecycle complete", act: <button className="btn sm" onClick={() => c.setTab("verify", { id: String(r.id) })}>Verify</button> };
    if (r.settle.settled && r.supply === 0n && isDepositor(r)) return { text: "Paid and every share claimed. Redeem to get your storage deposit back", act: <>{redeemBtn(r)}<Why text={c.evmOnly} /></> };
    if (r.settle.settled) return { text: `Paid. ${fmtShares(r.supply)} ${shareUnit(r.supply)} still unclaimed; redeem waits until every holder has claimed`, act: <button className="btn sm" onClick={() => c.setTab("verify", { id: String(r.id) })}>Verify</button> };
    if ((c.held.get(r.id) ?? 0n) === issuedSupply(r)) return { text: `Live. List shares to raise ${TOKEN}, or redeem to remove the invoice`, act: <div className="row"><button className="btn sm" disabled={off} onClick={() => c.setTab("trade", { sell: String(r.id) })}>List shares</button>{redeemBtn(r)}<Why text={c.evmOnly} /></div> };
    return { text: listedOf(r.id) > 0n ? "Shares on the market" : "Live. Some shares are with buyers", act: <><button className="btn sm" disabled={off} onClick={() => c.setTab("trade", { sell: String(r.id) })}>{listedOf(r.id) > 0n ? "Manage listing" : "List shares"}</button><Why text={c.evmOnly} /></> };
  };

  return (
    <div className="portfolio pf2">
      {head}
      {partial}
      <section className="pf2-balances" aria-label="Balances">
        <div><span>Wallet balance</span><strong title={c.usdBal || undefined}>{c.native === null ? (c.nativeLoading ? "…" : "—") : `${(Number(c.native) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${TOKEN}`}</strong><small>{c.pot ? `Spendable after the 0.1 ${TOKEN} minimum · balance ${fmt(c.pot.total / 10n ** 8n, 6)}` : `Native ${TOKEN} for buying and gas`}</small></div>
        <div className={claimTotal > 0n ? "is-claim" : ""}><span><Term k="claim">Claimable now</Term></span><strong>{fmt(claimTotal, dec)} {TOKEN}</strong><small>{claimable.length ? `${claimable.length} paid invoice${claimable.length === 1 ? "" : "s"}` : "No payouts waiting"}</small></div>
        <div><span><Term k="share">Shares held</Term></span><strong><span className="num">{holdings.length}</span> position{holdings.length === 1 ? "" : "s"}</strong><small>{fmt(totalValue, dec)} {TOKEN} at face value · estimate, incl. listed</small></div>
        <div><span><Term k="receipt">Invoices issued</Term></span><strong><span className="num">{activeReceipts.length}</span> active</strong><small>{historyReceipts.length} completed</small></div>
      </section>

      {claimable.length > 0 && (
        <section className="pf2-sec pf2-claim" aria-labelledby="pf-claim">
          <div className="pf2-sec-head"><div><h2 id="pf-claim">Ready to claim</h2><p className="muted">These invoices are paid. Claiming sends your pro-rata payout in {TOKEN} and uses up those shares.</p></div>{claimable.length > 1 && <div><button className="btn sm primary" disabled={dis} onClick={claimAll}>{c.busy === "claim-all" ? "Claiming…" : `Claim all · ${fmt(claimTotal, dec)} ${TOKEN}`}</button><small className="why">{claimable.length} separate wallet transactions, one per invoice.</small></div>}</div>
          <div className="tscroll"><table className="rtable"><thead><tr><th scope="col">Invoice</th><th scope="col" className="num">Your shares</th><th scope="col" className="num">Your payout</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead><tbody>
            {claimable.map((r) => <tr key={r.id}><td data-label="Invoice"><div className="rcell"><ReceiptThumb id={r.id} status={r.status} /><div><b>#{r.id} · {r.note || KINDS[r.kind]}</b><small className="muted">Settled · {fmt(r.settle.amount, r.settle.decimals)} {TOKEN} paid</small></div></div></td><td data-label="Your shares" className="num" title={units(c.held.get(r.id) ?? 0n)}>{approxShares(c.held.get(r.id) ?? 0n)}</td><td data-label="Your payout" className="num"><b className="pos">{fmt(c.claims.get(r.id) ?? 0n, r.settle.decimals)} {TOKEN}</b></td><td className="acts">{claimBtn(r)}<Why text={why} /></td></tr>)}
          </tbody></table></div>
        </section>
      )}

      <section className="pf2-sec" aria-labelledby="pf-shares">
        <div className="pf2-sec-head"><div><h2 id="pf-shares">Shares you hold</h2><p className="muted">Face value is the most each share can pay out if the invoice is paid in full. It is not a market price.</p></div><button className="btn sm" onClick={() => void c.refresh()}>Refresh</button></div>
        {!holdings.length ? <p className="pf2-none">You hold no shares. <button className="btn sm" onClick={() => c.setTab("trade")}>Browse Trade</button></p> : <div className="tscroll"><table className="rtable">
          <thead><tr><th scope="col">Invoice</th><th scope="col">Status</th><th scope="col" className="num">Your shares</th><th scope="col" className="num">Face-value estimate</th><th scope="col" className="num">Bought for</th><th scope="col">Next step</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
          <tbody>
            {holdings.map((r) => {
              const bal = c.held.get(r.id) ?? 0n; const b = buys.get(r.id); const v = valueAt(r.id, bal); const step = holdingStep(r);
              return (
                <tr key={r.id}>
                  <td data-label="Invoice"><div className="rcell"><ReceiptThumb id={r.id} status={r.status} /><div><b>#{r.id} · {r.note || KINDS[r.kind]}</b><small className="muted">{KINDS[r.kind]} · issuer {issuerName(r, c.account)}{r.dueDate ? ` · due ${day(r.dueDate)}` : ""}</small></div></div></td>
                  <td data-label="Status"><div className="tags"><SettleBadge r={r} terms={false} /></div></td>
                  <td data-label="Your shares" className="num" title={units(bal)}><b>{approxShares(bal)}</b><small className="muted"> {pctOf(bal, issuedSupply(r))}% of {fmtShares(issuedSupply(r))}</small>{listedOf(r.id) > 0n && <small className="muted">+{fmtShares(listedOf(r.id))} listed</small>}</td>
                  <td data-label="Face-value estimate" className="num">{v ? `${fmt(v, dec)} ${TOKEN}` : "—"}</td>
                  <td data-label="Bought for" className="num">{b ? `${fmt(b.cost, dec)} ${TOKEN}` : <span className="muted" title={isDepositor(r) ? undefined : "No purchase record found"}>{isDepositor(r) ? "Issued to you" : "—"}</span>}</td>
                  <td data-label="Next step"><span className="pf2-step">{step.text}</span></td>
                  <td className="acts"><div className="row">{step.act}</div>{dis && r.settle.settled && (c.claims.get(r.id) ?? 0n) > 0n && <Why text={why} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table></div>}
      </section>

      {myListings.length > 0 && (
        <section className="pf2-sec" aria-labelledby="pf-listings">
          <div className="pf2-sec-head"><div><h2 id="pf-listings">Your listings</h2><p className="muted">Shares in escrow on the market. Closing a listing returns the unsold shares and the storage deposit of the listing. A sold-out listing stays until you close it. If the invoice is already paid, close the listing first, then claim.</p></div></div>
          <div className="tscroll"><table className="rtable"><thead><tr><th scope="col">Invoice</th><th scope="col" className="num">Unsold</th><th scope="col" className="num">Price / share</th><th scope="col" className="num">Asking total</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead><tbody>
            {myListings.map((l) => { const r = c.rows.find((x) => x.id === l.receiptId); return (
              <tr key={l.lid}><td data-label="Invoice"><div className="rcell"><ReceiptThumb id={l.receiptId} status={r?.status ?? "Pending"} /><div><b>#{l.receiptId} · {r?.note}</b><small className="muted">{l.remaining === 0n ? "Sold out" : r?.settle.settled ? "Paid: take the shares back, then claim" : "Open"}</small></div></div></td><td data-label="Unsold" className="num">{fmtShares(l.remaining)}</td><td data-label="Price / share" className="num">{fmt(l.price, 18)} {TOKEN}</td><td data-label="Asking total" className="num">{fmt(l.price * l.remaining, 18)} {TOKEN}</td>
                <td className="acts"><button className="btn sm" disabled={dis || off} onClick={() => void c.run(`cancel${l.lid}`, async () => { const h = await cancelListing(c.ready(), c.market as Address, l.receiptId); c.note("Listing closed", `#${l.receiptId}`, h); })}>{c.busy === `cancel${l.lid}` ? "Closing…" : l.remaining === 0n ? "Close" : r?.settle.settled ? "Take shares back" : "Cancel listing"}</button><Why text={c.evmOnly || why} /></td></tr>
            ); })}
          </tbody></table></div>
        </section>
      )}

      <section className="pf2-sec" aria-labelledby="pf-receipts">
        <div className="pf2-sec-head"><div><h2 id="pf-receipts">Invoices you issued</h2><p className="muted">Issuer-provided records. PotKit does not verify the invoices behind them.</p></div>
          <div className="seg-tabs" role="group" aria-label="Invoice status">{([["active", "Active", activeReceipts.length], ["history", "Completed", historyReceipts.length]] as const).map(([k, label, n]) => <button key={k} type="button" className={receiptScope === k ? "on" : ""} aria-pressed={receiptScope === k} onClick={() => setReceiptScope(k)}>{label}<span>{n}</span></button>)}</div></div>
        {!visibleReceipts.length ? <p className="pf2-none">{receiptScope === "active" ? "No active invoices." : "No redeemed invoices yet."} {receiptScope === "active" && <button className="btn sm" onClick={() => c.setTab("issue")}>Issue an invoice</button>}</p> : <div className="tscroll"><table className="rtable">
          <thead><tr><th scope="col">Invoice</th><th scope="col">Status</th><th scope="col" className="num">Face value</th><th scope="col">Due</th><th scope="col" className="num">Shares</th><th scope="col">Next step</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
          <tbody>
            {visibleReceipts.map((r) => {
              const supply = issuedSupply(r); const step = receiptStep(r);
              return <tr key={r.id}><td data-label="Invoice"><div className="rcell"><ReceiptThumb id={r.id} status={r.status} /><div><b>#{r.id} · {r.note || KINDS[r.kind]}</b><small className="muted">{KINDS[r.kind]}</small></div></div></td>
                <td data-label="Status"><div className="tags"><SettleBadge r={r} terms={false} /></div></td>
                <td data-label="Face value" className="num">{r.settle.faceValue ? `${fmt(r.settle.faceValue, r.settle.decimals)} ${TOKEN}` : "—"}</td>
                <td data-label="Due">{r.dueDate ? day(r.dueDate) : "—"}</td>
                <td data-label="Shares" className="num">{supply > 0n ? fmtShares(supply) : "—"}</td>
                <td data-label="Next step"><span className="pf2-step">{step.text}</span></td>
                <td className="acts">{step.act}</td></tr>;
            })}
          </tbody>
        </table></div>}
      </section>
    </div>
  );
}
