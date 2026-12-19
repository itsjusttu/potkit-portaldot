import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Arr, Footer, Header, TestnetBar, usePageMotion, useScrolled } from "../plShell";
import "./docs-pk.css";
import { app, page, IcoTelegram } from "./Chrome";
import { HELP_FAQ, HELP_LINKS } from "./helpData";
import { MarketArt, StepArt, VaultArt } from "./Art";
import { NETWORKS } from "../lib/netconfig.js";
import { IS_TESTNET, TOKEN } from "../lib/network";

type Sec = { id: string; t: string; body: ReactNode; art?: string };
type Doc = { path: string; kicker: string; title: string; lede: string; facts?: string[]; secs: Sec[]; next: [string, string] };

const C = ({ children }: { children: ReactNode }) => <code className="dx-c">{children}</code>;
const Fn = ({ sig, who, children }: { sig: string; who?: string; children: ReactNode }) => (
  <div className="dx-fn"><div className="dx-fn-h"><code>{sig}</code>{who && <span>{who}</span>}</div><p>{children}</p></div>
);
const Callout = ({ tone = "info", children }: { tone?: "info" | "warn"; children: ReactNode }) => <div className={`dx-call ${tone}`}>{children}</div>;
const Table = ({ head, rows }: { head: string[]; rows: ReactNode[][] }) => (
  <div className="dx-tw"><table className="dx-t"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} data-label={head[j]}>{c}</td>)}</tr>)}</tbody></table></div>
);

/* What PotKit costs per network, read from src/lib/netconfig.js (the same figures the landing page and the error messages use). */
const num2 = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 3 });
const CostTable = () => {
  const t = NETWORKS.testnet, m = NETWORKS.mainnet;
  return <Table head={["Cost", t.name, m.name]} rows={[
    [<b>Deposit level</b>, t.costs.level, m.costs.level],
    [<b>Per byte of contract code</b>, `${num2(t.costs.perByte)} ${t.token}`, `${num2(m.costs.perByte)} ${m.token}`],
    [<b>Per storage item</b>, `${num2(t.costs.perItem)} ${t.token}`, `${num2(m.costs.perItem)} ${m.token}`],
    [<b>One new storage slot</b>, `${num2(t.costs.slot)} ${t.token} (measured)`, `${num2(m.costs.slot)} ${m.token} (same rates, measured on the testnet)`],
    [<b>Deploy PotKit ({num2(t.costs.bytes)} bytes)</b>, `${num2(t.costs.deploy)} ${t.token} (measured)`, `${num2(m.costs.deploy)} ${m.token} (measured)`],
    [<b>Create one invoice</b>, `${num2(t.costs.invoice)} ${t.token} (measured)`, `about ${num2(m.costs.invoice)} ${m.token} (measured on the testnet)`],
  ]} />;
};

/* One full cycle on the testnet, 18 Dec 2026 (README, "On-chain cost"): each figure includes the gas fee. */
const StepCosts = () => {
  const t = NETWORKS.testnet.token;
  return <Table head={["Action", "Signer pays", "What comes back"]} rows={[
    [<b>Deploy (once)</b>, `19.84 ${t}`, "Nothing: permanent"],
    [<b>First invoice on a new contract</b>, `3.11 ${t}`, `2.31; the invoice counter's 0.77 stays`],
    [<b>Each later invoice</b>, `2.34 ${t}`, `2.31 ${t}`],
    [<b>List shares</b>, `0.79 ${t}`, "About 0.75, when the listing is cancelled"],
    [<b>Buy shares</b>, `0.79 ${t}, plus the price`, "About 0.75, when the buyer claims"],
    [<b>Settle</b>, `0.016 ${t}, plus the face value`, "Nothing"],
  ]} />;
};

