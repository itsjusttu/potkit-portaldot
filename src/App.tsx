import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Address } from "viem";
import { DEFAULTS } from "./config";
import { appShareUrl, homeUrl, isAppHost, kitQuery } from "./routes";
import { WalletButton, WalletModal } from "./WalletUi";
import { TxStatus } from "./TxStatus";
import { isPortaldot, selected } from "./lib/wallets";
import { portaldotAccount, USE_EVM } from "./lib/portaldotWallet";
import { NATIVE_TO_ETH, potAccountOf, potBalances } from "./lib/nodeRpc";
import { PortaldotCard, SignDialog, type Pot } from "./PortaldotUi";
import { unknownSenders, withSenders } from "./lib/localLog";
import { useWalletStatus } from "./hooks/useWalletStatus";
import { useTx } from "./hooks/useTx";
import { Addr, Drawer, Empty, GasTip, Ico, Toasts, toast } from "./AppUi";
import { FaucetButton } from "./Faucet";
import { FundWithIBridge } from "./IBridge";
import { Support } from "./Support";
import {
  addr, CONSOLE, explain, fmt, GUIDE, KINDS, kitAddrs, loadBalances, loadClaimables, loadEvents, txSender,
  loadListings, loadRows, loadRowsById, walletInvoiceIds, stateInvoiceIds, onTx, nativeBalance, ENV_FROM_BLOCK, isNoCode, NATIVE, NO_CODE, PAY_SYMBOL, receiptCount, type DeployStep, portaldot, settle, short, switchToPortaldot, units, type Addrs, type ChainEvent, type Listing, type Row,
} from "./lib/chain";
import { fmtShares } from "./lib/shares";
import { mergeRows, neededIds, nextOlder } from "./lib/rowset";
import { isTrustedKit, NOT_OFFICIAL } from "./lib/kit";
import { issuedSupply, TABS, type Ctx, type Log, type Tab } from "./tabs/ctx";
import { SettleBadge, Term } from "./tabs/shared";
import { QuickVerify } from "./tabs/QuickVerify";
import { IS_TESTNET, NETWORK, TOKEN } from "./lib/network";
const Dashboard = lazy(() => import("./tabs/Dashboard").then((m) => ({ default: m.Dashboard })));
const Issue = lazy(() => import("./tabs/Issue").then((m) => ({ default: m.Issue })));
const Trade = lazy(() => import("./tabs/Trade").then((m) => ({ default: m.Trade })));
const Portfolio = lazy(() => import("./tabs/Portfolio").then((m) => ({ default: m.Portfolio })));
const Explore = lazy(() => import("./tabs/Explore").then((m) => ({ default: m.Explore })));
const Verify = lazy(() => import("./tabs/Verify").then((m) => ({ default: m.Verify })));
const History = lazy(() => import("./tabs/History").then((m) => ({ default: m.History })));
const Profile = lazy(() => import("./tabs/Profile").then((m) => ({ default: m.Profile })));
const Pay = lazy(() => import("./tabs/Pay").then((m) => ({ default: m.Pay })));

/* app text faces: one sans for content, mono for addresses, hashes and figures; the fallbacks stay readable */
if (typeof document !== "undefined" && !document.getElementById("pl-fonts")) {
  const l = document.createElement("link");
  l.id = "pl-fonts"; l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600&family=IBM+Plex+Mono:wght@400&display=swap";
  document.head.appendChild(l);
}
const ALIAS: Record<string, Tab> = { desk: "issue", market: "trade", board: "explore", log: "history", activity: "history" };
const ALL: Tab[] = [...TABS, "profile", "pay"];
const protocolPage = (path: string) => isAppHost() ? `${window.location.protocol}//${window.location.hostname.slice(4)}${path}` : path;
function initialTab(): Tab {
  const t = (new URLSearchParams(location.search).get("tab") ?? "").toLowerCase();
  if ((ALL as string[]).includes(t)) return t as Tab;
  if (ALIAS[t]) return ALIAS[t]!;
  return /^\/profile\/0x[0-9a-fA-F]{40}\/?$/.test(location.pathname) ? "profile" : "dashboard";
}
function initialParams(): Record<string, string> {
  const params = Object.fromEntries([...new URLSearchParams(location.search)].filter(([k]) => !TAB_KEEP.includes(k) && k !== "tab"));
  const profilePath = location.pathname.match(/^\/profile\/(0x[0-9a-fA-F]{40})\/?$/);
  if (profilePath) params.profile = profilePath[1]!;
  return params;
}
// v7: the minimal PotKit (no receipt NFT or share token); an address saved by an older build has another ABI
const STORE = "potkit.v7";
const TAB_KEEP = ["kit", "receipt", "vault", "usd", "market"];
// Saved-deployment keys. `.block` = first block of our own deploy (event scan start),
// `.fp` = fingerprint of the .env defaults this storage belongs to.
const SAVED_KEYS = [STORE, `${STORE}.block`];
const ENV_FP = [DEFAULTS.kit, ENV_FROM_BLOCK].map((x) => x.trim().toLowerCase()).join("|");
export function clearSavedDeployment() { SAVED_KEYS.forEach((k) => localStorage.removeItem(k)); }
/** When the baked-in .env deployment changes (you redeployed), stale browser-saved addresses must not win. */
(function syncEnvFingerprint() {
  try {
    const prev = localStorage.getItem(`${STORE}.fp`);
    const envSet = ENV_FP.replace(/\|/g, "") !== "";
    if ((prev !== null && prev !== ENV_FP) || (prev === null && envSet)) clearSavedDeployment();
    localStorage.setItem(`${STORE}.fp`, ENV_FP);
  } catch { /* storage unavailable */ }
})();
/** Where the event scan of `kit` starts: its deploy block if this browser or this build knows it. A block saved for one
 *  contract must not be used for another, or that one's older history would be skipped. */
