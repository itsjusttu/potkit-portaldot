import { useMemo, useState } from "react";
import { parseUnits, type Address } from "viem";
import { buyShares, cancelListing, fmt, KINDS, listingCost, listShares, short, units, type Listing, type Row } from "../lib/chain";
import { eventText, fmtShares, shareUnit } from "../lib/shares";
import { FaucetButton } from "../Faucet";
import { FundWithIBridge } from "../IBridge";
import { Addr, Drawer, Empty, Ico, toast } from "../AppUi";
import { daysTo, faceOfShares, faceShare, issuedSupply, type Ctx } from "./ctx";
import { isUserRejected } from "../lib/txerrors";
import { exceedsDecimals } from "../lib/settlecheck";
import { afterFees, buyNeeds, quickQuote } from "../lib/quote";
import { NOT_OFFICIAL } from "../lib/kit";
import { byIssuer, day, IssuerFilter, issuerName, pct, SettleBadge, Term, Why, txBlock, useWatch, WatchBtn } from "./shared";
import { ReceiptThumb } from "./ReceiptThumb";
import { issuerRecord, recordLabel } from "./insights";
import { IS_TESTNET, NETWORK, TOKEN } from "../lib/network";

type Card = { l: Listing; r: Row; price: number; face: number; discount: number; ret: number; apr: number | null; days: number; progress: number | null; state: "Open" | "Due soon" | "Overdue" | "Settled" };
type Pending = { kind: "list"; row: Row; amount: string; price: string; face: number } | { kind: "buy"; amount: string };
const whole = (v: string) => /^\d+$/.test(v) && BigInt(v) > 0n;
const num = (v: number, d = 6) => v.toLocaleString("en-US", { maximumFractionDigits: d });
const displayToken = (v: bigint, d = 18, places = 4) => num(Number(fmt(v, d)), places);
export const SkelCards = ({ n = 6 }: { n?: number }) => <div className="lcards" aria-busy="true" aria-label="Loading listings">{Array.from({ length: n }, (_, i) => <div key={i} className="lcard skel-card"><span className="skel w40" /><span className="skel w80 h2" /><span className="skel w60 h3" /><span className="skel w100" /><span className="skel w70" /></div>)}</div>;
/** wei → tPOT (prices and face values are native tPOT, 18 decimals) */
const n6 = (v: bigint, d = 18) => Number(v) / 10 ** d;
const SORTS = { yield: "Highest APR", discount: "Best discount", due: "Due soonest", price: "Lowest price", newest: "Newest" } as const;

function Sparkline({ values }: { values: number[] }) {
  if (!values.length) return <span className="trade-spark-empty">No trade data</span>;
  const min = Math.min(...values), max = Math.max(...values), range = max - min || 1;
  const points = values.map((v, i) => `${(values.length === 1 ? 50 : 2 + i * 96 / (values.length - 1)).toFixed(1)},${27 - ((v - min) / range) * 22}`).join(" ");
  return <svg className="trade-sparkline" viewBox="0 0 100 30" preserveAspectRatio="none" aria-label="Historical trade price chart" role="img"><polyline points={points} /></svg>;
}

/** What leaves the wallet besides the price: the storage deposit of a new share balance and the network fee. */
function CostRows({ cost, needs }: { cost: bigint; needs: ReturnType<typeof buyNeeds> }) {
  return <>
    <div><dt>Price of the shares</dt><dd className="num">{fmt(cost, 18)} {TOKEN}</dd></div>
    <div><dt>Storage deposit, returned when you claim or sell all your shares</dt><dd className="num" style={needs.deposit ? { whiteSpace: "nowrap", flexShrink: 0 } : undefined}>{needs.deposit ? `≈ ${displayToken(needs.deposit, 18, 2)} ${TOKEN}` : "none, you hold shares of it already"}</dd></div>
    <div><dt>Network fee</dt><dd className="num">≈ {displayToken(needs.fee, 18, 2)} {TOKEN}</dd></div>
  </>;
}

/** Why a settled or overdue listing cannot be bought, and what the visitor can do instead. */
function ClosedWhy({ state, onPortfolio }: { state: string; onPortfolio: () => void }) {
  const settled = state === "Settled";
  return (
    <div className="closed-why" role="note">
      <b>{settled ? "Settled: this listing can no longer be bought." : "Overdue: this app hides the Buy button."}</b>
      <p>{settled ? "The invoice has been paid, so shares are now claims on that payment. Holders claim their part from Portfolio." : "The due date has passed without payment, so the app does not offer new purchases. This is an app rule: the PotKit contract itself accepts a purchase until the invoice is settled. The seller can still cancel to get the shares back, and anyone can still settle the invoice."}</p>
      {settled && <button className="btn sm" onClick={onPortfolio}>Open Portfolio <Ico n="arrow" /></button>}
    </div>
  );
}

