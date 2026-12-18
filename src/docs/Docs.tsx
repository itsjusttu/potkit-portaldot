import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Arr, Footer, Header, TestnetBar, usePageMotion, useScrolled } from "../plShell";
import "./docs-pk.css";
import { app, page, IcoTelegram } from "./Chrome";
import { HELP_FAQ, HELP_LINKS } from "./helpData";
import { MarketArt, ReceiptArt, StepArt, VaultArt } from "./Art";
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
    [<b>One new storage slot</b>, `about ${num2(t.costs.slot)} ${t.token} (estimate)`, `about ${num2(m.costs.slot)} ${m.token} (estimate)`],
    [<b>Deploy PotKit (4,381 bytes)</b>, `${num2(t.costs.deploy)} ${t.token} (measured)`, `about ${num2(m.costs.deploy)} ${m.token} (estimate from the testnet; not deployed on mainnet)`],
    [<b>First mint on a new kit</b>, `${num2(t.costs.mint)} ${t.token} (measured)`, `about ${num2(m.costs.mint)} ${m.token} (estimate from the testnet)`],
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
  <figure className="dx-fig"><svg viewBox="0 0 900 300" role="img" aria-label="Lifecycle: mint, lock with terms, list, buy, settle, claim, redeem">
    <Defs />
    <Box x={10} y={30} t="1 · Mint" s="mint(to, kind, note)" />
    <Box x={215} y={30} w={250} t="2 · Lock + terms" s="fractionalize(id, units, face, due)" />
    <Box x={685} y={30} w={200} t="3 · List" s="list (escrow)" tone="m" />
    <Box x={685} y={190} w={200} t="4 · Buy" s={`buy · pays ${TOKEN} (partial ok)`} tone="m" />
    <Box x={460} y={190} t="5 · Settle" s="settle · exact face value" />
    <Box x={235} y={190} t="6 · Claim" s={`claim (pro-rata ${TOKEN})`} />
    <Box x={10} y={190} t="7 · Redeem" s="NFT back to depositor" tone="n" />
    <Ar d="M160 57h52" /><Ar d="M465 57h217" /><Ar d="M785 84v103" />
    <Ar d="M685 217h-72" /><Ar d="M460 217h-72" /><Ar d="M235 217h-72" />
    <Ar d="M310 84 C 300 140 140 140 90 187" label="or: depositor holding 100% of shares, before settle" lx={300} ly={168} />
  </svg><figcaption>Every box is one on-chain transaction against the same PotKit contract. Steps 3–4 can repeat many times. After settlement every holder claims their own shares; once every share is paid out (after a 30-day grace period the depositor can pay out holders who stay silent), the depositor redeems the receipt.</figcaption></figure>
);

const Architecture = () => (
  <figure className="dx-fig"><svg viewBox="0 0 900 320" role="img" aria-label="Contract architecture">
    <Defs />
    <Box x={300} y={30} w={300} h={110} t="PotKit (one contract)" s="receipts · vault · settlement pool · market" />
    <Box x={30} y={220} w={200} t="Share token ×N" s="ERC-20 · KIT{id} · 82 bytes" tone="m" />
    <Box x={350} y={220} w={200} t="Lens" s="batch views · eth_call only" tone="n" />
    <Box x={670} y={220} w={200} t="Wallets" s={`pay & receive native ${TOKEN}`} tone="n" />
    <Ar d="M230 247 C 280 247 300 170 330 143" label="forwards ERC-20 calls" lx={150} ly={196} />
    <Ar d="M360 143 C 330 190 260 220 233 230" label="emits Transfer / Approval" lx={300} ly={215} />
    <Ar d="M450 217V143" label="peek(slots)" lx={460} ly={185} />
    <Ar d="M770 217 C 770 170 640 120 603 110" label="settle · buy · claim" lx={690} ly={170} />
  </svg><figcaption>No proxy, no admin key over funds, no off-chain server. The UI reads everything with eth_call: batch reads run the never-deployed Lens contract inside eth_call.</figcaption></figure>
);

