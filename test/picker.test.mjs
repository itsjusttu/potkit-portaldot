// The connect window: Portaldot Wallet is listed whether or not the extension is there, with what to do about it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const STORE = "https://chromewebstore.google.com/detail/portaldot-extension/cpdecangbhmfijmlmjglfcocfpaojceo";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const PHONES = [
  ["Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36", 5],
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", 5],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", 5], // iPad
];
const real = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const browser = (userAgent, maxTouchPoints = 0) => Object.defineProperty(globalThis, "navigator", { value: { userAgent, maxTouchPoints }, configurable: true });

let vite, Ui, Wallets;
before(async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.window = {};
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
  [Ui, Wallets] = await Promise.all(["WalletUi.tsx", "lib/wallets.ts"].map((m) => vite.ssrLoadModule(`/src/${m}`)));
});
after(async () => { await vite?.close(); delete globalThis.window; delete globalThis.localStorage; Object.defineProperty(globalThis, "navigator", real); });

/** The window as drawn. `privy` is the live site's mode: EVM wallets sit behind one row that opens Privy. */
const draw = (window, privy = true) => {
  globalThis.window = window;
  return renderToStaticMarkup(createElement(Ui.WalletModal, { open: true, wallets: Wallets.listWallets(), busyId: "", onPick: () => {}, onClose: () => {}, onEvm: privy ? () => {} : undefined }));
};
const extension = { injectedWeb3: { "portaldot extension": { enable: async () => ({}) } } };

test("without the extension, a desktop gets an Install link and the advice to refresh", () => {
  browser(DESKTOP);
  for (const privy of [true, false]) {
    const html = draw({}, privy);
    const row = html.match(/<a class="wm2-row off"[^>]*>(?:(?!<\/a>).)*Portaldot Wallet(?:(?!<\/a>).)*<\/a>/)?.[0] ?? "";
    assert.ok(row.includes(`href="${STORE}"`) && row.includes('target="_blank"'), `privy ${privy}: ${html}`);
    assert.match(row, /Refresh this page after installing\./);
    assert.match(row, />Install /);
    assert.equal(html.split(">Portaldot Wallet<").length, 2); // listed once, not again under "Other wallets"
  }
  assert.match(draw({}), /MetaMask, OKX and other EVM wallets/);
});

test("on a phone or tablet there is no Install link, only where it works", () => {
  for (const [agent, touch] of PHONES) {
    browser(agent, touch);
    const html = draw({});
    assert.match(html, /Works on desktop Chrome\. Phones cannot install the extension\./, agent);
    assert.ok(!html.includes(STORE) && !html.includes(">Install ") && !html.includes("Refresh this page"), agent);
  }
});

test("with the extension it is a button to connect, with nothing about installing", () => {
  for (const [agent, touch] of [[DESKTOP, 0], PHONES[0]]) {
    browser(agent, touch);
    const html = draw(extension);
    assert.match(html, /<button class="wm2-row[^>]*>(?:(?!<\/button>).)*Portaldot Wallet<span class="sr-only"> \(installed\)/);
    assert.ok(!html.includes(STORE) && !html.includes("desktop Chrome") && !html.includes(">Install "));
  }
});

test("the balance after a signature is asked for at the block that included it", async () => {
  const Rpc = await vite.ssrLoadModule("/src/lib/nodeRpc.ts");
  const fetched = globalThis.fetch, asked = [];
  globalThis.fetch = async (_url, o) => { asked.push(JSON.parse(o.body).params); return { ok: true, json: async () => ({ result: null }) }; };
  try {
    const id = new Uint8Array(32).fill(7);
    await Rpc.potAccount(id); await Rpc.potAccount(id, "0xb10c");
    assert.deepEqual([asked[0].length, asked[1].slice(1)], [1, ["0xb10c"]]);
  } finally { globalThis.fetch = fetched; }
});