function HelpBrowse() {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); search.current?.focus(); } };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  const normalized = query.trim().toLowerCase();
  const links = HELP_LINKS.filter((x) => !normalized || `${x.title} ${x.desc} ${x.tag}`.toLowerCase().includes(normalized));
  const faqs = HELP_FAQ.filter(([q, a]) => !normalized || `${q} ${a}`.toLowerCase().includes(normalized));
  return <div className="help-browse">
    <label className="help-search"><span aria-hidden>⌕</span><input ref={search} type="search" placeholder="Search guides and FAQs" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search help guides and frequently asked questions" /><kbd>⌘ K</kbd></label>
    <h3>Guides &amp; resources</h3>
    <div className="help-cards">{links.map((x) => <a className="help-card" href={x.href} key={x.title}><svg className="help-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={x.ico} /></svg><small>{x.tag}</small><b>{x.title}</b><span>{x.desc}</span><i aria-hidden>↗</i></a>)}</div>
    {!links.length && !faqs.length && <p className="help-empty">No matches. Try “wallet”, “invoice”, “shares”, or “settlement”.</p>}
    <h3>Frequently asked questions</h3>
    <div className="help-faq">{faqs.map(([q, a]) => <details key={q}><summary>{q}<span aria-hidden>+</span></summary><p>{a}</p></details>)}</div>
  </div>;
}

/* ---------- diagrams (hand-drawn SVG) ---------- */
const Box = ({ x, y, w = 150, h = 54, t, s, tone = "c" }: { x: number; y: number; w?: number; h?: number; t: string; s?: string; tone?: "c" | "m" | "n" }) => (
  <g className={`dg-box ${tone}`}><rect x={x} y={y} width={w} height={h} /><text x={x + w / 2} y={y + (s ? 23 : 32)} className="dg-t">{t}</text>{s && <text x={x + w / 2} y={y + 41} className="dg-s">{s}</text>}</g>
);
const Ar = ({ d, label, lx, ly }: { d: string; label?: string; lx?: number; ly?: number }) => (
  <g className="dg-ar"><path d={d} markerEnd="url(#dgA)" />{label && <text x={lx} y={ly} className="dg-l">{label}</text>}</g>
);
const Defs = () => <defs><marker id="dgA" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" className="dg-head" /></marker></defs>;

const Lifecycle = () => (
  <figure className="dx-fig"><svg viewBox="0 0 900 300" role="img" aria-label="Lifecycle: issue, list, buy, settle, claim, redeem">
    <Defs />
    <Box x={10} y={30} w={250} t="1 · Issue" s="issue(units, face, due, kind, note)" />
    <Box x={370} y={30} w={200} t="2 · List" s="list (escrow)" tone="m" />
    <Box x={685} y={30} w={200} t="3 · Buy" s={`buy · pays ${TOKEN} (partial ok)`} tone="m" />
    <Box x={685} y={190} w={200} t="4 · Settle" s="settle · exact face value" />
    <Box x={370} y={190} w={200} t="5 · Claim" s={`claim (pro-rata ${TOKEN})`} />
    <Box x={10} y={190} w={250} t="6 · Redeem" s="issuer clears the record" tone="n" />
    <Ar d="M260 57h107" /><Ar d="M570 57h112" /><Ar d="M785 84v103" />
    <Ar d="M685 217h-112" /><Ar d="M370 217h-107" />
    <Ar d="M135 84v103" label="or: issuer holding every share, before settle" lx={285} ly={140} />
  </svg><figcaption>Every box is one transaction to the same PotKit contract. Steps 2–3 can repeat many times. After settlement each holder claims their own shares; once every share is claimed, the issuer can redeem.</figcaption></figure>
);

const Architecture = () => (
  <figure className="dx-fig"><svg viewBox="0 0 900 320" role="img" aria-label="Contract architecture">
    <Defs />
    <Box x={300} y={30} w={300} h={110} t="PotKit (one contract)" s="invoices · shares · pool · market" />
    <Box x={30} y={220} w={240} t="Wallets" s={`pay & receive native ${TOKEN}`} tone="n" />
    <Box x={330} y={220} w={240} t="App: storage reads" s="eth_getStorageAt" tone="m" />
    <Box x={630} y={220} w={240} t="App: history" s="Activity event logs" tone="m" />
    <Ar d="M150 217 C 150 150 230 110 297 100" label="issue · list · buy · settle · claim" lx={160} ly={130} />
    <Ar d="M450 217V143" label="slots" lx={470} ly={185} />
    <Ar d="M603 110 C 700 120 750 160 750 217" label="notes and activity" lx={760} ly={140} />
  </svg><figcaption>No proxy, no admin, no off-chain database. The contract has no view functions: the app reads its storage slots directly, and takes notes and history from its event logs.</figcaption></figure>
);

const Payout = () => (
  <figure className="dx-fig"><svg viewBox="0 0 900 230" role="img" aria-label="Pro-rata payout">
    <Defs />
    <Box x={20} y={80} w={160} t="Debtor" s="pays exactly face value" tone="n" />
    <Box x={300} y={70} w={200} h={74} t="PotKit pool" s="face value" />
    {[["Holder A", `40% → 4.00 ${TOKEN}`], ["Holder B", `35% → 3.50 ${TOKEN}`], ["Holder C", `25% → 2.50 ${TOKEN}`]].map(([t, s], i) => (
      <g key={t}><Box x={640} y={10 + i * 72} w={240} h={56} t={t} s={s} tone="m" /><Ar d={`M500 107 C 570 107 570 ${38 + i * 72} 637 ${38 + i * 72}`} /></g>
    ))}
    <Ar d="M180 107h117" label="settle(id)" lx={240} ly={98} />
  </svg><figcaption>Example with a face value of 10 {TOKEN}. Each claim uses up all of the holder's shares. Payouts use cumulative rounding (each claim pays ⌊face·claimedAfter/issued⌋ − ⌊face·claimedBefore/issued⌋), so the pool empties exactly once everyone has claimed.</figcaption></figure>
);

const States = () => (
  <figure className="dx-fig"><svg viewBox="0 0 900 170" role="img" aria-label="Status state machine">
    <Defs />
    <Box x={60} y={55} w={130} t="Pending" s="unpaid" />
    <Box x={250} y={55} w={130} t="Due soon" s="≤ 3 days to due" />
    <Box x={440} y={55} w={130} t="Overdue" s="past due" tone="m" />
    <Box x={630} y={55} w={130} t="Settled" s="paid, final" />
    <Ar d="M190 82h57" /><Ar d="M380 82h57" /><Ar d="M570 82h57" />
    <Ar d="M125 55 C 125 5 695 5 695 52" label="settle(id) from any unpaid state" lx={410} ly={20} />
  </svg><figcaption>Computed by the app from the due date and the current time. Nothing is stored or pushed by a keeper. A redeemed invoice has no storage left and is shown from its event logs.</figcaption></figure>
);

const Escrow = () => (
  <figure className="dx-fig"><svg viewBox="0 0 900 200" role="img" aria-label="Escrow model">
    <Defs />
    <Box x={20} y={20} w={170} t="Seller" s="list (no approval)" tone="m" />
    <Box x={365} y={20} w={170} h={160} t="PotKit market" s="holds listed shares" />
    <Box x={710} y={20} w={170} t="Buyer" s={`sends exact ${TOKEN}`} tone="m" />
    <Box x={20} y={126} w={170} t="Seller" s={`receives ${TOKEN} / unsold shares`} tone="m" />
    <Box x={710} y={126} w={170} t="Buyer" s="receives shares" tone="m" />
    <Ar d="M190 47h172" label="shares → escrow" lx={276} ly={38} />
    <Ar d="M707 47H538" label="buy + value" lx={622} ly={38} />
    <Ar d="M538 153h169" label="shares" lx={622} ly={144} />
    <Ar d="M362 153H193" label="price × amount / cancel" lx={276} ly={144} />
  </svg><figcaption>The buyer's {TOKEN} is forwarded to the seller in the same transaction; PotKit never keeps market payments. Listed shares cannot be sold twice because they leave the seller's balance.</figcaption></figure>
);

/* ---------- content ---------- */
const DOCS: Record<string, Doc> = {
  "/help": {
    path: "/help", kicker: "Help center", title: "Help & Support",
    lede: "Guides, answers, and support for using PotKit. Find your way from creating an invoice to claiming a settlement.",
    next: ["/how-it-works", "How PotKit works"], facts: ["Searchable guides and FAQ", "Contact the builder"],
    secs: [
      { id: "answers", t: "Find an answer", body: <HelpBrowse /> },
      { id: "contact", t: "Still need help?", body: <div className="help-contact"><div><small>PotKit builder</small><h3>Ask the builder directly</h3><p>Questions, bugs or feedback about PotKit? Message the builder on Telegram or email and get a direct reply.</p></div><div className="help-contact-actions"><a className="help-contact-link" href="https://t.me/itsjusttu" target="_blank" rel="noreferrer"><IcoTelegram /> Telegram</a><a className="help-contact-link" href="https://mail.google.com/mail/?view=cm&fs=1&to=levantu170605@gmail.com" target="_blank" rel="noreferrer"><svg viewBox="0 0 24 24" aria-hidden><path d="M3 5h18v14H3zM3 6l9 7 9-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg> Gmail</a></div></div> },
    ],
  },
  "/how-it-works": {
    path: "/how-it-works", kicker: "Guide", title: "How PotKit works",
    lede: `PotKit turns an unpaid invoice into a fixed number of shares that can be sold for ${TOKEN} today, and pays every holder pro-rata when the debtor settles. One small contract on Portaldot V3, no backend.`,
    next: ["/protocol", "Protocol reference"], facts: ["One contract on Portaldot V3", `Native ${TOKEN}, no stablecoin`, "No backend or database"],
    secs: [
      { id: "overview", t: "Overview", body: <>
        <p>A business that has delivered work often has to wait to be paid.</p>
        <p>PotKit lets the issuer <b>record</b> that receivable with a face value and a due date, split into a fixed number of whole shares.</p>
        <p>Investors buy shares at a discount to face value; when the debtor pays, the money is split among whoever holds the shares at that moment. Every payment is native <b>{TOKEN}</b>.</p>
        <Callout><b>Minimal by design.</b> This contract is as small as the flow allows, because Portaldot charges a deposit for every byte. There is no receipt NFT, no share token, no transfer of shares between wallets and no admin. Earlier PotKit versions had those: see <a className="dx-a" href="#versions">Versions</a>.</Callout>
        <Callout tone="warn"><b>Unaudited.</b> No one but the author has reviewed the contract, and it cannot be changed after deployment.</Callout>
        <Callout tone="warn"><b>Risks:</b> Anyone can create an invoice, and its details are whatever the issuer typed: no oracle, KYC, debtor signature or document is checked. Check the issuer address. A share is a pro-rata claim on the {TOKEN} pool only if someone settles. If the due date passes unpaid the invoice is shown as Overdue, but nothing is collected or paid automatically.</Callout>
        <Lifecycle />
      </> },
      { id: "roles", t: "Roles", body: <>
        <Table head={["Role", "Who", "What they can do on-chain"]} rows={[
          [<b>Issuer</b>, "Any wallet", "Creates invoices and receives all of their shares. Is the only wallet that can redeem them."],
          [<b>Investor / holder</b>, "Any wallet", `Buys listed shares with ${TOKEN}, lists their own shares, claims their own payout after settlement.`],
          [<b>Debtor / payer</b>, "Any wallet", `Pays the invoice into PotKit in ${TOKEN}: exactly the face value, no more and no less.`],
          [<b>Verifier</b>, "Anyone, no wallet needed", "Reads terms, status and settlement through the Verify page."],
        ]} />
      </> },
      { id: "issue", t: "1 · Create an invoice", art: "mint", body: <>
        <p>The issuer calls <C>issue(units, face, due, kind, note)</C>: 1 to 10¹² whole shares, a face value in wei of {TOKEN}, an optional future due date, a kind (0 = Invoice, 1 = Content right, 2 = Equipment) and a note. It is one transaction and every share goes to the caller.</p>
        <p>The note and kind are not kept in storage, only in the event log of that transaction, so they cost no storage deposit. The app reads them from the log and shows them as untrusted text.</p>
        <Callout>Anyone can issue. The issuer address is the one thing the chain vouches for: the app labels and filters invoices by it.</Callout>
        <States />
      </> },
      { id: "trade", t: "2 · List & buy", art: "trade", body: <>
        <p>A holder calls <C>list(id, price, amount)</C>. The shares move into escrow inside PotKit. <C>price</C> is in wei of {TOKEN} per share. A seller has one listing per invoice.</p>
        <p>Buyers call <C>buy(id, seller, amount)</C> for any number of shares up to what remains, sending exactly <C>price × amount</C>. The seller is paid in the same transaction. The seller can <C>cancel(id)</C> at any time to get the unsold shares back and the listing's storage deposit; a sold-out listing keeps that deposit until the seller cancels it.</p>
        <Callout>There are no protocol fees. Price discovery is entirely up to sellers: the discount is the difference between the listing price and the face value per share.</Callout>
      </> },
      { id: "settle", t: "3 · Settle", art: "settle", body: <>
        <p>The debtor (or anyone paying on their behalf) calls <C>settle(id)</C> sending <b>exactly</b> the face value in {TOKEN}. Any other amount is refused, so nobody can pay too much by mistake.</p>
        <p>Settlement is final: listing and buying stop, and the pool is there for the share holders to claim.</p>
      </> },
      { id: "claim", t: "4 · Claim & redeem", art: "claim", body: <>
        <p>Each holder calls <C>claim(id)</C> at any time after settlement. It uses up <b>all</b> of the caller's shares and pays their pro-rata part of the pool in {TOKEN}. There is no deadline, and nobody can claim for someone else.</p>
        <Payout />
        <p><b>Open listings.</b> Shares still in a listing are not in your balance: close the listing first, then claim.</p>
        <p><b>Addresses that refuse {TOKEN}.</b> If a payment to you fails (for example you are a contract without a receive function), the whole transaction is undone: your shares stay yours and no one else is affected. PotKit does not hold a credit for you.</p>
        <p><b>Redeem.</b> Before settlement the issuer can remove the invoice while holding every share (open listings closed first). After settlement the issuer can remove it once every share has been claimed. Either way the record is cleared and the issuer gets its storage deposit back.</p>
        <Callout tone="warn"><b>Known lock case.</b> A holder who never claims keeps about 1.54 {TOKEN} of that issuer's deposit locked. Nobody else's funds are at risk. If the debtor never pays, the issuer can redeem only after holding every share again; until then each holder's share slot keeps its deposit (about 0.77 {TOKEN}) unless they sell.</Callout>
        <p><b>Who gets a deposit back.</b> The chain refunds a storage deposit to whoever signs the transaction that clears the slot, so PotKit lets each slot be cleared only by the wallet that created it. That is also why shares cannot be sent between wallets.</p>
      </> },
      { id: "verify", t: "Verify & data", art: "verify", body: <>
        <p>The app's <a className="dx-a" href={app("?tab=verify")}>Verify</a> tab takes an invoice id and shows, from the chain only:</p>
        <ul className="dx-ul"><li>the issuer, face value, due date and shares issued</li><li>whether it was paid, and how many shares were claimed</li><li>the events of the invoice, with their transactions</li></ul>
        <p>It works without a wallet and gives a shareable link. It cannot say whether the invoice behind the record is real.</p>
        <p>There is no backend or database: lists such as Explore are built from storage reads and event logs, so they depend on the RPC keeping those logs.</p>
      </> },
      { id: "costs", t: "Why so small?", body: <>
        <p>Portaldot V3 (pallet-revive) charges a <b>storage deposit</b> for every byte of contract code and every storage slot. The deploy deposit is <b>permanent</b>: a test on 18 Dec 2026 found that self-destruct returns the balance but leaves the code, storage and deposit in place. A slot's deposit comes back to whoever signs the transaction that clears it.</p>
        <p>PotKit is one hand-written Yul contract of {num2(NETWORKS.testnet.costs.bytes)} bytes. The previous version was 4,381 bytes and cost 72.19 {NETWORKS.testnet.token} to deploy; this one cost {num2(NETWORKS.testnet.costs.deploy)}.</p>
        <h3>Measured on the testnet, 18 Dec 2026</h3>
        <StepCosts />
        <h3>Per network</h3>
        <CostTable />
        <p>Testnet: {NETWORKS.testnet.costs.basis} Mainnet: {NETWORKS.mainnet.costs.basis} Deposits for storage slots come back when the slot is cleared; the gas fee is separate.</p>
      </> },
      { id: "versions", t: "Versions", body: <>
        <Table head={["Version", "What it is", "Status"]} rows={[
          [<b>v1</b>, "The hackathon build: receipt NFT, share tokens, vault, settlement and market", "On the testnet since 19 Oct 2026; the live app's judge link"],
          [<b>v2 / v2.1</b>, "Fixes: exact settlement, depositor-only redeem, claim-for with a 30-day grace period", "Tested on the testnet"],
          [<b>D</b>, "The minimal contract for mainnet, described here", "On mainnet since 19 Dec 2026, after a full cycle on the testnet"],
        ]} />
        <p><b>Removed since v2.1,</b> because every byte of code is a permanent deposit: the receipt NFT, the ERC-20 share tokens and transfers between wallets, minter permissions, view functions, error messages, claiming for someone else, and credit for failed payments. Anyone can now create an invoice, and shares are whole numbers.</p>
        <Table head={["Network", "PotKit D contract"]} rows={[
          [NETWORKS.testnet.name, <C>{NETWORKS.testnet.kit}</C>],
          [NETWORKS.mainnet.name, NETWORKS.mainnet.kit ? <C>{NETWORKS.mainnet.kit}</C> : "Not deployed yet"],
        ]} />
        <p>The mainnet address is the same as that of the v1 testnet kit, because each was the deploying wallet's first transaction on its chain. They are different contracts on different chains.</p>
      </> },
    ],
  },
  "/protocol": {
    path: "/protocol", kicker: "Reference", title: "Protocol reference",
    lede: "Every public function and event of PotKit, written from the source (contracts/PotKit.yul, ABI in contracts/IPotKit.sol). No external dependencies, no proxies.",
    next: ["/security", "Security model"], facts: ["About 1.1 KB of hand-written Yul", "Seven functions", "No proxy", "No admin"],
    secs: [
      { id: "architecture", t: "Architecture", body: <><Architecture /></> },
      { id: "functions", t: "Functions", body: <>
        <div className="pl-xart dx-sart" aria-hidden><VaultArt /></div>
        <p>Limits: 1 ≤ units ≤ 10¹²; 0 &lt; face value and price &lt; 2⁹⁶ wei; due date 0 (none) or in the future.</p>
        <Fn sig="issue(units, face, due, kind, string note) → id" who="anyone">Creates the invoice and gives the caller all of its shares. Ids start at 1.</Fn>
        <Fn sig="list(id, price, amount)" who="share holder">Moves shares into escrow. Invoice must exist and be unpaid; one open listing per seller and invoice.</Fn>
        <Fn sig="buy(id, seller, amount) payable" who="anyone">amount ≤ remaining; msg.value must equal price × amount. Pays the seller and delivers the shares.</Fn>
        <Fn sig="cancel(id)" who="seller only">Closes the caller's own listing, also when sold out or after settlement, and returns the unsold shares.</Fn>
        <Fn sig="settle(id) payable" who="anyone">msg.value must equal the face value exactly. One time only.</Fn>
        <Fn sig="claim(id)" who="share holder">Uses up all of the caller's shares and pays their part of the pool.</Fn>
        <Fn sig="redeem(id)" who="issuer only">Before settlement: while holding every share. After settlement: once every share is claimed. Clears the record.</Fn>
        <p className="dx-ev"><b>Event</b> Activity(id, actor, kind, a, b, c): 1 issue(units, face, due, kind, note) · 2 redeem · 4 settle(amount) · 5 claim(shares, payout) · 6 list(price, amount) · 7 buy(amount, cost, seller) · 8 cancel(shares returned)</p>
      </> },
      { id: "storage", t: "Storage", body: <>
        <p>There are no view functions. The app reads these slots with <C>eth_getStorageAt</C>; k(a, b) is keccak256 of the two 32-byte words.</p>
        <Table head={["Slot", "Contents", "Cleared by"]} rows={[
          [<C>0</C>, "Invoice count", "never"],
          [<C>k(id, 1)</C>, "Issuer and face value", "issuer (redeem)"],
          [<C>k(id, 2)</C>, "Shares issued and claimed, due date, block of issue, settled flag", "issuer (redeem)"],
          [<C>k(k(id, 3), holder)</C>, "Share balance", "that holder (list, claim, redeem)"],
          [<C>k(k(id, 4), seller)</C>, "Price and shares left in the listing", "that seller (cancel)"],
        ]} />
      </> },
      { id: "market", t: "Market", body: <>
        <div className="pl-xart dx-sart" aria-hidden><MarketArt /></div>
        <p>Listings are not numbered: one is named by the invoice id and the seller address. A buyer passes both, and pays the price stored at that moment; if the seller changed it in between, the exact-value check refuses the purchase.</p>
      </> },
      { id: "errors", t: "Errors", body: <>
        <p>To save code deposit, a refused call reverts <b>without a reason</b>. Before asking the wallet to sign, the app checks the same conditions and says which one failed; the transaction is also simulated first.</p>
      </> },
    ],
  },
  "/security": {
    path: "/security", kicker: "Security", title: "Security model",
    lede: IS_TESTNET ? "What the contract enforces, how value moves, and what PotKit does not protect against. This is an unaudited hackathon build." : "What the contract enforces, how value moves, and what PotKit does not protect against. This is an unaudited build: on mainnet it moves real funds.",
    next: ["/how-it-works", "How it works"], facts: ["Not audited", IS_TESTNET ? "Testnet build" : "Real funds", "No admin"],
    secs: [
      { id: "status", t: "Status & scope", body: <>
        {IS_TESTNET
          ? <Callout tone="warn"><b>Not audited.</b> This build is pointed at the Portaldot V3 testnet with test {NETWORKS.testnet.token}. Do not rely on it with real value.</Callout>
          : <Callout tone="warn"><b>Not audited. Real funds.</b> This build is pointed at Portaldot mainnet, where {TOKEN} has real value. The contract has not been audited by anyone else and cannot be changed after deployment: use only an amount you can afford to lose.</Callout>}
        <p>One hand-written Yul contract (about 1.1 KB compiled), no external dependencies, no proxies and no upgrade path. Hand-written Yul has none of Solidity's automatic checks, so every bound is explicit in the code and covered by tests.</p>
        <p>There is <b>no owner, no pause and no admin function</b>.</p>
      </> },
      { id: "access", t: "Access control", body: <>
        <Table head={["Action", "Allowed caller", "Condition"]} rows={[
          ["Create an invoice", "Anyone", "Bounds on shares, face value and due date"],
          ["List shares", "Their holder", "Unpaid invoice, no other open listing"],
          ["Buy", "Anyone", `Exact price × amount in ${TOKEN}, unpaid invoice`],
          ["Cancel a listing", "Its seller only", "Any time"],
          ["Settle", "Anyone", `Exactly the face value in ${TOKEN}, once`],
          ["Claim", "The holder only", "After settlement"],
          ["Redeem", "The issuer only", "Holding every share before settlement; every share claimed after it"],
        ]} />
      </> },
      { id: "reentrancy", t: "Reentrancy & ordering", body: <>
        <p>{TOKEN} is only sent in <C>claim</C> (to the caller) and <C>buy</C> (to the seller), in both cases <b>last</b>, after every storage update. A re-entering call sees the final state: a second claim finds no shares, a second buy finds the reduced remaining amount.</p>
        <p>If the transfer fails, the whole transaction is undone. A recipient that refuses {TOKEN} can therefore only block its own claim or its own listing, never another holder's.</p>
      </> },
      { id: "escrow", t: "Escrow", body: <>
        <Escrow />
        <ul className="dx-ul">
          <li>Listed shares are taken out of the seller's balance, so they cannot be sold twice.</li>
          <li>Listing and buying are refused after settlement.</li>
          <li>The only {TOKEN} the contract holds is unclaimed settlement money, and only the holder of the matching shares can take it.</li>
          <li>{TOKEN} sent with a function that takes none is refused.</li>
        </ul>
      </> },
      { id: "math", t: "Rounding", body: <>
        <ul className="dx-ul">
          <li><b>Market cost</b> is price per share × whole shares: no rounding.</li>
          <li><b>Payouts use cumulative rounding</b>, so the sum paid equals the face value exactly once every share is claimed. A single claim can differ by 1 wei depending on the order.</li>
          <li>Field sizes are range-checked on entry, so packed storage cannot overflow.</li>
        </ul>
      </> },
      { id: "trust", t: "Trust assumptions", body: <>
        <Callout tone="warn">PotKit proves what happened <b>on-chain</b>. It cannot prove that the off-chain invoice is real, or that the debtor will pay.</Callout>
        <ul className="dx-ul">
          <li><b>Anyone can issue.</b> Fake or misleading invoices can be created. Judge an invoice by its issuer address.</li>
          <li><b>Debtor willingness.</b> Nothing forces payment. “Overdue” is a computed status with no penalty, collateral or liquidation.</li>
          <li><b>Pricing.</b> Market prices are set by sellers; there is no check against face value.</li>
          <li><b>Event logs.</b> Notes, kinds, the list of listings and the history come from logs. If the RPC drops old logs, the app cannot show them, although balances and money are unaffected.</li>
          <li><b>Privacy.</b> Notes and all activity are public on-chain.</li>
        </ul>
      </> },
      { id: "locks", t: "Known lock case", body: <>
        <Callout tone="warn"><b>A holder who never claims keeps about 1.54 {TOKEN} of that issuer's storage deposit locked.</b> Nobody else's funds are at risk: the holder's money stays claimable by the holder, and other holders, sellers and invoices are not affected.</Callout>
        <ul className="dx-ul">
          <li>A lost key, a contract that refuses {TOKEN}, or shares left in a listing that is never cancelled have the same effect. A holder can also do it on purpose.</li>
          <li><b>Never paid.</b> Before settlement the issuer can redeem only while holding every share. If the debtor never pays, the issuer has to get the shares back first; until then its deposit stays, and so does each holder's share-slot deposit (about 0.77 {TOKEN}), which a holder gets back only by selling.</li>
        </ul>
      </> },
      { id: "credit", t: "Credit risk and the due date", body: <>
        <Callout tone="warn"><b>Nobody guarantees that a debtor pays.</b> Payment is a credit risk on the issuer and the debtor, and buyers should price it as one.</Callout>
        <ul className="dx-ul">
          <li><b>Buying after the due date.</b> The contract does not read the due date when someone buys, so it still accepts a purchase on an overdue, unpaid invoice. This app hides Buy on overdue listings; that is an app rule, not a contract rule.</li>
          <li><b>Who paid.</b> Invoices paid from the issuer's own wallet are marked on Explore and Verify. It is a hint, not a fraud check: an issuer can pay from a second wallet.</li>
        </ul>
      </> },
      { id: "tests", t: "Tests", body: <>
        <p><C>npm test</C> runs the automated tests on a local chain:</p>
        <ul className="dx-ul">
          <li>Every refused case: wrong settlement amount, double claim, claim before settlement, buying more than listed or after settlement, cancel by a non-seller, redeem by a non-issuer or before all shares are claimed</li>
          <li>Payouts adding up exactly, contracts that refuse {TOKEN}, re-entrancy, and a randomised run that checks every wei and share and who clears each slot</li>
          <li>The app's read and write functions against a local chain, plus network, faucet and formatting tests</li>
        </ul>
        <p>Ganache does not charge storage deposits, so deposit figures and refunds can only be evidenced on the testnet. Tests are not a substitute for an audit or formal verification.</p>
      </> },
    ],
  },
};

export const DOC_PATHS = Object.keys(DOCS);

export function Docs({ path }: { path: string }) {
  const d = DOCS[path] ?? DOCS["/how-it-works"];
  const root = useRef<HTMLDivElement>(null);
  usePageMotion(root);
  const scrolled = useScrolled();
  const [cur, setCur] = useState(d.secs[0].id);
  const judge = new URLSearchParams(location.search);
  const hasJudge = ["kit", "vault", "receipt"].some((k) => judge.has(k));
  const launch = app(hasJudge ? location.search : "");
  const rise = (ms: number) => ({ "--d": `${ms}ms` } as CSSProperties);
  useEffect(() => {
    document.title = `${d.title} · PotKit`;
    const els = d.secs.map((s) => document.getElementById(s.id)!).filter(Boolean);
    const io = new IntersectionObserver((es) => { const v = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]; if (v) setCur(v.target.id); }, { rootMargin: "-20% 0px -65% 0px" });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [d]);
  return (
    <div className={`pl pl-doc ${path === "/help" ? "pl-help" : ""}`} ref={root}>
      <a className="pl-skip" href="#pl-main">Skip to content</a>
      <TestnetBar launch={launch} />
      <Header scrolled={scrolled} launch={launch} demo={hasJudge} active={d.path} />
      <main id="pl-main">
        <section className="pl-dhero">
          <div className="pl-wrap">
            <p className="pl-kicker pl-in" style={rise(60)}>{d.kicker}</p>
            <h1 className="pl-in" style={rise(140)}>{d.title}</h1>
            <p className="pl-dlede pl-in" style={rise(240)}>{d.lede}</p>
            {d.facts && <div className="dx-facts pl-in" style={rise(340)}>{d.facts.map((f) => <span key={f}>{f}</span>)}</div>}
          </div>
        </section>
        <div className="pl-wrap dx-wrap">
          <label className="dx-toc-sel-wrap">
            <select className="dx-toc-sel" aria-label="On this page" value={cur} onChange={(e) => { location.hash = e.target.value; /* id without #; browser scrolls */ }}>
              {d.secs.map((s) => <option key={s.id} value={s.id}>{s.t}</option>)}
            </select>
          </label>
          <aside className="dx-toc" aria-label="On this page">
            <small>On this page</small>
            {d.secs.map((s) => <a key={s.id} href={`#${s.id}`} className={cur === s.id ? "on" : ""}>{s.t}</a>)}
            <a className="dx-toc-app" href={launch}>Launch App <Arr /></a>
          </aside>
          <article className="dx-body">
            {d.secs.map((s) => {
              const n = s.t.match(/^(\d) · (.*)$/);
              return (
                <section key={s.id} id={s.id} className="dx-sec">
                  <h2>{n ? <><span className="dx-n" aria-hidden>{n[1]}</span>{n[2]}</> : s.t}</h2>
                  {s.art && <div className="pl-xart dx-sart" aria-hidden><StepArt n={s.art} /></div>}
                  {s.body}
                </section>
              );
            })}
            <a className="dx-next" href={page(d.next[0])}><small>Next</small><b>{d.next[1]}</b><Arr /></a>
          </article>
        </div>
      </main>
      <Footer launch={launch} />
    </div>
  );
}