const Payout = () => (
  <figure className="dx-fig"><svg viewBox="0 0 900 230" role="img" aria-label="Pro-rata payout">
    <Defs />
    <Box x={20} y={80} w={160} t="Debtor" s="pays exactly faceValue" tone="n" />
    <Box x={300} y={70} w={200} h={74} t="PotKit pool" s="amount = msg.value" />
    {[["Holder A", `40% → 4.00 ${TOKEN}`], ["Holder B", `35% → 3.50 ${TOKEN}`], ["Last holder", "25% → rest (incl. dust)"]].map(([t, s], i) => (
      <g key={t}><Box x={640} y={10 + i * 72} w={240} h={56} t={t} s={s} tone="m" /><Ar d={`M500 107 C 570 107 570 ${38 + i * 72} 637 ${38 + i * 72}`} /></g>
    ))}
    <Ar d="M180 107h117" label="settle(id)" lx={240} ly={98} />
  </svg><figcaption>Example with a face value of 10 {TOKEN}. Each claim burns all of the holder's shares. Payouts use cumulative rounding (each claim pays ⌊amount·burnedAfter/supply⌋ − ⌊amount·burnedBefore/supply⌋), so the pool empties exactly whatever the claim order.</figcaption></figure>
);

const States = () => (
  <figure className="dx-fig"><svg viewBox="0 0 900 170" role="img" aria-label="Status state machine">
    <Defs />
    <Box x={10} y={55} w={130} t="Free" s="not locked" tone="n" />
    <Box x={200} y={55} w={130} t="Pending" s="locked, unpaid" />
    <Box x={390} y={55} w={130} t="DueSoon" s="≤ 3 days to due" />
    <Box x={580} y={55} w={130} t="Overdue" s="past due" tone="m" />
    <Box x={760} y={55} w={130} t="Settled" s="paid, final" />
    <Ar d="M140 82h57" /><Ar d="M330 82h57" /><Ar d="M520 82h57" /><Ar d="M710 82h47" />
    <Ar d="M265 55 C 265 5 825 5 825 52" label="settle(id) from any unpaid state" lx={545} ly={20} />
  </svg><figcaption>Computed by <code className="dx-c">Lens.statuses</code> (inside eth_call) from the due date and block time. Nothing is stored or pushed by a keeper.</figcaption></figure>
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
    <Ar d="M707 47H538" label="buy(id, amount) + value" lx={622} ly={38} />
    <Ar d="M538 153h169" label="shares" lx={622} ly={144} />
    <Ar d="M362 153H193" label="cost (rounded up) / cancel / close" lx={276} ly={144} />
  </svg><figcaption>The buyer's {TOKEN} is forwarded to the seller in the same transaction; PotKit never keeps market payments. Listed shares cannot be double-sold because they are custodied.</figcaption></figure>
);

