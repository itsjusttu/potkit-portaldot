// Links into the app: the official contract is not named in them, any other contract always is, and old "?kit=" links still work.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { NETWORKS } from "../src/lib/netconfig.js";

const OFFICIAL = NETWORKS.mainnet.kit, OTHER = "0x1111111111111111111111111111111111111111", WHO = "0x2222222222222222222222222222222222222222";
const APP = "https://app.potkit.pro";
const saved = new Map();
let vite, P, R, Shell, App;

/** Puts the "browser" at `url`; history.replaceState moves it, as in a real one. */
function visit(url) {
  const go = (u) => { const { href, hostname, protocol, port, origin, pathname, search, hash } = new URL(u, globalThis.location?.href ?? url); globalThis.location = { href, hostname, protocol, port, origin, pathname, search, hash }; globalThis.window.location = globalThis.location; };
  globalThis.location = undefined;
  globalThis.window = Object.assign(globalThis.window ?? {}, { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, localStorage: globalThis.localStorage, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  go(url);
  globalThis.history = { state: null, replaceState: (_s, _t, u) => go(u) };
}
/** What main.tsx does before the first render, then the page itself. */
const open = (url, part, props) => { visit(url); R.cleanAddress(); return renderToStaticMarkup(createElement(part, props)); };
const hrefs = (html) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));

before(async () => {
  const store = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)), removeItem: (k) => saved.delete(k) };
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: store, configurable: true });
  Object.assign(process.env, { VITE_NETWORK: "mainnet", VITE_KIT: OFFICIAL, VITE_APP_URL: APP, VITE_PRIVY_APP_ID: "" }); // the production build
  visit("https://potkit.pro/");
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
  P = await vite.ssrLoadModule("/src/lib/params.ts");
  R = await vite.ssrLoadModule("/src/routes.ts");
  Shell = await vite.ssrLoadModule("/src/lp/Shell.tsx");
  ({ App } = await vite.ssrLoadModule("/src/App.tsx"));
  globalThis.document = { documentElement: { dataset: {} } }; // all the first render reads of the page
});
after(() => vite?.close());

test("a link names the contract only when the app would not open it by itself", () => {
  assert.equal(P.kitSearch(OFFICIAL, OFFICIAL), "");
  assert.equal(P.kitSearch(OFFICIAL.toLowerCase(), OFFICIAL, "tab=pay&id=1"), "?tab=pay&id=1");
  assert.equal(P.kitSearch(OTHER, OFFICIAL), `?kit=${OTHER}`);
  assert.equal(P.kitSearch(OTHER, OFFICIAL, "tab=pay&id=1"), `?kit=${OTHER}&tab=pay&id=1`);
  assert.equal(P.kitSearch(OFFICIAL, "", "tab=trade"), `?kit=${OFFICIAL}&tab=trade`, "a build that opens no contract has to be told which");
  assert.equal(P.kitSearch("", "", "tab=trade"), "?tab=trade");
});

test("address bar: the official contract is removed, everything else in the link stays", () => {
  const drop = (s) => P.dropKit(s, OFFICIAL);
  assert.equal(drop(`?kit=${OFFICIAL}`), "");
  assert.equal(drop(`?kit=${OFFICIAL.toLowerCase()}&tab=pay&id=7&ack=0xab&by=${WHO}`), `?tab=pay&id=7&ack=0xab&by=${WHO}`);
  assert.equal(drop(`?tab=verify&vault=${OFFICIAL}&receipt=${OFFICIAL}&id=2`), "?tab=verify&id=2", "the names older links used");
  for (const s of ["", "?tab=trade", `?kit=${OTHER}`, `?kit=${OTHER}&vault=${OFFICIAL}`, `?kit=${OTHER}&kit=${OFFICIAL}`, `?kit=nonsense&vault=${OTHER}&receipt=${OFFICIAL}`, "?kit=nonsense"]) assert.equal(drop(s), s);
  assert.equal(P.dropKit(`?kit=${OFFICIAL}`, ""), `?kit=${OFFICIAL}`, "nothing is official in a build without a contract");
});

test("profile and pay links are short on the official contract and name any other", () => {
  visit(`${APP}/`);
  assert.equal(R.profileShareUrl(WHO, OFFICIAL), `${APP}/profile/${WHO}`);
  assert.equal(R.profileShareUrl(WHO, OTHER), `${APP}/profile/${WHO}?kit=${OTHER}`);
  assert.equal(R.appShareUrl(R.kitQuery(OFFICIAL, "tab=pay&id=3")), `${APP}/?tab=pay&id=3`);
  assert.equal(R.appShareUrl(R.kitQuery(OTHER, "tab=pay&id=3")), `${APP}/?kit=${OTHER}&tab=pay&id=3`);
});

test("landing: Launch App and every other link are free of kit, also when the visitor came by an old link", () => {
  for (const url of ["https://potkit.pro/", `https://potkit.pro/?kit=${OFFICIAL}`]) {
    const links = hrefs(open(url, Shell.LpShell, { children: null }));
    assert.equal(links.filter((h) => h.includes("kit=")).length, 0);
    assert.ok(links.filter((h) => h === `${APP}/`).length >= 2, "Launch App in the navigation and the footer");
    assert.ok(links.includes(`${APP}/?tab=trade`));
    assert.ok(links.includes("/how-it-works"));
    assert.equal(location.search, "");
  }
  const other = hrefs(open(`https://potkit.pro/?kit=${OTHER}`, Shell.LpShell, { children: null }));
  assert.ok(other.includes(`${APP}/?kit=${OTHER}`));
  assert.ok(other.filter((h) => h.startsWith(APP)).every((h) => h.includes(`kit=${OTHER}`)));
});

test("app: old links to the official contract open it without a warning; another contract keeps its address and the warning", () => {
  const WARNING = "Not the official PotKit contract";
  for (const q of ["", `?kit=${OFFICIAL}`, `?kit=${OFFICIAL.toLowerCase()}`, `?vault=${OFFICIAL}`]) {
    const html = open(`${APP}/${q}`, App);
    assert.match(html, /Deployment loaded/);
    assert.doesNotMatch(html, new RegExp(WARNING));
    assert.equal(location.search, "");
  }
  for (const q of [`?kit=${OTHER}`, `?vault=${OTHER}&tab=trade`, `?kit=${OTHER}&vault=${OFFICIAL}`]) {
    const html = open(`${APP}/${q}`, App);
    assert.match(html, new RegExp(WARNING));
    assert.ok(hrefs(html).includes(`${APP}/`), "Open the official contract");
    assert.equal(location.search, q);
  }
});

test("app: a short link opens the official contract even when this browser saved another one", () => {
  saved.set("potkit.v7", JSON.stringify({ vault: OTHER, receipt: OTHER }));
  try {
    const html = open(`${APP}/?tab=explore`, App);
    assert.match(html, /Deployment loaded/);
    assert.ok(!html.toLowerCase().includes(OTHER));
  } finally { saved.delete("potkit.v7"); }
});