function deployBlock(kit: Address): bigint | undefined {
  const same = (x: string) => x.trim().toLowerCase() === kit.toLowerCase();
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}") as { vault?: string };
    const b = localStorage.getItem(`${STORE}.block`) ?? "";
    if (same(saved.vault ?? "") && /^\d+$/.test(b)) return BigInt(b);
  } catch { /* storage unavailable */ }
  if (same(DEFAULTS.kit) && /^\d+$/.test(ENV_FROM_BLOCK)) return BigInt(ENV_FROM_BLOCK);
  if (same(NETWORK.kit) && NETWORK.kitBlock) return BigInt(NETWORK.kitBlock);
  return undefined;
}

/** The contract this browser deployed itself (Issue → Deploy), "" when there is none. */
const ownKit = () => { try { return (JSON.parse(localStorage.getItem(STORE) ?? "{}") as { vault?: string } | null)?.vault ?? ""; } catch { return ""; } };
/** The address to send people to when a link opened some other contract. */
const OFFICIAL_KIT = addr(DEFAULTS.kit) || addr(NETWORK.kit);

function initialAddrs(): { a: Addrs | null; shared: boolean } {
  const q = new URLSearchParams(window.location.search);
  // ?kit=0x… (older links: ?vault= / ?receipt= — all the same contract now)
  const fromUrl = addr(q.get("kit") ?? "") || addr(q.get("vault") ?? "") || addr(q.get("receipt") ?? "");
  if (fromUrl) return { a: kitAddrs(fromUrl), shared: true };
  // links to the official contract do not name it, so an address without one must open that contract, whatever this browser saved
  const official = addr(DEFAULTS.kit);
  if (official) return { a: kitAddrs(official), shared: true };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    const k = addr(saved.vault ?? "");
    if (k) return { a: kitAddrs(k), shared: false };
  } catch { /* ignore corrupt storage */ }
  return { a: null, shared: false };
}

const TITLES: Record<Tab, [string, string]> = {
  dashboard: ["Dashboard", "Invoices, market activity and quick actions."],
  issue: ["Issue", "Turn an unpaid invoice into tradeable shares in three steps."],
  trade: ["Trade", `Buy discounted claims or sell your shares for ${TOKEN}.`],
  portfolio: ["Portfolio", "Your shares, value at settlement and payouts to claim."],
  explore: ["Explore", "Every invoice and listing on this deployment."],
  verify: ["Verify", "A shareable proof of an invoice's terms and settlement."],
  history: ["History", "Your transactions, from on-chain events."],
  profile: ["Profile", "Your wallet, balances and activity."],
  pay: ["Pay invoice", `Review one invoice, acknowledge it and pay it in ${TOKEN}.`],
};
const TAB_PATHS: Record<Tab, string> = {
  dashboard: "M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z",
  issue: "M12 4v16M4 12h16", trade: "M7 7h12l-3-3M17 17H5l3 3", portfolio: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  explore: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4", verify: "M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6zM8.5 12l2.5 2.5 4.5-5",
  history: "M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 2.5-6M3 4v4h4", pay: "M4 7h16v11H4zM4 11h16M8 15h3", profile: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
};
const TabIco = ({ t }: { t: Tab }) => <svg className="ico" width="18" height="18" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"><path d={TAB_PATHS[t]} /></svg>;

