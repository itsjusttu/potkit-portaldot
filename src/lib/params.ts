/** Query parameters that name a deployment (the judge link). Everything else in a URL (tab, id, sell, profile...) belongs to one
    screen of the app and must not follow a link to the landing page, or the landing opens as "potkit.pro/?tab=trade". */
export const DEPLOYMENT_PARAMS = ["kit", "vault", "receipt", "usd", "market"] as const;

/** "?kit=0x…" with only the deployment parameters kept, or "" when there are none. */
export function deploymentSearch(search: string): string {
  const from = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const keep = new URLSearchParams();
  for (const k of DEPLOYMENT_PARAMS) { const v = from.get(k); if (v !== null) keep.set(k, v); }
  const q = keep.toString();
  return q ? `?${q}` : "";
}

const ADDRESS = /^0x[0-9a-f]{40}$/i;
const sameKit = (a: string, b: string) => ADDRESS.test(a) && a.toLowerCase() === b.trim().toLowerCase();

/** The query of a link into the app on contract `kit`: "" or "?tab=pay&id=1", with "kit=0x…" in front only when the contract is not
 *  `opens`, the one the app opens by itself. A build that opens none (a local testnet clone) therefore always names it. */
export function kitSearch(kit: string, opens: string, query = ""): string {
  const q = [kit && !sameKit(kit, opens) ? `kit=${encodeURIComponent(kit)}` : "", query].filter(Boolean).join("&");
  return q ? `?${q}` : "";
}

/** `search` without its deployment parameters when they name `opens`, so an old "?kit=0x…" link ends up at the short address. A
 *  link to any other contract is returned untouched: the contract it opens, and the warning about it, must not change. */
export function dropKit(search: string, opens: string): string {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  // the order the app reads them in: kit, else the older vault and receipt
  const named = ["kit", "vault", "receipt"].map((k) => q.get(k) ?? "").find((v) => ADDRESS.test(v)) ?? "";
  if (!sameKit(named, opens)) return search;
  DEPLOYMENT_PARAMS.forEach((k) => q.delete(k));
  const rest = q.toString();
  return rest ? `?${rest}` : "";
}