/* ---------- content ---------- */
const DOCS: Record<string, Doc> = {
  "/help": {
    path: "/help", kicker: "Help center", title: "Help & Support",
    lede: "Guides, answers, and support for using PotKit. Find your way from creating a receipt to claiming a settlement.",
    next: ["/how-it-works", "How PotKit works"], facts: ["Searchable guides and FAQ", "Contact the builder"],
    secs: [
      { id: "answers", t: "Find an answer", body: <HelpBrowse /> },
      { id: "contact", t: "Still need help?", body: <div className="help-contact"><div><small>PotKit builder</small><h3>Ask the builder directly</h3><p>Questions, bugs or feedback about PotKit? Message the builder on Telegram or email and get a direct reply.</p></div><div className="help-contact-actions"><a className="help-contact-link" href="https://t.me/itsjusttu" target="_blank" rel="noreferrer"><IcoTelegram /> Telegram</a><a className="help-contact-link" href="https://mail.google.com/mail/?view=cm&fs=1&to=levantu170605@gmail.com" target="_blank" rel="noreferrer"><svg viewBox="0 0 24 24" aria-hidden><path d="M3 5h18v14H3zM3 6l9 7 9-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg> Gmail</a></div></div> },
    ],
  },
  "/how-it-works": {
    path: "/how-it-works", kicker: "Guide", title: "How PotKit works",
    lede: `PotKit turns an unpaid invoice into an on-chain receipt, splits it into fixed-supply shares that can be sold for ${TOKEN} today, and pays every holder pro-rata when the debtor settles. One small contract on Portaldot V3, no backend.`,
    next: ["/protocol", "Protocol reference"], facts: ["One contract on Portaldot V3", `Native ${TOKEN}, no stablecoin`, "No backend or database"],
    secs: [
      { id: "overview", t: "Overview", body: <>
        <p>A business that has delivered work often has to wait to be paid.</p>
        <p>PotKit lets the issuer <b>record</b> that receivable as an NFT, <b>lock</b> it so it cannot be moved or sold twice, and <b>fractionalise</b> it into ERC-20 shares.</p>
        <p>Investors buy shares at a discount to face value; when the debtor pays, the money is split among whoever holds the shares at that moment. Every payment is native <b>{TOKEN}</b>.</p>
        <Callout><b>Versions.</b> This page describes PotKit <b>v2.1</b>: exact-amount settlement, depositor-only redeem, a 30-day grace period before anyone is paid out on their behalf, and payouts to contracts that refuse native tokens held as credit. A kit deployed earlier (for example the v1 testnet kit) behaves as v1 in those points. The app reads the version of the kit it is pointed at and shows the matching buttons.</Callout>
        <Callout tone="warn"><b>How it works / Risks:</b> Minted invoice details are issuer self-reported; no oracle, KYC, debtor signature, or off-chain document is checked. Each share is a pro-rata claim on the {TOKEN} pool only if someone settles, not legal ownership of the invoice or a guaranteed return. If the due date passes unpaid, the receipt is marked Overdue, but nothing is automatically recovered or paid: late settlement is still possible and holders wait to claim.</Callout>
        <Lifecycle />
      </> },
      { id: "roles", t: "Roles", body: <>
        <Table head={["Role", "Who", "What they can do on-chain"]} rows={[
          [<b>Issuer / minter</b>, "The PotKit deployer, plus addresses it allow-lists via setMinter", "Mint receipts (kind + short note) to any address."],
          [<b>Depositor</b>, "Whoever locks the receipt", "Sets the terms while locking and receives 100% of the shares. Is the only wallet that can redeem the receipt: before settlement while holding every share, after settlement once every share has been paid out. Once the 30-day grace period after settlement is over, can also pay out holders who have not claimed."],
          [<b>Investor / holder</b>, "Any wallet", `Buys listed shares with ${TOKEN}, lists their own shares, claims their own payout at any time after settlement, and withdraws a payout the contract had to hold as credit.`],
          [<b>Debtor / payer</b>, "Any wallet", `Pays the invoice into PotKit in ${TOKEN}: exactly the face value, no more and no less.`],
          [<b>Verifier / judge</b>, "Anyone, no wallet needed", "Reads backing, terms, status and settlement through the Verify page."],
        ]} />
      </> },
      { id: "mint", t: "1 · Mint a receipt", art: "mint", body: <>
        <p>The issuer calls <C>mint(to, kind, note)</C>.</p>
        <p><C>kind</C> is 0 = Invoice, 1 = Content right, 2 = Equipment. The note is 1–140 bytes, stored on-chain in packed form.</p>
        <p><C>tokenURI(id)</C> returns <C>https://potkit.pro/api/r?id=…</C>. That endpoint has no database: it runs the Lens contract inside <C>eth_call</C> and returns the JSON built from chain state (name, note, kind), escaping the note safely. The app builds the same JSON the same way.</p>
        <Callout>Minting is permissioned: only the issuer or an allow-listed minter can attest a receipt. Anyone can hold and transfer it afterwards.</Callout>
      </> },
      { id: "lock", t: "2 · Lock, set terms & issue shares", art: "lock", body: <>
        <p>The owner calls <C>fractionalize(id, units, faceValue, dueDate)</C> with 1 to 10¹² whole units: no NFT approval needed, one transaction.</p>
        <p>PotKit takes the NFT, records the terms (face value in wei of {TOKEN}, optional future due date) and gives the receipt its ERC-20 share token named <C>PotKit Fraction #id</C> / <C>KIT{"{id}"}</C> (18 decimals), minting <C>units × 10¹⁸</C> to the depositor. The token is an 82-byte forwarder; the balances live in PotKit. A receipt that is redeemed and locked again keeps the same token address.</p>
        <p>Backing is structural: while any shares exist, the NFT stays in PotKit. The depositor, holding <b>every</b> outstanding share (open listings cancelled first), can <C>redeem</C> before settlement to burn them and take the NFT back. Nobody else can redeem the receipt.</p>
        <States />
      </> },
      { id: "trade", t: "3 · List & buy", art: "trade", body: <>
        <p>A holder calls <C>list(id, price, amount)</C>. The shares move into escrow inside PotKit (no approval needed). <C>price</C> is in wei of {TOKEN} per <b>one whole share</b>.</p>
        <p>Buyers call <C>buy(listingId, amount)</C> for any amount up to what remains, sending exactly <C>⌈price × amount / 10¹⁸⌉</C> wei as the transaction value (rounded up, so the seller is never short-changed). The seller is paid in the same transaction. Before settlement the seller can <C>cancel</C> at any time to get the unsold shares back, and a cancelled listing clears its storage, so the seller gets its storage deposit back.</p>
        <Callout>There are no protocol fees. Price discovery is entirely up to sellers: the discount is the difference between the listing price and the face value per share.</Callout>
      </> },
      { id: "settle", t: "4 · Settle", art: "settle", body: <>
        <p>The debtor (or anyone paying on their behalf) calls <C>settle(id)</C> sending <b>exactly</b> the face value in {TOKEN}. Less reverts with <C>underpaid</C>, more with <C>overpaid</C>, so nobody can pay too much by mistake.</p>
        <p>Settlement is final: buying and listing stop, the contract records the settlement time (this starts the 30-day grace period) and the pool is split among the share holders.</p>
      </> },
      { id: "claim", t: "5 · Claim & redeem", art: "claim", body: <>
        <p>Each holder calls <C>claim(id)</C> at any time after settlement. It burns <b>all</b> of the caller's shares and pays their pro-rata part of the pool in {TOKEN}. Cumulative rounding means the payouts always add up to exactly what was paid in.</p>
        <Payout />
        <p><b>Open listings.</b> After settlement <C>cancel(listing)</C> closes a listing: the escrowed shares are burned and their payout goes to the <b>seller</b>. The seller can close their own listing at any time; anyone else only if they are the receipt's depositor and the grace period is over.</p>
        <p><b>Grace period.</b> Whoever signs the transaction that empties a storage slot receives its refundable storage deposit (a rule of the chain, not of PotKit). So that holders and sellers get their own refund, for 30 days after settlement only they can act for themselves. After that the depositor can call <C>claimFor(id, holder)</C> to pay out a holder who has not claimed; the payout always goes to the holder, never to the caller. The grace period is a constant in the code, not an admin setting.</p>
        <p><b>Payouts that cannot be delivered.</b> If a payout transfer fails (for example the holder is a contract that refuses native tokens), the amount is credited to that address inside PotKit instead of blocking everyone else. The address takes it with <C>withdraw(to)</C>.</p>
        <p><b>Redeem.</b> Once every share is paid out, the depositor calls <C>redeem(id)</C> to take the receipt NFT back; its vault storage is cleared (refunding the storage deposit) and it can be tokenised again later. If a holder stays silent, redeem waits until the grace period is over and the depositor has paid that holder out.</p>
      </> },
      { id: "verify", t: "Verify & data", art: "verify", body: <>
        <p>The app's <a className="dx-a" href={app("?tab=verify")}>Verify</a> tab takes a receipt id or a KIT share-token address and checks, from the chain only:</p>
        <ul className="dx-ul"><li>the receipt exists and the NFT is locked in PotKit</li><li>a share token was issued and payment terms are on-chain</li><li>due / overdue status, and whether payment was at least face value</li></ul>
        <p>It produces a VERIFIED / ISSUES FOUND / UNBACKED verdict with a shareable link and works without a wallet.</p>
        <p>There is no backend or database. Lists such as Explore use Lens (<C>rows</C>, <C>settlements</C>, <C>statuses</C>, <C>balances</C>, <C>claimables</C>, <C>listings</C>, max 50 per call), executed inside <C>eth_call</C>; PotKit itself only exposes the raw <C>peek(slots)</C> read.</p>
      </> },
      { id: "costs", t: "Why one contract?", body: <>
        <p>Portaldot V3 (pallet-revive) charges a refundable <b>storage deposit</b>: a deposit for every byte of contract code and for every storage slot a contract writes. The original four Solidity contracts cost ≈ 1,386 {NETWORKS.testnet.token} to deploy at the old deposit level, more than a hackathon participant's 500 {NETWORKS.testnet.token} allowance.</p>
        <p>PotKit is one 4.4 KB contract (4,381 bytes), hand-written in Yul, deployable in one transaction. Everything view-only (status, claimable, metadata JSON) is computed off-chain by Lens. Both networks run the same, cut deposit rates: the Portaldot team cut the testnet deposits to 20% of the previous level on 9 Dec 2026, and the mainnet runtime (spec 3002) already has the same rates. The mainnet column below is an estimate from the testnet measurements, because nothing is deployed on mainnet.</p>
        <CostTable />
        <p>Testnet: {NETWORKS.testnet.costs.basis} Mainnet: {NETWORKS.mainnet.costs.basis} Deposits are refundable when storage is cleared; the gas fee is separate and was not cut.</p>
      </> },
    ],
  },
  "/protocol": {
    path: "/protocol", kicker: "Reference", title: "Protocol reference",
    lede: "Every public function and event of PotKit v2.1, written from the source (contracts/PotKit.yul, ABI in contracts/IPotKit.sol). No external dependencies, no proxies.",
    next: ["/security", "Security model"], facts: ["About 4.4 KB of hand-written Yul", "ERC-721 receipts", "ERC-20 shares", "No proxy"],
    secs: [
      { id: "architecture", t: "Architecture", body: <><Architecture />
        <Table head={["Piece", "Standard", "Role"]} rows={[
          ["PotKit", "ERC-721 + ERC-165 + metadata", `Receipts, custody, terms, native-${TOKEN} settlement and payouts, fixed-price market`],
          ["Share token", "ERC-20 (18 dp)", "One 82-byte forwarder per receipt; identical code everywhere, balances kept in PotKit"],
          ["Lens", "None (never deployed)", "Batch reads + metadata JSON for the UI and api/r, executed inside eth_call"],
        ]} /></> },
      { id: "receipt", t: "Receipts (ERC-721)", body: <>
        <div className="pl-xart dx-sart" aria-hidden><ReceiptArt /></div>
        <p>Name <C>PotKit Receipt</C>, symbol <C>RCPT</C>. Ids start at 1.</p>
        <Fn sig="mint(address to, uint8 kind, string note) → id" who="issuer or minter">kind &lt; 3; note 1–140 bytes. Emits Transfer(0, to, id).</Fn>
        <Fn sig="setMinter(address who, bool allowed)" who="issuer">Allow-list a minter. Emits MinterSet(minter, allowed).</Fn>
        <Fn sig="issuer() → address">The deployer.</Fn>
        <Fn sig="tokenURI(uint256 id) → string"><C>https://potkit.pro/api/r?id=…</C>; the JSON (name “PotKit Receipt #id”, description = note, attribute Kind) is rendered from chain state by <C>Lens.tokenJson</C>.</Fn>
        <Fn sig="balanceOf · ownerOf · approve · getApproved · setApprovalForAll · isApprovedForAll · transferFrom · safeTransferFrom">Standard ERC-721. safeTransferFrom checks onERC721Received for contracts.</Fn>
        <p className="dx-ev"><b>Events</b> Transfer · Approval · ApprovalForAll · MinterSet</p>
      </> },
      { id: "vault", t: "Vault & settlement", body: <>
        <div className="pl-xart dx-sart" aria-hidden><VaultArt /></div>
        <p>Limits: 1 ≤ units ≤ 10¹²; 0 &lt; faceValue &lt; 2⁹⁶ wei; due date 0 (none) or in the future. Status “Due soon” = within 3 days.</p>
        <Fn sig="fractionalize(id, units, faceValue, uint64 dueDate) → token" who="receipt owner">Takes the NFT, records the terms, creates (or reuses) the share token and mints units×10¹⁸ to the caller.</Fn>
        <Fn sig="redeem(id)" who="depositor only">Before settlement: the depositor, holding every outstanding share, gets the NFT back (<C>need all units</C> otherwise). After settlement: once every share is paid out (<C>claim first</C> before that). Anyone else gets <C>not depositor</C>. Clears terms and settlement, bumps the lock cycle (old allowances die).</Fn>
        <Fn sig="settle(id) payable" who="anyone">msg.value must equal faceValue exactly: less reverts <C>underpaid</C>, more <C>overpaid</C>. One time only; the value becomes the pool and the block time is stored as the settlement time (bits 96–127 of the settlement slot, so no extra storage).</Fn>
        <Fn sig="claim(id) → payout" who="share holder">Burns all caller shares; pays pro-rata in {TOKEN} with cumulative rounding. Allowed any time after settlement.</Fn>
        <Fn sig="claimFor(id, holder) → payout" who="holder, or the depositor after the grace period">The same as claim for <C>holder</C>; the payout always goes to the holder. For a holder other than the caller only the receipt's depositor may call it, and only once the grace period after settlement (30 days, a constant in the code) is over: <C>grace</C> before that, <C>not depositor</C> for anyone else. Escrowed shares (the PotKit address) cannot be paid out this way: close the listing instead (<C>escrow</C>).</Fn>
        <Fn sig="withdraw(address to) → amount" who="anyone with a credit">A payout whose transfer failed (a recipient that refuses native tokens) is credited to that address inside PotKit; withdraw sends the caller's whole credit to <C>to</C> (<C>no credit</C> if there is none).</Fn>
        <Fn sig="peek(uint256[] slots) → uint256[]">Raw storage reads (layout documented in PotKit.yul). Lens builds rows, settlements, statuses, balances, claimables and listings from it.</Fn>
        <p className="dx-ev"><b>Events</b> Activity(id, actor, kind, a, b, c): 1 lock(units, face, due) · 2 redeem · 4 settle(amount) · 5 claim(shares, payout, paid to) · 6 list(lid, price, amount) · 7 buy(lid, amount, cost) · 8 cancel(lid, units, 1 if closed after settlement) · 9 withdraw(amount, to), with id 0</p>
      </> },
      { id: "fraction", t: "Share tokens (ERC-20)", body: <>
        <p>Each receipt's share token is an 82-byte contract with the same code for every receipt (Portaldot stores that code once). Any call to it is forwarded to PotKit with the original caller appended; when PotKit itself calls the token it emits the standard <C>Transfer</C> / <C>Approval</C> event from the token's address. <C>name</C>, <C>symbol</C>, <C>decimals</C> (18), <C>totalSupply</C> (claimed shares are burned), <C>balanceOf</C>, <C>allowance</C>, <C>transfer</C>, <C>approve</C>, <C>transferFrom</C> behave as usual; an allowance of <C>type(uint256).max</C> is unlimited.</p>
        <p className="dx-ev"><b>Events</b> Transfer · Approval</p>
      </> },
      { id: "market", t: "Market", body: <>
        <div className="pl-xart dx-sart" aria-hidden><MarketArt /></div>
        <Fn sig="list(id, price, amount) → listingId" who="share holder">Receipt locked and not settled; 0 &lt; price &lt; 2⁹⁶ wei per whole share; 0 &lt; amount &lt; 2¹²⁸. Escrows the shares.</Fn>
        <Fn sig="buy(listingId, amount) payable → cost" who="anyone but the seller">amount ≤ remaining; not settled; msg.value must equal ⌈price × amount / 10¹⁸⌉. Pays the seller, delivers the shares.</Fn>
        <Fn sig="cancel(listingId)" who="seller; the depositor after the grace period">Before settlement: the seller takes the unsold shares back. After settlement the listing is closed: the escrowed shares are burned and their payout goes to the seller. The seller can do it at any time; anyone else only as the receipt's depositor once the grace period is over. When the seller closes their own listing, both of its storage slots are cleared and the seller gets the deposit back.</Fn>
        <Fn sig="Lens.listings(kit, start, limit ≤ 50) · Lens.listingCount(kit)">Views (eth_call). Listing ids start at 0.</Fn>
      </> },
      { id: "errors", t: "Revert reasons", body: <>
        <p>To save code deposit, PotKit reverts with a one-letter <C>Error(string)</C> code; <C>REASON_CODES</C> in the generated artifacts maps each letter to the reason below, and the app shows the readable text.</p>
        <Table head={["Reason", "Where", "Meaning"]} rows={[
          [<><C>not minter</C> / <C>not issuer</C></>, "mint / setMinter", "Caller is neither issuer nor minter / not the issuer"],
          [<C>note length</C>, "mint", "Empty or > 140 bytes"],
          [<C>from</C>, "fractionalize / transfers", "Caller does not own the receipt (or it is locked)"],
          [<C>need all units</C>, "redeem", "Caller does not hold every outstanding share"],
          [<><C>claim first</C> / <C>not depositor</C></>, "redeem after settle", "Shares still unpaid / only the depositor redeems"],
          [<><C>underpaid</C> / <C>overpaid</C></>, "settle", "msg.value below / above the face value (it must be exact)"],
          [<C>grace</C>, "claimFor / cancel", "The grace period after settlement is not over, so only the holder (or the seller) can act"],
          [<C>escrow</C>, "claimFor", "Escrowed shares are paid out by closing the listing"],
          [<C>no credit</C>, "withdraw", "Nothing is held for this address"],
          [<C>recipient</C>, "transfers", "Receipts and shares cannot be sent to the PotKit address itself"],
          [<><C>closed</C> / <C>not seller</C> / <C>own listing</C></>, "cancel / buy", "Listing already closed / caller is not the seller / a seller cannot buy their own listing"],
          [<C>value</C>, "buy", "msg.value is not exactly the cost"],
          [<C>settled</C>, "list / buy / settle", "Invoice already paid"],
          [<C>not locked</C>, "settle / list / redeem", "Receipt is not locked into shares"],
        ]} />
      </> },
    ],
  },
  "/security": {
    path: "/security", kicker: "Security", title: "Security model",
    lede: IS_TESTNET ? "What the contract enforces, how value moves, and what PotKit does not protect against. This is a hackathon build: it runs on the testnet and is not deployed to mainnet." : "What the contract enforces, how value moves, and what PotKit does not protect against. This is an unaudited build: on mainnet it moves real funds.",
    next: ["/how-it-works", "How it works"], facts: ["Not audited", IS_TESTNET ? "Testnet only" : "Real funds", "No admin function over funds"],
    secs: [
      { id: "status", t: "Status & scope", body: <>
        {IS_TESTNET
          ? <Callout tone="warn"><b>Not audited. Testnet only.</b> PotKit runs on Portaldot V3 testnet with test {NETWORKS.testnet.token}; nothing is deployed to mainnet. Do not use with real value.</Callout>
          : <Callout tone="warn"><b>Not audited. Real funds.</b> This build is pointed at Portaldot mainnet, where {TOKEN} has real value. The contract has not been audited by anyone else and cannot be changed after deployment: use only an amount you can afford to lose.</Callout>}
        <p>One hand-written Yul contract (about 4.4 KB compiled), no external dependencies, no proxies and no upgrade path. Hand-written Yul has none of Solidity's automatic checks, so every bound is explicit in the code and covered by tests.</p>
        <p>There is <b>no owner, no pause and no admin function over funds</b>; the issuer can only manage minters.</p>
      </> },
      { id: "access", t: "Access control", body: <>
        <Table head={["Action", "Allowed caller", "Enforced by"]} rows={[
          ["Mint receipt", "Issuer or allow-listed minter", <C>"not minter"</C>],
          ["Manage minters", "Issuer", <C>"not issuer"</C>],
          ["Lock receipt + set terms", "NFT owner (no approval needed)", <C>"from"</C>],
          ["Settle", `Anyone, exactly the face value in ${TOKEN}`, <C>"underpaid" / "overpaid"</C>],
          ["Redeem NFT before settle", "Depositor holding 100% of the shares", <C>"not depositor" / "need all units"</C>],
          ["Redeem NFT after settle", "Depositor, every share paid out", <C>"claim first" / "not depositor"</C>],
          ["Claim a payout", "The holder, any time after settlement", <C>"not settled" / "no shares"</C>],
          ["Pay out another holder", "Depositor only, after the 30-day grace period", <C>"not depositor" / "grace"</C>],
          ["Take a held payout", "The address it is credited to", <C>"no credit"</C>],
          ["Move a locked receipt", "Nobody", <C>"auth"</C>],
          ["Cancel / close a listing", "Seller any time; after settlement also the depositor, once the grace period is over", <C>"not seller" / "grace"</C>],
        ]} />
      </> },
      { id: "reentrancy", t: "Reentrancy & ordering", body: <>
        <p>{TOKEN} is only sent in <C>claim</C> / <C>claimFor</C> (to the holder), <C>cancel</C> after settlement (to the seller), <C>withdraw</C> (to the chosen address) and <C>buy</C> (to the seller), and in every case <b>last</b>, after every storage update (checks-effects-interactions). A re-entering call sees the final state: a second claim finds no shares, a second buy finds the reduced remaining amount.</p>
        <p>A payout transfer that fails does not revert the call: the amount is credited to the recipient and taken with <C>withdraw</C>, so one contract that refuses native tokens cannot block the payouts of the other holders.</p>
        <p>The only other external calls are to PotKit's own share tokens (to emit events) and the ERC-721 receiver check in <C>safeTransferFrom</C>, after the transfer is recorded.</p>
        <p>Share tokens cannot be spoofed: a token only emits events when PotKit calls it; any other caller is forwarded to PotKit with its real address appended.</p>
      </> },
      { id: "escrow", t: "Backing & escrow", body: <>
        <Escrow />
        <ul className="dx-ul">
          <li>The receipt NFT cannot leave PotKit while any unclaimed shares exist.</li>
          <li>Listed shares are held by PotKit, so a listing can never point at shares the seller has moved.</li>
          <li>Buying and listing are blocked after settlement, so nobody can buy a share that is already a claim ticket.</li>
          <li>Share tokens and receipts cannot be sent to the PotKit address, so they cannot get stuck in the contract.</li>
          <li>Sellers cannot buy their own listing.</li>
        </ul>
      </> },
      { id: "math", t: "Rounding & dust", body: <>
        <ul className="dx-ul">
          <li><b>Market cost rounds up</b> (<C>(price × amount + 10¹⁸ − 1) / 10¹⁸</C>): the seller is never short-changed, and the buyer must send exactly that amount.</li>
          <li><b>Payouts use cumulative rounding</b>, so the sum paid equals what was received exactly, in any claim order. Settlement takes exactly the face value, so there is no overpayment to split.</li>
          <li>Field sizes are range-checked on entry (face value and price &lt; 2⁹⁶, amounts &lt; 2¹²⁸, units ≤ 10¹²) so packed storage never overflows.</li>
        </ul>
      </> },
      { id: "trust", t: "Trust assumptions", body: <>
        <Callout tone="warn">PotKit proves what happened <b>on-chain</b>. It cannot prove that the off-chain invoice is real, or that the debtor will pay.</Callout>
        <ul className="dx-ul">
          <li><b>Issuer truth.</b> A receipt is an attestation by the issuer/minter. The contract checks who minted it, not whether the invoice exists.</li>
          <li><b>Debtor willingness.</b> Nothing forces payment. “Overdue” is a computed status with no penalty, collateral or liquidation.</li>
          <li><b>No oracle.</b> No price feed or off-chain data; face value and due date are whatever the depositor set.</li>
          <li><b>Pricing.</b> Market prices are set by sellers; there is no check against face value.</li>
          <li><b>Depositor after the grace period.</b> Thirty days after settlement the depositor can pay out holders who have not claimed, and by doing so receives the storage-deposit refunds of those holders' emptied share slots (a rule of the chain). The holders' payouts are never reduced. It also means redeem can wait for a silent holder until the grace period is over.</li>
          <li><b>Issuer key.</b> The issuer can add minters; a compromised issuer key could mint misleading receipts (it cannot touch locked receipts or funds).</li>
          <li><b>Metadata endpoint.</b> tokenURI points at potkit.pro; the JSON there is derived from chain state, and the app and Verify read the chain directly.</li>
          <li><b>Privacy.</b> Notes and all activity are public on-chain.</li>
        </ul>
      </> },
      { id: "credit", t: "Credit risk and the due date", body: <>
        <Callout tone="warn"><b>Nobody guarantees that a debtor pays.</b> Payment is a credit risk on the issuer and the debtor, and buyers should price it as one.</Callout>
        <ul className="dx-ul">
          <li><b>Buying after the due date.</b> The contract does not read the due date when someone buys, so it still accepts a purchase on an overdue, unpaid invoice. This app hides Buy on overdue listings; that is an app rule, not a contract rule.</li>
          <li><b>Exact payment.</b> Settlement takes exactly the face value: less or more reverts, so an overpayment cannot happen. The pay page shows the exact amount.</li>
          <li><b>Who paid.</b> Receipts paid from the issuer's own wallet are marked on Explore and Verify. It is a hint, not a fraud check: an issuer can pay from a second wallet, and the contract does not know who the real debtor is.</li>
        </ul>
        <p>Planned for a next version, not built: an optional debtor acknowledge and dispute, and buying that reverts after the due date.</p>
      </> },
      { id: "tests", t: "Tests", body: <>
        <p><C>npm test</C> runs the automated tests on a local chain:</p>
        <ul className="dx-ul">
          <li>ERC-721 behaviour (approvals, operators, safe transfers to receiver contracts), bad mints, minters, lossless notes and JSON escaping</li>
          <li>Locking with terms, the 82-byte share tokens (identical code, no spoofed events), ERC-20 transfer / approve / transferFrom, redeem (depositor only) and re-lock</li>
          <li>Native-{TOKEN} settlement for the exact face value (±1 wei refused), multi-holder pro-rata claims with exact pool emptying, <C>claimFor</C> with the 30-day grace period (a minute before and after its end, for every kind of caller), credited payouts to contracts that refuse {TOKEN} and <C>withdraw</C>, the status lifecycle</li>
          <li>Market escrow, exact-value buys, rounding, cancel and close after settlement, cleared listing slots; network-switching, network-config and faucet tests for the app</li>
        </ul>
        <p>On top, <C>scripts/measure.mjs</C> runs the whole demo flow on the real Portaldot RPC inside <C>eth_call</C> / <C>eth_estimateGas</C>, and the v2.1 behaviour was run on the Portaldot testnet on 26–28 Nov 2026 (the transaction hashes are in DEVLOG.md). Ganache does not charge storage deposits, so the deposit refunds are only evidenced on the testnet. Tests are not a substitute for an audit or formal verification.</p>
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