export function App() {
  const init = useMemo(initialAddrs, []);
  const [addrs, setAddrsState] = useState<Addrs | null>(init.a);
  const [shared, setShared] = useState(init.shared);
  const [tab, setTabState] = useState<Tab>(initialTab);
  const [supportOpen, setSupportOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [qvOpen, setQvOpen] = useState(false);
  useEffect(() => {
    if (!helpOpen) return;
    const close = (e: Event) => { if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return; if (e.type === "pointerdown" && (e.target as Element).closest?.(".top-help")) return; setHelpOpen(false); };
    window.addEventListener("pointerdown", close); window.addEventListener("keydown", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", close); };
  }, [helpOpen]);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sideSmall, setSideSmall] = useState(() => { try { return localStorage.getItem("potkit.side") === "small"; } catch { return false; } });
  const toggleSide = () => setSideSmall((v) => { try { localStorage.setItem("potkit.side", v ? "full" : "small"); } catch { /* storage blocked */ } return !v; });
  useEffect(() => {
    if (!mobileNavOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setMobileNavOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [mobileNavOpen]);
  const [params, setParams] = useState<Record<string, string>>(initialParams);
  const setTab = (t: Tab, p: Record<string, string> = {}) => {
    setTabState(t); setParams(p); setMobileNavOpen(false);
    const q = new URLSearchParams(location.search);
    [...q.keys()].filter((k) => !TAB_KEEP.includes(k)).forEach((k) => q.delete(k));
    if (t !== "issue") q.set("tab", t);
    Object.entries(p).forEach(([k, v]) => q.set(k, v));
    const path = /^\/profile\/0x[0-9a-fA-F]{40}\/?$/.test(location.pathname) ? (isAppHost() ? "/" : "/app") : location.pathname;
    const next = `${path}${q.toString() ? `?${q}` : ""}`;
    if (`${location.pathname}${location.search}` !== next) history.pushState(null, "", next);
    window.scrollTo({ top: 0 });
  };
  useEffect(() => {
    const restoreRoute = () => { setTabState(initialTab()); setParams(initialParams()); setMobileNavOpen(false); };
    window.addEventListener("popstate", restoreRoute);
    return () => window.removeEventListener("popstate", restoreRoute);
  }, []);
  const wallet = useWalletStatus();
  const { account, chainOk, wallets, tick: provTick } = wallet;
  const restoring = wallet.restoring; // Privy is restoring the last wallet after a reload
  const [notice, setNotice] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [held, setHeld] = useState<Map<number, bigint>>(new Map());
  const [claims, setClaims] = useState<Map<number, bigint>>(new Map());
  // settlement and market payments are native tPOT; the market is the PotKit contract itself
  const usd: Address | "" = addrs ? NATIVE : "";
  const market: Address | "" = addrs?.vault ?? "";
  // a link can open any contract with PotKit's code, and such a contract can be deployed with an invented history (src/lib/kit.ts)
  const kitOk = !addrs || isTrustedKit(addrs.vault, { recorded: NETWORK.kit, built: DEFAULTS.kit, own: ownKit() });
  const [native, setNative] = useState<bigint | null>(null);
  const [nativeLoading, setNativeLoading] = useState(false);
  const [nativeError, setNativeError] = useState(false);
  const nativeRequest = useRef(0);
  // Portaldot Wallet: what its account holds on the node (`native` above stays what it can spend)
  const [pot, setPot] = useState<Pot | null>(null);
  const substrate = Boolean(account) && isPortaldot();
  const [listings, setListings] = useState<Listing[]>([]);
  const [events, setEvents] = useState<ChainEvent[]>([]);
  const [eventsOk, setEventsOk] = useState(true);
  const [loading, setLoading] = useState(Boolean(init.a));
  const [total, setTotal] = useState(0);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [payFor, setPayFor] = useState<number | null>(null);
  const [log, setLog] = useState<Log[]>(() => { try { return JSON.parse(localStorage.getItem(`${STORE}.log`) ?? "[]"); } catch { return []; } });

  const setAddrs = (a: Addrs | null) => { setAddrsState(a); setShared(false); if (a) localStorage.setItem(STORE, JSON.stringify(a)); else localStorage.removeItem(STORE); };
  const note = (action: string, detail: string, hash?: `0x${string}`) =>
    setLog((l) => { const next = [{ at: new Date().toISOString(), action, detail, hash, ...(account ? { from: account } : {}) }, ...l].slice(0, 100); localStorage.setItem(`${STORE}.log`, JSON.stringify(next)); return next; });
  // older rows have no wallet: ask the chain who sent them, once History is open
  useEffect(() => {
    if (tab !== "history") return;
    const hashes = unknownSenders(log);
    if (!hashes.length) return;
    let stale = false;
    void Promise.all(hashes.map(async (h) => [h, await txSender(h as `0x${string}`)] as const)).then((all) => {
      const found = new Map(all.flatMap(([h, from]) => (from ? [[h, from] as const] : [])));
      if (stale || !found.size) return;
      setLog((l) => { const next = withSenders(l, found); if (next !== l) localStorage.setItem(`${STORE}.log`, JSON.stringify(next)); return next; });
    });
    return () => { stale = true; };
  }, [tab, log]);

  // Read native gas balance independently from the contract/indexing refresh.
  // This still works on Profile when no PotKit address has been configured.
  const refreshNative = useCallback(async () => {
    const request = ++nativeRequest.current;
    if (!account) { setNative(null); setNativeLoading(false); setNativeError(false); return; }
    setNativeLoading(true); setNativeError(false);
    try {
      let value: bigint, held: Pot | null = null;
      if (isPortaldot()) {
        // read from the node: the EVM RPC would show the padded address for an account that is not on chain yet
        const who = portaldotAccount();
        if (who?.h160 !== account) return;
        held = potBalances(await potAccountOf(who.ss58));
        value = held.spendable * NATIVE_TO_ETH;
      } else value = await nativeBalance(account);
      if (request === nativeRequest.current) { setNative(value); setPot(held); }
    } catch {
      if (request === nativeRequest.current) { setNative(null); setPot(null); setNativeError(true); }
    } finally {
      if (request === nativeRequest.current) setNativeLoading(false);
    }
  }, [account]);
  useEffect(() => {
    setPot(null);
    void refreshNative();
    return () => { nativeRequest.current++; };
  }, [refreshNative, provTick]);
  // a Portaldot Wallet account is also funded and spent outside the app (node console), and a failed transaction costs a fee
  useEffect(() => {
    if (!substrate) return;
    const again = () => void refreshNative();
    window.addEventListener("focus", again);
    const off = onTx((e) => { if (e.state === "failed") again(); });
    return () => { window.removeEventListener("focus", again); off(); };
  }, [substrate, refreshNative]);

  // ---- chain reads ----
  const refreshSeq = useRef(0); // only the newest refresh may write state (account switch / rapid actions)
  const rowsRef = useRef<Row[]>([]); rowsRef.current = rows;
  const rowsKit = useRef(""); // the contract `rows` were read from
  const latest = useRef({ addrs, account }); latest.current = { addrs, account };
  const reading = useRef<Promise<void>>(Promise.resolve());
  const readAll = useCallback(async () => {
    if (!addrs) { ++refreshSeq.current; setLoading(false); setRows([]); setHeld(new Map()); setClaims(new Map()); setListings([]); setEvents([]); setTotal(0); setNotice(""); return; }
    setNotice("");
    const seq = ++refreshSeq.current;
    const stale = () => seq !== refreshSeq.current;
    try {
      const kit = addrs.vault, from = deployBlock(kit);
      if (rowsKit.current !== kit) { rowsKit.current = kit; rowsRef.current = []; setRows([]); setHeld(new Map()); setClaims(new Map()); }
      const kept = rowsRef.current.map((x) => x.id); // whatever was loaded before is read again
      const [newest, count] = await Promise.all([loadRows(kit, 0, 20, from), receiptCount(kit).catch(() => null)]);
      if (stale()) return;
      setRows((have) => mergeRows(have, newest)); setTotal(count ?? newest.length);
      // the newest page is not enough: also what this wallet is involved in and what is for sale, however old
      const [ls, mine] = await Promise.all([
        loadListings(kit, from).catch(() => [] as Listing[]),
        // Portaldot Wallet: its purchases are in no event log, so what it holds is read from storage; a failed read is shown, not hidden
        !account ? Promise.resolve([] as number[]) : isPortaldot() ? stateInvoiceIds(kit, account) : walletInvoiceIds(kit, account, from).catch(() => [] as number[]),
      ]);
      const have = new Set(newest.map((x) => x.id));
      const older = await loadRowsById(kit, [...kept, ...neededIds(mine, ls, account)].filter((id) => !have.has(id)), from);
      const r = mergeRows(newest, older);
      const [bal, cl] = account ? await Promise.all([loadBalances(kit, account, r), loadClaimables(kit, account, r)]) : [new Map<number, bigint>(), new Map<number, bigint>()];
      if (stale()) return;
      setRows(r); setHeld(bal); setClaims(cl); setListings(ls); setLoading(false);
      if (account) void refreshNative();
      setEventsLoading(true);
      const ev = await loadEvents(addrs, from).catch(() => ({ events: [] as ChainEvent[], ok: false }));
      if (stale()) return;
      setEvents(ev.events); setEventsOk(ev.ok); setEventsLoading(false);
    } catch (e) {
      if (stale()) return;
      setLoading(false); setEventsLoading(false);
      setNotice(isNoCode(e) ? NO_CODE : `Could not read Portaldot: ${explain(e)}`);
    }
  }, [addrs, account, refreshNative]);
  const refresh = useCallback(() => (reading.current = readAll()), [readAll]);
  /** Adds single invoices to the loaded ones and returns those that exist. Waits for a refresh in progress, and starts over if
   *  the wallet, the contract or the rows were read again meanwhile. */
  const addRows = useCallback(async (ids: number[]): Promise<Row[]> => {
    for (;;) {
      await reading.current;
      const seq = refreshSeq.current, { addrs: a, account: who } = latest.current;
      if (!a) return [];
      const more = await loadRowsById(a.vault, ids, deployBlock(a.vault));
      const [b, cl] = who ? await Promise.all([loadBalances(a.vault, who, more), loadClaimables(a.vault, who, more)]) : [new Map<number, bigint>(), new Map<number, bigint>()];
      if (seq !== refreshSeq.current) continue;
      setRows((have) => mergeRows(have, more)); setHeld((m) => new Map([...m, ...b])); setClaims((m) => new Map([...m, ...cl]));
      return more;
    }
  }, []);
  const loadOlder = () => void addRows(nextOlder(total, rows.map((r) => r.id)))
    .catch((e) => toast({ kind: "err", title: "Could not load older invoices", detail: explain(e) }));
  /** true once invoice `id` is loaded, false when this contract has no such invoice */
  const ensureRow = useCallback(async (id: number) => rowsRef.current.some((r) => r.id === id) || (await addRows([id])).length > 0, [addRows]);
  const saveStep = (st: DeployStep) => {
    localStorage.setItem(`${STORE}.block`, st.block.toString());
    setAddrs(kitAddrs(st.address));
    note("PotKit deployed", `${short(st.address)} · block ${st.block}`, st.hash);
  };
  const resetDeployment = () => {
    clearSavedDeployment();
    const k = addr(DEFAULTS.kit);
    setAddrsState(k ? kitAddrs(k) : null); setShared(Boolean(k));
    setRows([]); setListings([]); setEvents([]);
    toast({ kind: "ok", title: "Saved deployment cleared", detail: k ? "Using the deployment baked into this build." : "Deploy a fresh PotKit contract on the Issue tab." });
  };
  useEffect(() => { void refresh(); }, [refresh]);

  const { busy, phase, needGas, setNeedGas, run } = useTx(refresh);
  useEffect(() => { setNeedGas(false); }, [account, setNeedGas]); // the gas warning belongs to the wallet that failed
  const connectWallet = wallet.open;
  const disconnect = async () => { await wallet.disconnect(); if (tab === "profile") setTab("issue"); };
  const copyAddr = () => (navigator.clipboard?.writeText(account) ?? Promise.reject()).catch(() => toast({ kind: "err", title: "Copy failed", detail: account }));
  const switchNet = () => void run("net", async () => { await switchToPortaldot(); await wallet.recheckChain(); });
  const ready = () => { if (!account) throw new Error("Connect your wallet first."); if (!chainOk) throw new Error("Switch your wallet to Portaldot V3 first."); return account; };
  const readyToPay = () => { if (!kitOk) throw new Error(NOT_OFFICIAL); return ready(); };
  const gated = wallet.status === "wrong-network";
  const shareLink = (query = "") => addrs ? appShareUrl(kitQuery(addrs.vault, query)) : "";
  const usdRaw = native ?? 0n;
  const usdBal = native === null ? "" : `${fmt(native, 18)} ${PAY_SYMBOL}`;
  const openPay = (id: number) => setPayFor(id);

  const c: Ctx = {
    account, chainOk, gated, busy, phase, addrs, setAddrs, shared, usd, market, rows, held, claims, listings, events, eventsLoading, loading, eventsOk, total, loadOlder, ensureRow, kitOk, readyToPay, saveStep, resetDeployment,
    usdBal, usdRaw, native, nativeLoading, nativeError, log, note, run, ready, refresh, setTab, connect: connectWallet, shareLink,
    walletName: selected()?.name ?? "Wallet", openPay, param: (k) => params[k] ?? "", switchNetwork: switchNet, evmOnly: substrate ? USE_EVM : "", pot,
  };

  const payRow = rows.find((r) => r.id === payFor);
  // settle() takes exactly the face value: the amount is fixed by the terms, never typed
  const payBlock = !payRow ? "" : payRow.redeemed ? "The issuer removed this invoice, so it cannot be paid." : payRow.settle.settled ? "This invoice is already paid." : !kitOk ? NOT_OFFICIAL : "";

  const publicProfile = tab === "profile" && /^0x[0-9a-fA-F]{40}$/.test(params.profile ?? "");
  const needsWallet = tab !== "dashboard" && tab !== "issue" && tab !== "trade" && tab !== "explore" && tab !== "verify" && tab !== "pay" && !publicProfile;
  return (
    <div className={`shell ${sideSmall ? "side-collapsed" : ""}`} data-phase={phase} data-wallet={wallet.status}>
      {mobileNavOpen && <button type="button" className="mobile-nav-backdrop" aria-label="Close sections" onClick={() => setMobileNavOpen(false)} />}
      <aside className={`side ${mobileNavOpen ? "mobile-open" : ""}`}>
        <div className="side-mobile-head"><span>All sections</span><button type="button" onClick={() => setMobileNavOpen(false)} aria-label="Close navigation"><Ico n="x" /></button></div>
        <a className="side-brand" href={homeUrl()} aria-label="PotKit home">
          <img src="/potkit-p-circle-black.svg" alt="" width={34} height={34} aria-hidden />
          <span><b>Pot<span className="grad">Kit</span></b><small>Invoice protocol</small></span>
        </a>
        <button type="button" className="side-collapse" aria-pressed={sideSmall} aria-label={sideSmall ? "Expand sidebar" : "Collapse sidebar"} title={sideSmall ? "Expand sidebar" : "Collapse sidebar"} onClick={toggleSide}><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M9 4.5v15" /></svg></button>
        <button className="side-new" title="New invoice" onClick={() => setTab("issue")}><TabIco t="issue" /><span>New invoice</span></button>
        <nav id="app-sections" className="side-nav" aria-label="Sections">
          {([
            ["Main", ["dashboard", "issue", "trade", "explore", "portfolio"]],
            ["Account", ["history", "profile"]],
            ["Trust", ["verify"]],
          ] as [string, Tab[]][]).map(([group, tabs]) => <div className="side-group" key={group}>
            <p className="side-group-title">{group}</p>
            {tabs.map((t) => (
              <button key={t} className={`side-item ${tab === t ? "on" : ""}`} title={TITLES[t][0]} aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)}>
                <TabIco t={t} /><span>{TITLES[t][0]}</span>
              </button>
            ))}
          </div>)}
        </nav>
        <div className="side-group side-support">
          <p className="side-group-title">Support</p>
          <button type="button" className="side-item" title="Contact support" onClick={() => setSupportOpen(true)}><Ico n="mail" /><span>Contact support</span></button>
          <a className="side-item" title="Help Center" href={protocolPage("/help")}><Ico n="life" /><span>Help Center</span><Ico n="ext" /></a>
        </div>
        <section className={`side-wallet ${!account ? "is-off" : chainOk ? "is-ok" : chainOk === false ? "is-wrong" : "is-checking"}`} aria-label="Wallet status">
          {!account ? <>
            <p className="sw-state"><i aria-hidden />{restoring ? "Reconnecting your wallet…" : "Wallet not connected"}</p>
            <p className="sw-note">{restoring ? "Restoring the wallet you used last time. This takes a second or two." : "You can browse, explore and verify without one. Issuing, buying and claiming need a wallet."}</p>
            <button type="button" className="btn primary sm" onClick={connectWallet}>Connect wallet</button>
          </> : <>
            <p className="sw-state"><i aria-hidden />{chainOk ? "Connected" : chainOk === false ? "Wrong network" : "Checking network…"}</p>
            <button type="button" className="sw-addr" onClick={copyAddr} title="Copy address">{short(account)}</button>
            <dl className="sw-facts">
              <div><dt>Network</dt><dd>{chainOk === false ? "Not Portaldot V3" : `Portaldot V3 · ${portaldot.id}`}</dd></div>
              <div><dt>Balance</dt><dd>{native === null ? (nativeLoading ? "Reading…" : "—") : `${(Number(substrate && pot ? pot.total * NATIVE_TO_ETH : native) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${TOKEN}`}</dd></div>
              {substrate && pot && <div><dt>Spendable</dt><dd>{`${(Number(native) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${TOKEN}`}</dd></div>}
            </dl>
            {chainOk === false && <button type="button" className="btn primary sm" disabled={Boolean(busy)} onClick={switchNet}>{busy === "net" ? "Switching…" : "Switch to Portaldot V3"}</button>}
          </>}
        </section>
      </aside>
      <main>
        <header className="top">
          <a className="top-brand" href={homeUrl()} aria-label="PotKit home"><img src="/potkit-p-circle-black.svg" alt="" width={30} height={30} aria-hidden /><b>PotKit</b></a>
          <nav className="top-tabs" aria-label="Sections">
            {(["dashboard", "issue", "trade", "explore", "portfolio"] as Tab[]).map((t) => (
              <button key={t} type="button" className={tab === t ? "on" : ""} aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)}><TabIco t={t} /><span>{TITLES[t][0]}</span></button>
            ))}
          </nav>
          <div className="crumb">
            <a className="icon-btn" href={homeUrl()} aria-label="Go to PotKit home">
              <svg viewBox="0 0 24 24" aria-hidden><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9.5h13V10" /><path d="M10 19.5v-5h4v5" /></svg>
            </a>
            <span className="muted crumb-root">PotKit /</span> <b>{TITLES[tab][0]}</b>
            <button type="button" className="mobile-nav-toggle" aria-expanded={mobileNavOpen} aria-controls="app-sections" onClick={() => setMobileNavOpen((open) => !open)}>{mobileNavOpen ? "Close" : "Sections"}<span aria-hidden>{mobileNavOpen ? "−" : "+"}</span></button>
          </div>
          <nav className="top-right">
            <div className="top-verify-wrap">
            <button type="button" className={`top-verify ${tab === "verify" || qvOpen ? "on" : ""}`} aria-current={tab === "verify" ? "page" : undefined} aria-expanded={qvOpen} aria-haspopup="dialog" onClick={() => setQvOpen((v) => !v)}><TabIco t="verify" /><span>Verify an invoice</span><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg></button>
            <QuickVerify open={qvOpen} onClose={() => setQvOpen(false)} rows={rows} onGo={(id) => { setQvOpen(false); setTab("verify", { id: String(id) }); }} onFull={() => { setQvOpen(false); setTab("verify"); }} />
            </div>
            <button type="button" className={`top-icon ${tab === "history" ? "on" : ""}`} aria-label="History" aria-current={tab === "history" ? "page" : undefined} title="History" onClick={() => setTab("history")}><TabIco t="history" /></button>
            <div className="top-help">
              <button type="button" className="top-icon" aria-label="Help and support" aria-expanded={helpOpen} aria-haspopup="menu" title="Help and support" onClick={() => setHelpOpen((v) => !v)}><svg className="ico" viewBox="0 0 24 24" width="17" height="17" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 0 1 4.9.7c0 1.7-2.4 2.1-2.4 3.6M12 17h.01" /></svg></button>
              {helpOpen && <div className="top-help-pop" role="menu">
                <a role="menuitem" href={protocolPage("/help")}><Ico n="life" /> Help Center</a>
                <button type="button" role="menuitem" onClick={() => { setHelpOpen(false); setSupportOpen(true); }}><Ico n="mail" /> Contact support</button>
              </div>}
            </div>
            <ThemeToggle />
            <span className={`top-net ${!account ? "" : chainOk ? "ok" : chainOk === false ? "bad" : ""}`} title={`${portaldot.name} · chain ${portaldot.id}`}><i aria-hidden />{!account ? "Portaldot V3 · read-only" : chainOk ? "Portaldot V3" : chainOk === false ? "Wrong network" : "Checking network…"}</span>
            <WalletButton account={account} label={short(account)} net={chainOk ? "ok" : chainOk === false ? "wrong" : "unknown"} restoring={restoring}
              onConnect={connectWallet} onProfile={() => setTab("profile")} onCopy={copyAddr} onExplore={() => setTab("explore", { addr: account })}
              onDisconnect={() => void disconnect()} onSwitchNet={switchNet} />
          </nav>
        </header>
        <WalletModal open={wallet.picker} wallets={wallets} busyId={wallet.picking} onPick={(w) => void wallet.pick(w)} onClose={wallet.close} onEvm={wallet.openEvm} />
        <Support open={supportOpen} onClose={() => setSupportOpen(false)} account={account} />

        {gated && (
          <div className="netbar" role="alert">
            <Ico n="swap" />
            <span><b>Wrong network.</b> Actions are paused until you switch to {portaldot.name} (chain {portaldot.id}).</span>
            <button className="btn sm primary" disabled={Boolean(busy)} onClick={switchNet}>{busy === "net" ? "Switching…" : "Switch network"}</button>
          </div>
        )}

        {addrs && !kitOk && (
          <div className="netbar kitbar" role="alert">
            <Ico n="shield" />
            <span><b>Not the official PotKit contract.</b> Whoever deployed the one this link opened can invent its issuers, invoices and payment history, so buying and paying are switched off here. Opened: <Addr a={addrs.vault} /> Official: <Addr a={OFFICIAL_KIT} /></span>
            <a className="btn sm primary" href={appShareUrl(kitQuery(OFFICIAL_KIT))}>Open the official contract</a>
          </div>
        )}

        <div className={`page-head ph-${tab}`}>
          <div className="page-head-main">
            <p className="kicker">PotKit · {TITLES[tab][0]}</p>
            <h1 key={tab}>{TITLES[tab][0]}</h1>
            <p className="muted">{TITLES[tab][1]}</p>
          </div>
          <div className="page-head-status" aria-label="Workspace status">
            <span><i className={addrs ? "status-dot ready" : "status-dot"} />{addrs ? "Deployment loaded" : "No deployment"}</span>
            <span>{account ? "Wallet connected" : "Read-only mode"}</span>
          </div>
          {tab === "explore" && addrs && <button className="btn sm ph-act" onClick={() => void navigator.clipboard?.writeText(shareLink()).then(() => toast({ kind: "ok", title: "Deployment link copied", detail: "Opens this contract." })).catch(() => toast({ kind: "err", title: "Copy failed", detail: "Your browser could not access the clipboard." }))}><Ico n="link" /> Copy deployment link</button>}
          {tab === "issue" && <div className="quick-route"><span><i>01</i> Connect wallet</span><b>→</b><span><i>02</i> Check Portaldot &amp; gas</span><b>→</b><span><i>03</i> Create an invoice</span>{!account ? <button onClick={connectWallet}>Connect wallet <Ico n="arrow" /></button> : <a href="#wizard">Start issuing <Ico n="arrow" /></a>}</div>}
        </div>

        {substrate && <PortaldotCard account={account} pot={pot} loading={nativeLoading} full={tab === "dashboard"} onRefresh={() => void refresh()} />}

        {(notice || wallet.embedded) && <p className="banner" role="status">{notice || "Wallets cannot attach inside an embedded preview. Open this page in a full browser tab."}</p>}
        {needsWallet && (wallet.noWallet || !account) && <header className="tab-title wallet-gate-title"><h1>{TITLES[tab][0]}</h1><p className="muted">{TITLES[tab][1]}</p></header>}
        {needsWallet && wallet.noWallet ? (
          <Empty icon="◇" title="No wallet detected" tone="warn" body={wallet.embedded ? "Wallets can't attach inside an embedded preview. Open this page in a full browser tab." : "Install any EVM browser wallet (OKX, Rabby, MetaMask, Coinbase and more), then reload. Explore and Verify work without a wallet."}>
            <button className="btn primary" onClick={wallet.open}>Choose a wallet</button>
          </Empty>
        ) : needsWallet && !account ? (
          <Empty icon="◎" title="Connect your wallet" body="Connect to issue invoices, trade shares and claim payouts. Explore and Verify work without a wallet.">
            <button className="btn primary" disabled={Boolean(busy)} onClick={connectWallet}>Connect wallet</button>
          </Empty>
        ) : (
          <>
            {account && needGas && (
              <div className="nogas" role="alert">
                <div><b>Not enough {TOKEN} for that transaction.</b> <span className="muted small">The balance must cover the amount, the storage deposit and gas. {portaldot.nativeCurrency.symbol} is held {substrate ? "by your Portaldot Wallet account." : IS_TESTNET ? "by your mapped account." : "in the Portaldot account behind your wallet."}</span></div>
                {IS_TESTNET ? <FaucetButton account={account} compact onFunded={() => { setNeedGas(false); void refresh(); }} /> : <FundWithIBridge account={account} />}
                <button className="t-x" aria-label="Dismiss" onClick={() => setNeedGas(false)}><Ico n="x" /></button>
              </div>
            )}
            {account && !substrate && (tab === "issue" || tab === "trade") && <GasTip consoleUrl={CONSOLE} guideUrl={GUIDE} account={account} />}
            <div className={`tabbody t-${tab} ${gated && tab !== "explore" && tab !== "verify" ? "gated" : ""}`} inert={(gated && tab !== "explore" && tab !== "verify") || undefined}>
              <Suspense fallback={<div className="screen-loading" role="status" aria-busy="true"><span className="skel w40 h2" /><span className="skel w100" /><span className="skel w80" /></div>}>
              {tab === "issue" && <Issue c={c} />}
              {tab === "dashboard" && <Dashboard c={c} />}
              {tab === "trade" && <Trade c={c} />}
              {tab === "portfolio" && <Portfolio c={c} />}
              {tab === "explore" && <Explore c={c} />}
              {tab === "verify" && <Verify c={c} />}
              {tab === "history" && <History c={c} />}
              {tab === "profile" && (account || publicProfile) && <Profile c={c} />}
              {tab === "pay" && <Pay c={c} />}
              </Suspense>
            </div>
          </>
        )}
      </main>
      <TxStatus phase={phase} portaldot={substrate} />

      {tab !== "pay" && (
        <nav className="bottom-nav" aria-label="Main sections">
          {(["dashboard", "explore", "issue", "trade", "portfolio"] as Tab[]).map((t) => (
            <button key={t} type="button" className={`${tab === t ? "on" : ""} ${t === "issue" ? "bn-main" : ""}`} aria-current={tab === t ? "page" : undefined} aria-label={t === "issue" ? "Issue an invoice" : undefined} onClick={() => setTab(t)}><TabIco t={t} /><span>{t === "dashboard" ? "Home" : TITLES[t][0]}</span></button>
          ))}
        </nav>
      )}

      <Drawer open={payFor !== null} onClose={() => setPayFor(null)} kicker="Settle invoice" title={payRow ? `Pay #${payRow.id} · ${payRow.note}` : "Pay invoice"}>
        {payRow && (
          <>
            <div className="tags"><SettleBadge r={payRow} /></div>
            <p className="muted">Anyone can pay. The payment is exactly the face value, no more and no less; the invoice is then marked settled and each share holder can claim their pro-rata part. Payment is final.</p>
            <p className="market-risk" role="note"><b>Anyone can create an invoice.</b> Pay only if this issuer is the one you owe: the money goes to whoever holds the shares and cannot be refunded.</p>
            <dl className="facts">
              <div><dt>Kind</dt><dd>{KINDS[payRow.kind]}</dd></div>
              <div><dt><Term k="issuer">Issuer</Term></dt><dd>{payRow.depositor ? <Addr a={payRow.depositor} /> : "Unknown"}</dd></div>
              <div><dt><Term k="face">Face value</Term></dt><dd className="num">{`${fmt(payRow.settle.faceValue, payRow.settle.decimals)} ${payRow.settle.symbol}`}</dd></div>
              <div><dt><Term k="share">Shares</Term></dt><dd className="num">{fmtShares(issuedSupply(payRow))} issued</dd></div>
              <div><dt>Paid in</dt><dd>{PAY_SYMBOL} (native)</dd></div>
              <div><dt>Amount to pay</dt><dd className="num"><b>{`${fmt(payRow.settle.faceValue, payRow.settle.decimals)} ${PAY_SYMBOL}`}</b></dd></div>
            </dl>
            <span className="muted">The amount is fixed by the invoice's terms; the app always sends exactly this amount.</span>
            <button className="btn primary block" disabled={Boolean(busy) || gated || !account || Boolean(payBlock)} onClick={() => void run("settle", async () => {
              if (payBlock) throw new Error(payBlock);
              const { hash, value } = await settle(readyToPay(), addrs!.vault, payRow.id); // sends exactly the on-chain face value
              note("Invoice settled", `#${payRow.id} · ${fmt(value, payRow.settle.decimals)} ${PAY_SYMBOL} paid`, hash); setPayFor(null);
            })}>{!account ? "Connect wallet to pay" : busy === "settle" ? "Confirm in wallet…" : `Pay ${fmt(payRow.settle.faceValue, payRow.settle.decimals)} ${PAY_SYMBOL} & settle`}</button>
            {payBlock && <span className="muted">{payBlock}</span>}
          </>
        )}
      </Drawer>
      <SignDialog />
      <Toasts />
    </div>
  );
}

/** Light / dark switch for the app. The choice is kept in this browser only; dark is the default. */
function ThemeToggle() {
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === "light");
  const flip = () => {
    const next = !light;
    setLight(next);
    if (next) document.documentElement.dataset.theme = "light"; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem("potkit-theme", next ? "light" : "dark"); } catch { /* storage blocked: the switch still works until reload */ }
  };
  const label = light ? "Switch to dark theme" : "Switch to light theme";
  return (
    <button type="button" className="top-icon theme-toggle" aria-label={label} title={label} onClick={flip}>
      {light
        ? <svg className="ico" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></svg>
        : <svg className="ico" viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></svg>}
    </button>
  );
}
