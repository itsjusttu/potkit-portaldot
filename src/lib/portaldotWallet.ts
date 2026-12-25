// Portaldot Wallet (a Substrate extension) behind the small EIP-1193 surface the app uses to know who is connected: the
// account's 0x address on the contract, the chain, and account changes. It can sign nothing through this surface; buy, pay
// and claim are signed by ./substrate, and everything else needs MetaMask or OKX. No library is loaded here.
import type { Address } from "viem";
import { NETWORK } from "./network";
import { decodeSs58, encodeSs58, h160Of } from "./ss58";

export const PORTALDOT_ID = "portaldot";
export const PORTALDOT_NAME = "Portaldot Wallet";
export const PORTALDOT_INSTALL = "https://chromewebstore.google.com/detail/portaldot-extension/cpdecangbhmfijmlmjglfcocfpaojceo";
export const USE_EVM = "Use MetaMask or OKX for this";
const KEYS = ["portaldot extension", "portaldot-extension"]; // its names in window.injectedWeb3
const PICK = "potkit.portaldot.account";

/** A phone or tablet, where a Chrome extension cannot be installed. A narrow desktop window is not one. */
export const onPhone = () => typeof navigator !== "undefined" && (/Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)); // iPadOS calls itself a Mac

type InjectedAccount = { address: string; name?: string; type?: string };
type Injected = { accounts: { get: () => Promise<InjectedAccount[]>; subscribe?: (f: (a: InjectedAccount[]) => void) => () => void }; signer: unknown };
type Extension = { enable: (origin: string) => Promise<Injected> };
export type PotKitAccount = { ss58: string; h160: Address; name: string };

export const portaldotExtension = (): Extension | undefined => {
  const all = typeof window === "undefined" ? undefined : (window as unknown as { injectedWeb3?: Record<string, Extension> }).injectedWeb3;
  return KEYS.map((k) => all?.[k]).find(Boolean);
};

let injected: Injected | null = null;
let enabling: Promise<void> | null = null;
let unsubscribe: (() => void) | undefined;
let accounts: PotKitAccount[] = [];
const listeners = new Set<() => void>();

function read(list: InjectedAccount[]): PotKitAccount[] {
  return list.flatMap((a) => {
    if (a.type && !["sr25519", "ed25519", "ecdsa"].includes(a.type)) return [];
    try { const id = decodeSs58(a.address); return [{ ss58: encodeSs58(id), h160: h160Of(id), name: a.name ?? "account" }]; }
    catch { return []; }
  });
}
const saved = () => { try { return localStorage.getItem(PICK) ?? ""; } catch { return ""; } };
export const portaldotAccounts = () => accounts;
/** The account in use: the one chosen last, else the first the extension shares. */
export const portaldotAccount = (): PotKitAccount | null => accounts.find((a) => a.ss58 === saved()) ?? accounts[0] ?? null;
export const portaldotSigner = () => injected?.signer ?? null;
export function choosePortaldotAccount(ss58: string) {
  try { localStorage.setItem(PICK, ss58); } catch { /* storage blocked: the first account is used */ }
  listeners.forEach((f) => f());
}

function enable() {
  enabling ??= (async () => {
    const ext = portaldotExtension();
    if (!ext) throw new Error("Portaldot Wallet was not found in this browser. Install or unlock it, then reload.");
    injected = await ext.enable("PotKit");
    accounts = read(await injected.accounts.get());
    unsubscribe?.();
    unsubscribe = injected.accounts.subscribe?.((list) => { accounts = read(list); listeners.forEach((f) => f()); });
  })().catch((e) => { enabling = null; throw e; });
  return enabling;
}

function reset() {
  unsubscribe?.(); unsubscribe = undefined;
  injected = null; enabling = null; accounts = [];
}

export const portaldotProvider = {
  async request({ method }: { method: string; params?: unknown[] }): Promise<unknown> {
    if (method === "eth_chainId") return `0x${NETWORK.id.toString(16)}`;
    if (method === "wallet_revokePermissions") { reset(); return null; }
    if (method !== "eth_accounts" && method !== "eth_requestAccounts") throw new Error(USE_EVM);
    await enable();
    if (!accounts.length) accounts = read(await injected!.accounts.get());
    const who = portaldotAccount();
    if (!who && method === "eth_requestAccounts") { reset(); throw new Error("Portaldot Wallet shared no account. Allow this site to see one in the extension, then try again."); }
    return who ? [who.h160] : [];
  },
  on(event: string, f: () => void) { if (event === "accountsChanged") listeners.add(f); },
  removeListener(_event: string, f: () => void) { listeners.delete(f); },
};