export function Trade({ c }: { c: Ctx }) {
  const [status, setStatus] = useState("all");
  const [quick, setQuick] = useState<"all" | "discount" | "due" | "record" | "watch">("all");
  const watch = useWatch();
  const recordOf = (x: Card) => issuerRecord(x.r.depositor, c.rows, c.events);
  const [issuer, setIssuer] = useState(c.param("issuer") || "");
  const [sort, setSort] = useState<keyof typeof SORTS>("yield");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [amt, setAmt] = useState("");
  const [sellId, setSellId] = useState(c.param("sell") || "");
  const [sellAmt, setSellAmt] = useState(c.param("amt") || "40"); // amt/price come from the Dashboard planner and still go through the normal checks
  const [sellPrice, setSellPrice] = useState(c.param("price") || "0.009");
  const [quickBudget, setQuickBudget] = useState("0.50");
  const [marketView, setMarketView] = useState<"market" | "mine">("market");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const dis = Boolean(c.busy) || c.gated;
  const [pending, setPending] = useState<Pending | null>(null);
  const [panel, setPanel] = useState<"quick" | "sell">(c.param("sell") ? "sell" : "quick");
  const openPanel = (next: "quick" | "sell", id: string) => (e: { preventDefault: () => void }) => { e.preventDefault(); setPanel(next); window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: "start" }), 0); };
  /** issue time = the block time of the event that created the invoice; falls back to a 30-day term before the due date */
  const marketEvents = c.events;
  const issuedAt = (id: number) => marketEvents.find((e) => e.id === id && e.kind === "lock" && e.time)?.time ?? 0;

  const cards = useMemo<Card[]>(() => c.listings.filter((l) => l.remaining > 0n).flatMap((l) => {
    const r = c.rows.find((x) => x.id === l.receiptId); if (!r) return [];
    const price = n6(l.price), face = n6(faceShare(r), r.settle.decimals || 18), days = daysTo(r.dueDate);
    const ret = face > 0 && price > 0 ? face / price - 1 : 0;
    let progress: number | null = null;
    if (r.dueDate) {
      const now = Date.now() / 1000;
      let start = issuedAt(r.id);
      if (!start || start >= r.dueDate) start = Math.min(now, r.dueDate) - 30 * 86400;
      progress = Math.max(0, Math.min(1, (now - start) / (r.dueDate - start)));
    }
    const state: Card["state"] = r.settle.settled ? "Settled" : days <= 0 && r.dueDate ? "Overdue" : days <= 3 && r.dueDate ? "Due soon" : "Open";
    const discount = face > 0 ? 1 - price / face : 0;
    return [{ l, r, price, face, discount, ret, apr: face > 0 && days > 0 ? discount * 365 / days : null, days, progress, state }];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [c.listings, c.rows, c.events]);
  const inScope = cards.filter((x) => byIssuer(x.r, issuer));
  const shown = inScope
    .filter((x) => status === "all" || (status === "Pending" ? x.state === "Open" : x.state === status))
    .filter((x) => quick === "all" || (quick === "discount" ? x.discount >= .05 : quick === "due" ? x.days > 0 && x.days <= 30 : quick === "watch" ? watch.has(x.r.id) : (() => { const rec = recordOf(x); return rec.rated > 0 && rec.late === 0; })()))
    .filter((x) => !q || `${x.r.id} ${x.r.note} ${KINDS[x.r.kind]} ${x.r.depositor}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => sort === "discount" ? b.discount - a.discount : sort === "yield" ? (b.apr ?? -1) - (a.apr ?? -1) : sort === "due" ? (a.r.dueDate || 9e12) - (b.r.dueDate || 9e12) : sort === "price" ? a.price - b.price : Number(b.l.block) - Number(a.l.block));
  const bestVisibleYield = [...shown].filter((x) => x.apr !== null && x.state !== "Settled" && x.state !== "Overdue").sort((a, b) => (b.apr ?? -1) - (a.apr ?? -1))[0];
  const sel = cards.find((x) => x.l.lid === open);
  const buyAmount = amt.replace(/,/g, "").trim();
  let buyRaw = 0n;
  let buyPrecisionError = false;
  if (/^\d+$/.test(buyAmount)) buyRaw = BigInt(buyAmount);
  else if (buyAmount) buyPrecisionError = true;
  const buyValid = Boolean(sel) && buyRaw > 0n && buyRaw <= (sel?.l.remaining ?? 0n);
  let buyCost = 0n;
  if (sel && buyValid) buyCost = listingCost(sel.l.price, buyRaw);
  const buyError = !amt ? "" : buyPrecisionError ? "Shares are whole numbers." : buyRaw <= 0n ? "Enter 1 share or more." : buyRaw > (sel?.l.remaining ?? 0n) ? `Only ${fmtShares(sel?.l.remaining ?? 0n)} ${shareUnit(sel?.l.remaining ?? 0n)} are available.` : "";
  // the first shares of an invoice open a storage slot for this wallet; without a wallet, assume so
  const opensSlot = (id: number) => (c.held.get(id) ?? 0n) === 0n;
  const buyTotal = buyNeeds(buyCost, sel && opensSlot(sel.r.id) ? 1 : 0, 1, NETWORK.costs);
  const buyShort = Boolean(c.account) && c.native !== null && buyValid && c.usdRaw < buyTotal.total;
  const buyPayout = sel ? faceOfShares(sel.r, buyRaw) : 0n;
  const walletReason = !c.account ? "Connect your wallet to continue." : c.gated ? "Switch to Portaldot V3 before submitting." : c.busy ? "Wait for the current transaction to finish." : "";
  const sellable = c.rows.filter((r) => !r.redeemed && !r.settle.settled && (c.held.get(r.id) ?? 0n) > 0n);
  const sellRow = c.rows.find((r) => r.id === Number(sellId));
  const sellHeld = sellRow ? c.held.get(sellRow.id) ?? 0n : 0n;
  const sellFace = sellRow ? n6(faceShare(sellRow), sellRow.settle.decimals || 18) : 0;
  const sellAmtOk = whole(sellAmt.trim());
  const sellPriceOk = /^\d+(\.\d+)?$/.test(sellPrice.trim()) && !exceedsDecimals(sellPrice, 18) && parseUnits(sellPrice.trim(), 18) > 0n;
  const sellAmountError = !sellAmt ? "" : !sellAmtOk ? "Enter a whole number of shares, 1 or more." : !sellRow ? "" : BigInt(sellAmt.trim()) > sellHeld ? `You hold only ${fmtShares(sellHeld)} ${shareUnit(sellHeld)}.` : "";
  const sellValid = Boolean(sellRow) && sellAmtOk && !sellAmountError && sellPriceOk;
  const sellPriceError = !sellPriceOk ? `Enter a positive price in ${TOKEN}, with at most 18 decimal places.` : "";
  const sellApr = sellFace > 0 && sellRow?.dueDate && daysTo(sellRow.dueDate) > 0 ? (1 - Number(sellPrice) / sellFace) * 365 / daysTo(sellRow.dueDate) : null;
  const sellDays = sellRow?.dueDate ? Math.max(0, daysTo(sellRow.dueDate)) : 0;
  const targetPrice = (apr: number) => Math.max(0.00000001, sellFace * (1 - Math.min(.99, (apr / 100) * sellDays / 365)));
  // buyable: open, not settled, not overdue. A listing without a due date has no APR but still counts as open;
  // only the APR figures (best APR, quick-buy quote) need one.
  const buyable = inScope.filter((x) => x.state !== "Settled" && x.state !== "Overdue");
  const eligible = buyable.filter((x) => x.apr !== null);
  const bestYield = [...eligible].sort((a, b) => (b.apr ?? -1) - (a.apr ?? -1))[0];
  const openAvgDiscount = buyable.length ? buyable.reduce((s, x) => s + x.discount, 0) / buyable.length : null;
  const buys24h = marketEvents.filter((e) => e.kind === "buy" && e.time >= Date.now() / 1000 - 86400);
  const volume24hRaw = buys24h.reduce((s, e) => s + (e.value ?? 0n), 0n);
  let budgetRaw = 0n;
  let budgetPrecisionError = false;
  if (/^\d+(\.\d+)?$/.test(quickBudget.trim())) { if (exceedsDecimals(quickBudget, 18)) budgetPrecisionError = true; else budgetRaw = parseUnits(quickBudget.trim(), 18); }
  const budgetError = budgetPrecisionError ? "Use up to 18 decimal places." : budgetRaw <= 0n ? `Enter a positive ${TOKEN} amount.` : "";
  // cheapest against face value first; nothing that would pay out no more than it costs (src/lib/quote.ts)
  const quote = quickQuote(eligible.filter((x) => x.l.seller !== c.account).map((x) => ({ card: x, price: x.l.price, remaining: x.l.remaining, block: x.l.block, face: x.r.settle.faceValue, supply: issuedSupply(x.r) })), budgetRaw)
    .map(({ item, ...f }) => ({ ...f, item: item.card }));
  const quoteShares = quote.reduce((s, x) => s + x.amount, 0n);
  const quoteCost = quote.reduce((s, x) => s + x.cost, 0n);
  const quotePayout = quote.reduce((s, x) => s + x.payout, 0n);
  const quoteNeeds = buyNeeds(quoteCost, new Set(quote.map((x) => x.item.r.id).filter(opensSlot)).size, quote.length, NETWORK.costs);
  const quoteNet = afterFees(quoteCost, quotePayout, quote.length, new Set(quote.map((x) => x.item.r.id)).size, NETWORK.costs);
  const quoteShort = Boolean(c.account) && c.native !== null && quote.length > 0 && c.usdRaw < quoteNeeds.total;
  const noQuote = "No open listing below face value fits this spend amount.";
  const shortText = `Your ${TOKEN} balance does not cover the price, the storage deposit and the network fee.`;
  const quoteApr = quoteCost ? quote.reduce((s, x) => s + Number(x.cost) * (x.item.apr ?? 0), 0) / Number(quoteCost) : null;
  const myListings = cards.filter((x) => c.account && x.l.seller.toLowerCase() === c.account.toLowerCase());
  const boardItems = marketView === "market" ? shown : myListings;
  // events are newest first; a seller can list again under the same key, so the newest listing event must win
  const initialByListing = new Map(marketEvents.filter((e) => e.kind === "list" && e.lid !== undefined).reverse().map((e) => [e.lid!, e.amount ?? 0n]));
  const tradesByReceipt = new Map<number, number[]>();
  for (const e of [...marketEvents].filter((x) => x.kind === "buy" && x.amount && x.value).reverse()) {
    const values = tradesByReceipt.get(e.id) ?? [];
    values.push(Number(e.value) / Number(e.amount) / 1e18); tradesByReceipt.set(e.id, values);
  }
  const recentTrades = marketEvents.filter((e) => e.kind === "buy").slice(0, 3);
  const selectListing = (item?: Card) => { if (item) { setOpen(item.l.lid); setDetailsOpen(true); setAmt(""); setPending(null); } };
  const openBuy = (item?: Card) => { if (item) { setOpen(item.l.lid); setDetailsOpen(false); setAmt(""); setPending(null); } };

  return (
    <div className="trade">
      <section className="trade-intro"><div><p className="kicker">Markets · Portaldot V3</p><h1>Trade</h1><p>Compare listings by price, discount and due date. Payouts are not guaranteed.</p></div><div className="trade-intro-stats"><span><b>{buyable.length}</b> open listings</span><span><b>{num(buyable.reduce((s, x) => s + x.price * Number(x.l.remaining), 0))}</b> {TOKEN} listed</span></div></section>
      <section className="trade-kpis" aria-label="Market overview">
        <article><small>Best APR</small><strong className="yield-text">{bestYield ? pct(bestYield.apr!) : "—"}</strong><span>{bestYield ? `#${bestYield.r.id} · due in ${Math.ceil(bestYield.days)}d` : "No eligible listings"}</span></article>
        <article><small>Average discount</small><strong>{openAvgDiscount === null ? "—" : pct(openAvgDiscount)}</strong><span>Across buyable listings</span></article>
        <article><small>Open listings</small><strong>{buyable.length}</strong><span>{num(buyable.reduce((s, x) => s + Number(x.l.remaining), 0), 0)} shares available</span></article>
        <article><small>24h volume</small><strong>{c.eventsLoading ? "…" : c.eventsOk ? `${fmt(volume24hRaw, 18)} ${TOKEN}` : "—"}</strong><span>{c.eventsLoading ? "Reading chain activity" : c.eventsOk ? `${buys24h.length} buy${buys24h.length === 1 ? "" : "s"}` : "History unavailable"}</span></article>
      </section>
      {cards.length > 0 && <div className="trade-bar" role="search">
        <div className="tb-search"><Ico n="search" /><input aria-label="Search listings" placeholder="Search invoice, id, kind or issuer" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <IssuerFilter rows={cards.map((x) => x.r)} value={issuer} onChange={setIssuer} account={c.account} />
        <label className="tb-sort"><span>Sort</span><select value={sort} onChange={(e) => setSort(e.target.value as keyof typeof SORTS)}>{Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button type="button" className="btn sm" aria-expanded={filtersOpen} aria-controls="trade-filters" onClick={() => setFiltersOpen((value) => !value)}>Filters</button>
        {filtersOpen && <div id="trade-filters" className="trade-filters">
          <div className="chips" role="group" aria-label="Quick filters">
            {([["all", "All"], ["discount", "Discount > 5%"], ["due", "Due < 30d"], ["record", "Issuer paid on time"], ["watch", `Watching · ${watch.ids.size}`]] as const).map(([key, label]) => <button key={key} className={`chip ${quick === key ? "on" : ""}`} aria-pressed={quick === key} onClick={() => setQuick(key)}>{label}</button>)}
          </div>
          <div className="chips trade-status-chips" role="group" aria-label="Filter by status">
            {["all", "Pending", "Due soon", "Overdue", "Settled"].map((s) => <button key={s} className={`chip ${status === s ? "on" : ""}`} aria-pressed={status === s} onClick={() => setStatus(s)}>{s === "all" ? "Any status" : s}</button>)}
          </div>
        </div>}
      </div>}

      <div className="trade-grid">
        <section aria-label="Listings">
          {!c.market ? <div className="trade-unconfigured empty"><span className="e-ico" aria-hidden>⇄</span><h2 className="h-sub">Market not configured</h2><p className="muted">Deploy PotKit from Issue to activate listings and share trading.</p><div className="row" style={{ justifyContent: "center" }}><button className="btn sm primary" onClick={() => c.setTab("issue")}>Open Issue <Ico n="arrow" /></button></div></div> : c.loading ? <SkelCards />
            : !cards.length ? <>
              <Empty icon="⇄" title="No open listings" body="Nobody is selling shares right now. List yours from the panel to get cash today." />
              {!cards.length && recentTrades.length > 0 && <section className="card trade-recent" aria-label="Recent trades">
                <header><div><p className="kicker">On-chain activity</p><h2 className="h-sub">Recent trades</h2></div><span className="trade-recent-live"><i />From chain events</span></header>
                <ol>{recentTrades.map((e) => <li key={`${e.hash}-${e.logIndex}-${e.kind}`}><span className="trade-recent-icon"><Ico n="cart" size={16} /></span><b>{eventText(e)}</b><small>Block {e.block.toString()}</small></li>)}</ol>
              </section>}
            </>
            : (
              <>
              <div className="trade-market-card card" id="market-board">
                <div className="trade-market-heading"><div><p className="kicker">Live board</p><h2 className="h-sub">{marketView === "market" ? "Listings" : "My listings"} <span>{boardItems.length}</span></h2></div><div className="trade-board-views" role="group" aria-label="Listing view">{([ ["market", "All listings"], ["mine", `My listings · ${myListings.length}`] ] as const).map(([key, label]) => <button key={key} type="button" className={marketView === key ? "on" : ""} onClick={() => setMarketView(key)}>{label}</button>)}</div></div>
                {marketView === "market" ? <div className="trade-market-list" role="table" aria-label="Open invoice share markets">
                  <div className="trade-row trade-row-head" role="row"><span role="columnheader">Invoice</span><span role="columnheader">Price / share</span><span role="columnheader"><Term k="discount">Discount</Term></span><span role="columnheader"><Term k="apr">Est. APR</Term></span><span role="columnheader">Due in</span><span role="columnheader">Shares available</span><span role="columnheader">Action</span></div>
                  {shown.map((x) => {
                    const tradable = x.state !== "Settled" && x.state !== "Overdue";
                    const due = x.state === "Settled" ? "Settled" : x.state === "Overdue" ? "Overdue" : x.r.dueDate ? `${Math.ceil(x.days)}d` : "No due";
                    return <div className={`trade-row ${open === x.l.lid ? "trade-row-selected" : ""} ${!tradable ? "trade-row-closed" : ""}`} role="row" key={x.l.lid}>
                      <button type="button" className="trade-row-invoice" onClick={() => selectListing(x)} aria-label={`View ${x.r.note}, invoice ${x.r.id}`} aria-pressed={open === x.l.lid}><ReceiptThumb id={x.r.id} status={x.r.status} /><span><b>{x.r.note}</b><small className="trade-issuer">Issuer {issuerName(x.r, c.account)} · {recordLabel(recordOf(x))}</small><small>#{x.r.id} · {KINDS[x.r.kind]}{x.l.seller.toLowerCase() === c.account.toLowerCase() ? " · Your listing" : ""}{x === bestVisibleYield && <i className="trade-best-badge">Best yield</i>}<i className={`trade-status-tag ${x.state.toLowerCase().replace(" ", "-")}`}>{x.state}</i></small></span></button>
                      <span className="trade-row-price">{num(x.price)} <small>{TOKEN}</small></span>
                      <span className="trade-row-discount">{x.face ? pct(x.discount) : "—"}</span>
                      <span className="trade-row-apr">{x.apr !== null ? pct(x.apr) : "—"}</span>
                      <span className="trade-row-due">{due}</span>
                      <span className="trade-row-units" title={units(x.l.remaining)}>{fmtShares(x.l.remaining)}</span>
                      <span className="trade-act"><span className="trade-act-row"><WatchBtn on={watch.has(x.r.id)} id={x.r.id} onToggle={() => watch.toggle(x.r.id)} /><button type="button" className="btn sm trade-buy" disabled={!tradable || x.l.seller === c.account} aria-describedby={!tradable || x.l.seller === c.account ? `why-${x.l.lid}` : undefined} onClick={() => openBuy(x)}>{x.l.seller === c.account ? "Yours" : tradable ? "Buy" : "Closed"}</button></span>{(!tradable || x.l.seller === c.account) && <small className="why" id={`why-${x.l.lid}`}>{x.l.seller === c.account ? "Your own listing" : x.state === "Settled" ? "Already paid" : "Past due, unpaid"}</small>}</span>
                    </div>;
                  })}
                </div> : <div className="trade-my-listings">
                  {!c.account ? <p className="muted">Connect your wallet to see your listings.</p> : !myListings.length ? <p className="muted">You do not have any open listings.</p> : myListings.map((x) => {
                    const original = initialByListing.get(x.l.lid);
                    const filled = original !== undefined && original > x.l.remaining ? original - x.l.remaining : 0n;
                    const ratio = original ? Number((filled * 10_000n) / original) / 100 : null;
                    return <div className="trade-my-row" key={x.l.lid}><div><b>#{x.r.id}</b><small>{x.r.note}</small></div><span>{num(x.price)} {TOKEN}</span><strong className="trade-row-apr">{x.apr === null ? "—" : pct(x.apr)}</strong><div className="trade-fill"><i style={{ width: `${ratio ?? 0}%` }} /></div><small>{ratio === null ? `${fmtShares(x.l.remaining)} ${shareUnit(x.l.remaining)} remaining · fill data unavailable` : `${ratio.toFixed(0)}% · ${units(filled)}/${units(original!)} filled`}</small><button className="btn sm" disabled={dis} title={walletReason || "Cancel and return the unsold shares"} onClick={() => void c.run(`cancel${x.l.lid}`, async () => { const h = await cancelListing(c.ready(), c.market as Address, x.l.receiptId); c.note("Listing closed", `#${x.r.id}`, h); })}>{x.r.settle.settled ? "Take shares back" : "Cancel"}</button></div>;
                  })}
                </div>}
              </div>
              <section className="card trade-charts"><header><div><p className="kicker">Market activity</p><h2 className="h-sub">Last trades</h2></div><small>On-chain price · {TOKEN} / share</small></header><div className="trade-chart-grid">{[...new Map(marketEvents.filter((e) => e.kind === "buy").map((e) => [e.id, e])).values()].slice(0, 5).map((e) => { const values = tradesByReceipt.get(e.id) ?? []; const last = values.at(-1); return <article key={e.id}><div><b>#{e.id}</b><small>{last === undefined ? "—" : `${num(last)} ${TOKEN}`}</small></div>{values.length > 1 ? <Sparkline values={values} /> : <small className="muted">1 trade so far, no price history yet</small>}</article>; })}{!marketEvents.some((e) => e.kind === "buy") && <p className="muted">No on-chain buy trades to chart yet.</p>}</div></section>
              </>
            )}
        </section>

        <aside className="trade-side-column">
        {sel && detailsOpen && <section className="card trade-selection-panel" aria-label="Selected listing details">
          <header><div><p className="kicker">Selected listing</p><h2 className="h-sub">#{sel.r.id} · {sel.r.note}</h2></div><button type="button" className="btn sm" onClick={() => { setDetailsOpen(false); setOpen(null); }}>Close</button></header>
          <div className="tags"><SettleBadge r={sel.r} /></div>
          <dl className="facts compact"><div><dt>Price / share</dt><dd className="num">{num(sel.price)} {TOKEN}</dd></div><div><dt>Face / share</dt><dd className="num">{sel.face ? `${num(sel.face)} ${TOKEN}` : "no terms"}</dd></div><div><dt>Discount</dt><dd className="num">{sel.face ? pct(sel.discount) : "—"}</dd></div><div><dt><Term k="apr">Est. APR</Term></dt><dd className="num">{sel.apr !== null ? <>{pct(sel.apr)} <small className="muted">estimate</small></> : "—"}</dd></div><div><dt><Term k="issuer">Issuer</Term></dt><dd>{sel.r.depositor.toLowerCase() === c.account.toLowerCase() ? "You" : <Addr a={sel.r.depositor} />}</dd></div><div><dt>Issuer record</dt><dd>{recordLabel(recordOf(sel))}</dd></div><div><dt>Due</dt><dd>{sel.r.dueDate ? day(sel.r.dueDate) : "—"}</dd></div><div><dt>Available</dt><dd className="num">{fmtShares(sel.l.remaining)}</dd></div></dl>
                    {sel.l.seller === c.account ? <button className="btn block" onClick={() => openBuy(sel)}>Manage listing</button> : sel.state === "Settled" || sel.state === "Overdue" ? <ClosedWhy state={sel.state} onPortfolio={() => c.setTab("portfolio")} /> : <button className="btn block" onClick={() => openBuy(sel)}>Buy shares</button>}
        </section>}
        {c.market && <div className="trade-panel-tabs" role="tablist" aria-label="Trade actions">{([["quick", "Quick buy"], ["sell", "Sell"]] as const).map(([k, label]) => <button key={k} type="button" role="tab" id={`tab-${k}`} aria-selected={panel === k} aria-controls={k === "quick" ? "quick-buy" : "sell"} className={panel === k ? "on" : ""} onClick={() => setPanel(k)}>{label}</button>)}</div>}
        {c.market && panel === "quick" && <section className="card quick-buy-panel" id="quick-buy" role="tabpanel" aria-labelledby="tab-quick" aria-label="Quick buy">
          <header><div><p className="kicker">Quote across live listings</p><h2 className="h-sub">Quick buy</h2></div><small>Best discount first</small></header>
          <label htmlFor="quick-budget">Spend</label>
          <div className="trade-budget-input"><input id="quick-budget" inputMode="decimal" value={quickBudget} aria-label={`Spend amount in ${TOKEN}`} aria-invalid={Boolean(budgetError)} aria-describedby={budgetError ? "quick-budget-error" : undefined} onChange={(e) => setQuickBudget(e.target.value)} /><span>{TOKEN}</span></div>
          {budgetError && <small id="quick-budget-error" className="field-error" role="alert">{budgetError}</small>}
          <dl className="facts compact trade-quote-facts">{quote.length > 0 && <CostRows cost={quoteCost} needs={quoteNeeds} />}<div className="you-pay"><dt>Leaves your wallet</dt><dd>{quote.length ? `≈ ${displayToken(quoteNeeds.total, 18, 2)} ${TOKEN}` : "—"}</dd></div><div className="you-get"><dt>You receive</dt><dd>{fmtShares(quoteShares)} {shareUnit(quoteShares)}</dd></div><div><dt>Estimated payout at due</dt><dd>{quote.length ? `${displayToken(quotePayout)} ${TOKEN}` : "—"}</dd></div><div><dt>Claim fee, paid later</dt><dd>{quote.length ? `≈ ${displayToken(quoteNet.claimFee)} ${TOKEN}` : "—"}</dd></div><div><dt>Est. profit after fees</dt><dd className={quoteNet.net < 0n ? "fee-loss neg" : "yield-text"}>{quote.length ? `≈ ${displayToken(quoteNet.net)} ${TOKEN}` : "—"}</dd></div><div><dt>Weighted APR before fees</dt><dd className="yield-text">{quoteApr === null ? "—" : pct(quoteApr)}</dd></div></dl>
          {quote.length > 0 && quoteNet.net < 0n && <p className="trade-quote-note fee-loss-note" role="status"><b className="fee-loss neg">Loss after fees.</b> Even if paid in full, this purchase loses about {displayToken(-quoteNet.net)} {TOKEN}: buying and claiming cost about {displayToken(quoteNet.fees)} {TOKEN} in network fees, and the shares earn {displayToken(quotePayout - quoteCost)} {TOKEN}.</p>}
          {quote.length > 0 && <p className="trade-quote-note">{issuer ? "Only the issuer chosen in the filter." : "Includes invoices from any issuer."} Issuers in this quote: {[...new Set(quote.map((q) => issuerName(q.item.r, c.account)))].join(", ")}.</p>}
          {quote.length > 1 && <p className="trade-quote-note">This quote uses {quote.length} listings. Each fill is a separate wallet transaction; if you stop midway, earlier confirmed fills remain.</p>}
          {quoteShort && c.account && (IS_TESTNET ? <FaucetButton account={c.account} compact onFunded={() => void c.refresh()} /> : <FundWithIBridge account={c.account} />)}
          <button className="btn primary block" disabled={Boolean(c.busy) || !c.market || !c.kitOk || (Boolean(c.account) && !quote.length) || quoteShort} title={!c.market ? "Deploy PotKit from Issue before buying shares." : !c.kitOk ? NOT_OFFICIAL : !c.account ? walletReason : c.gated ? walletReason : !quote.length ? noQuote : quoteShort ? shortText : undefined} onClick={() => {
            if (!c.account) { c.connect(); return; }
            if (c.gated) { c.switchNetwork(); return; }
            if (!quote.length || quoteShort || quotePayout <= quoteCost) return;
            void c.run("quick-buy", async () => {
              let filled = 0;
              for (const allocation of quote) {
                try {
                  const h = await buyShares(c.readyToPay(), c.market as Address, allocation.item.l, units(allocation.amount), allocation.item.l.price);
                  filled += 1;
                  c.note("Quick buy filled", `${fmtShares(allocation.amount)} ${shareUnit(allocation.amount)} of #${allocation.item.r.id} for ${fmt(allocation.cost, 18)} ${TOKEN}`, h);
                } catch (error) {
                  if (!filled) throw error;
                  if (isUserRejected(error)) {
                    toast({ kind: "info", title: "Quick buy partially filled", detail: `${filled} of ${quote.length} listings confirmed. You cancelled the next wallet prompt; earlier fills remain on-chain.` });
                    return;
                  }
                  throw new Error(`Quick buy stopped after ${filled} of ${quote.length} confirmed fills. Earlier fills remain on-chain. ${error instanceof Error ? error.message : "The remaining listings were not confirmed."}`);
                }
              }
              toast({ kind: "ok", title: "Quick buy complete", detail: `${fmtShares(quoteShares)} ${shareUnit(quoteShares)} bought for ${fmt(quoteCost, 18)} ${TOKEN} across ${filled} listing${filled === 1 ? "" : "s"}.` });
            });
          }}>{!c.market ? "Market not configured" : !c.account ? "Connect wallet" : c.gated ? "Switch network" : c.busy === "quick-buy" ? "Confirm in wallet…" : !quote.length ? "No affordable listings" : `Buy ${fmtShares(quoteShares)} ${shareUnit(quoteShares)}`}</button>
          <Why text={!c.market ? "Deploy PotKit from Issue before buying shares." : !c.kitOk ? NOT_OFFICIAL : !c.account || c.gated ? "" : !quote.length ? noQuote : quoteShort ? shortText : c.busy ? "Another transaction is waiting for your wallet." : ""} />
          <p className="apr-note" role="note">APR (annualised return) and payout figures are estimates that assume the debtor pays in full and on time. Payment is not guaranteed.</p>
        </section>}
        {c.market && panel === "sell" && <section className="card sell-panel" id="sell" role="tabpanel" aria-labelledby="tab-sell" aria-label="Sell shares">
          <h2><Ico n="tag" /> Sell shares</h2>
          <p className="muted">Get {TOKEN} today. Shares are held in escrow by PotKit until sold or cancelled; buyers pay you directly in the same transaction.</p>
          {!sellable.length ? <div className="trade-sell-empty"><p className="muted">You hold no unsettled shares. Issue an invoice first.</p><button className="btn sm primary" onClick={() => c.account ? c.setTab("issue") : c.connect()}>{c.account ? "Issue invoice" : "Connect wallet"} <Ico n="arrow" /></button></div> : (
            <>
              <label htmlFor="s-id">Invoice</label>
              <select id="s-id" value={sellId} onChange={(e) => setSellId(e.target.value)}>
                <option value="">Choose…</option>
                {sellable.map((r) => <option key={r.id} value={r.id}>#{r.id} · {r.note.slice(0, 30)} · {fmtShares(c.held.get(r.id) ?? 0n)} held</option>)}
              </select>
              <div className="row fields">
                <div><label htmlFor="s-amt">Shares <span className="muted">· {sellRow ? `${fmtShares(sellHeld)} available` : "select an invoice"}</span></label><input id="s-amt" inputMode="numeric" value={sellAmt} aria-invalid={Boolean(sellAmountError)} aria-describedby={sellAmountError ? "s-amt-error" : undefined} onChange={(e) => setSellAmt(e.target.value)} />
                  {sellAmountError && <small id="s-amt-error" className="field-error" role="alert">{sellAmountError}</small>}
                  {sellRow && <div className="trade-amount-presets" aria-label="Choose share amount">{[25, 50, 100].map((p) => <button type="button" key={p} onClick={() => setSellAmt(units((sellHeld * BigInt(p)) / 100n))}>{p === 100 ? "Max" : `${p}%`}</button>)}</div>}
                </div>
                <div><label htmlFor="s-p">Price / share</label><input id="s-p" inputMode="decimal" value={sellPrice} aria-invalid={!sellPriceOk} aria-describedby={!sellPriceOk ? "s-p-error" : undefined} onChange={(e) => setSellPrice(e.target.value)} />{!sellPriceOk && <small id="s-p-error" className="field-error" role="alert">{sellPriceError}</small>}</div>
              </div>
              {sellRow && (
                <dl className="facts compact">
                  <div className="you-pay"><dt>You list</dt><dd className="num">{sellAmt || "0"} shares of #{sellRow.id}</dd></div>
                  <div className="you-get"><dt>You receive if all sell</dt><dd className="num">{((Number(sellAmt) || 0) * (Number(sellPrice) || 0)).toLocaleString("en-US", { maximumFractionDigits: 6 })} {TOKEN}</dd></div>
                  <div><dt>Face / share</dt><dd className="num">{sellFace ? `${sellFace} ${TOKEN}` : "no terms"}</dd></div>
                  <div><dt>Discount offered</dt><dd className="num">{sellFace ? pct(1 - (Number(sellPrice) || 0) / sellFace) : "—"}</dd></div>
                </dl>
              )}
              {sellRow && <div className="trade-sell-yield"><div><span>Buyer APR estimate</span><b className="yield-text">{sellApr === null ? "— · add a future due date" : pct(sellApr)}</b></div><p>Suggested price for buyer APR</p><div className="trade-target-prices">{[10, 15, 20].map((target) => <button type="button" key={target} disabled={!sellFace || !sellDays} onClick={() => setSellPrice(targetPrice(target).toFixed(8))}><span>{target}% APR</span><b>{num(targetPrice(target), 6)}</b></button>)}</div></div>}
              <button className="btn primary block" disabled={dis || !c.market || !sellRow || !sellValid} title={!c.market ? "Deploy PotKit from Issue before listing shares." : !sellRow ? "Choose an invoice with unpaid shares." : sellAmountError || (!sellAmtOk ? "Enter a whole number of shares." : !sellPriceOk ? `Enter a positive price in ${TOKEN}.` : walletReason)} onClick={() => {
                if (!sellRow || !sellValid) { toast({ kind: "err", title: "Check the form", detail: "Enter a whole number of shares you hold and a positive price." }); return; }
                setPending({ kind: "list", row: sellRow, amount: sellAmt.trim(), price: sellPrice.trim(), face: sellFace });
              }}>{c.busy === "list" ? "Listing…" : "List shares"}</button>
              <Why text={!c.market ? "Deploy PotKit from Issue before listing shares." : !sellRow ? "Choose an invoice with unpaid shares." : !sellValid ? "Enter a share amount you hold and a positive price." : txBlock(c)} />
            </>
          )}
        </section>}
        </aside>
      </div>

      <Drawer open={pending?.kind === "list"} onClose={() => setPending(null)} kicker="Confirm listing" title={pending?.kind === "list" ? `List shares of #${pending.row.id}` : ""}>
        {pending?.kind === "list" && (() => {
          const a = Number(pending.amount), p = Number(pending.price), sym = pending.row.settle.symbol || TOKEN;
          const d = pending.face ? 1 - p / pending.face : 0;
          return (
            <>
              <p className="confirm-line"><b>List {num(a)} shares of #{pending.row.id} at {num(p)} {sym}{pending.face ? ` (${pct(d)} ${d >= 0 ? "discount" : "premium"})` : ""}. You receive up to {num(a * p)} {sym}.</b></p>
              <dl className="facts">
                <div><dt>Invoice</dt><dd>{pending.row.note}</dd></div>
                <div><dt>Face / share</dt><dd className="num">{pending.face ? `${num(pending.face)} ${sym}` : "—"}</dd></div>
                <div><dt>Escrow</dt><dd>Shares move into PotKit until sold or cancelled</dd></div>
                <div><dt>Storage deposit</dt><dd>Your wallet reserves a deposit for the listing and gets it back when you close it, also after it sells out</dd></div>
                <div><dt>Wallet prompts</dt><dd>1 transaction (no approval needed)</dd></div>
              </dl>
              <div className="row confirm-acts">
                <button className="btn" disabled={Boolean(c.busy)} onClick={() => setPending(null)}>Cancel</button>
                <button className="btn primary" disabled={dis} onClick={() => void c.run("list", async () => {
                  const r = pending.row;
                  const h = await listShares(c.ready(), c.market as Address, r.id, pending.price, pending.amount);
                  c.note("Listed", `${pending.amount} shares of #${r.id} @ ${pending.price} ${sym}`, h); setPending(null);
                })}>{c.busy === "list" ? "Confirm in wallet…" : "Confirm"}</button>
              </div>
            </>
          );
        })()}
      </Drawer>

      <Drawer open={Boolean(sel) && !detailsOpen} onClose={() => { setOpen(null); setPending(null); }} kicker={sel ? "Listing" : ""} title={sel ? `#${sel.r.id} · ${sel.r.note}` : ""}>
        {sel && (
          <>
            <div className="tags"><SettleBadge r={sel.r} /></div>
            <dl className="facts">
              <div><dt>Price</dt><dd className="num">{sel.price} {TOKEN} / share</dd></div>
              <div><dt>Face / share</dt><dd className="num">{sel.face ? `${sel.face} ${TOKEN}` : "no terms"}</dd></div>
              <div><dt><Term k="discount">Discount</Term></dt><dd className="num pos">{sel.face ? pct(sel.discount) : "—"}</dd></div>
              <div><dt><Term k="apr">Est. APR</Term></dt><dd className="num">{sel.apr !== null ? <><span className="yield-text">{pct(sel.apr)}</span> <small className="muted">estimate, not promised</small></> : "—"}</dd></div>
              <div><dt>Due</dt><dd>{sel.r.dueDate ? day(sel.r.dueDate) : "—"}</dd></div>
              <div><dt>Available</dt><dd className="num">{fmtShares(sel.l.remaining)} of {fmtShares(issuedSupply(sel.r))} issued</dd></div>
              <div><dt><Term k="issuer">Issuer</Term></dt><dd>{sel.r.depositor.toLowerCase() === c.account.toLowerCase() ? "You" : <Addr a={sel.r.depositor} />}</dd></div>
              <div><dt>Seller</dt><dd>{sel.l.seller === c.account ? "You" : <Addr a={sel.l.seller} />}</dd></div>
              <div><dt>Shares</dt><dd>Recorded inside the PotKit contract; they cannot be sent between wallets</dd></div>
            </dl>
            <p className="market-risk" role="note"><b>Anyone can create an invoice.</b> Check the issuer address: PotKit records terms and payment on-chain, but does not verify the invoice behind them, and payment is not guaranteed.</p>
            {sel.l.seller === c.account ? (
                <button className="btn block" disabled={dis} title={walletReason} onClick={() => void c.run(`cancel${sel.l.lid}`, async () => {
                const h = await cancelListing(c.ready(), c.market as Address, sel.l.receiptId); c.note("Listing closed", `#${sel.r.id}`, h); setOpen(null);
              })}>{c.busy === `cancel${sel.l.lid}` ? "Cancelling…" : sel.r.settle.settled ? "Take shares back" : "Cancel listing"}</button>
            ) : sel.state === "Settled" || sel.state === "Overdue" ? <ClosedWhy state={sel.state} onPortfolio={() => c.setTab("portfolio")} /> : (
              <div className="buy-panel">
                <label htmlFor="b-amt">Shares to buy</label>
                <input id="b-amt" inputMode="numeric" placeholder={units(sel.l.remaining)} value={amt} aria-invalid={Boolean(buyError)} aria-describedby={buyError ? "b-amt-error" : undefined} onChange={(e) => setAmt(e.target.value)} />
                {buyError && <small id="b-amt-error" className="field-error" role="alert">{buyError}</small>}
                <div className="trade-amount-presets" aria-label="Choose buy amount">{[25, 50, 100].map((p) => <button type="button" key={p} onClick={() => setAmt(units((sel.l.remaining * BigInt(p)) / 100n))}>{p === 100 ? "Buy all" : `${p}%`}</button>)}</div>
                <dl className="facts compact">
                  {buyValid && <CostRows cost={buyCost} needs={buyTotal} />}
                  <div className="you-pay"><dt>Leaves your wallet</dt><dd className="num">{buyValid ? `≈ ${displayToken(buyTotal.total, 18, 2)} ${TOKEN}` : "—"}</dd></div>
                  <div className="you-get"><dt>You receive now</dt><dd className="num">{buyValid ? `${buyAmount} shares of #${sel.r.id}` : "—"}</dd></div>
                  <div><dt>Payout if fully paid</dt><dd className="num">{sel.face && buyValid ? `${fmt(buyPayout, 18)} ${TOKEN}` : "—"}</dd></div>
                  <div><dt>Estimated spread</dt><dd className="num pos">{sel.face && buyValid ? `${fmt(buyPayout - buyCost, 18)} ${TOKEN}` : "—"}</dd></div>
                  <div><dt>Your {TOKEN}</dt><dd className="num" title={c.usdBal || undefined}>{c.native === null ? "—" : `${num(Number(c.native) / 1e18, 4)} ${TOKEN}`}</dd></div>
                </dl>
                {buyShort && c.account && (
                  IS_TESTNET ? <FaucetButton account={c.account} compact onFunded={() => void c.refresh()} /> : <FundWithIBridge account={c.account} />
                )}
                <button className="btn primary block" disabled={Boolean(c.busy) || !c.kitOk || (Boolean(c.account) && !buyValid) || buyShort} title={!c.kitOk ? NOT_OFFICIAL : !c.account ? walletReason : c.gated ? walletReason : !buyValid ? (buyError || "Enter a share amount to continue.") : buyShort ? shortText : undefined} onClick={() => { if (!c.account) { c.connect(); return; } if (c.gated) { c.switchNetwork(); return; } if (!buyValid || buyShort) return; void c.run(`buy${sel.l.lid}`, async () => {
                  const h = await buyShares(c.readyToPay(), c.market as Address, sel.l, buyAmount, sel.l.price);
                  c.note("Shares bought", `${buyAmount} shares of #${sel.r.id} for ${fmt(buyCost, 18)} ${TOKEN} · from ${short(sel.l.seller)}`, h); setOpen(null); setPending(null); setAmt("");
                }); }}>{c.busy === `buy${sel.l.lid}` ? "Confirm in wallet…" : !c.account ? "Connect wallet" : c.gated ? "Switch network" : !buyValid ? "Enter an amount" : "Confirm"}</button>
                <Why text={!c.kitOk ? NOT_OFFICIAL : buyShort ? shortText : ""} />
                <p className="payout-note" role="note"><b>Illustrative payout only.</b> This estimate assumes the debtor pays the full face value. Payment is not guaranteed; an overdue invoice can remain unpaid. Actual claims are pro-rata to the amount received on-chain.</p>
              </div>
            )}
          </>
        )}
      </Drawer>
    </div>
  );
}
