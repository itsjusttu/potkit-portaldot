/**
 * Vercel Function (Node runtime): GET /api/r?id=N[&kit=0x…] returns invoice N of PotKit as JSON, in the usual token
 * metadata shape (name, description, attributes). The contract has no view functions and no tokenURI: everything here is
 * read from its storage slots and from the event of the transaction that created the invoice. No database.
 * The description is the issuer's own note: anyone can create an invoice, so treat it as untrusted text.
 * Env: VITE_KIT (or VITE_VAULT / VITE_RECEIPT); the network comes from src/lib/netconfig.js (VITE_NETWORK, VITE_RPC_URL, VITE_CHAIN_ID …).
 */
import { createPublicClient, decodeAbiParameters, defineChain, encodeAbiParameters, formatUnits, getAddress, http, isAddress, keccak256, toBytes, toHex, type Address, type Hex } from "viem";
import { PotKit } from "../src/generated/artifacts.js";
import { resolveNetwork } from "../src/lib/netconfig.js";

declare const process: { env: Record<string, string | undefined> };
export const config = { runtime: "nodejs" };

const env = process.env;
const NET = resolveNetwork(env);
const RPC = NET.rpcUrls[0]!;
const KIT = [env.VITE_KIT, env.VITE_VAULT, env.VITE_RECEIPT].map((v) => (v ?? "").trim()).find(Boolean) ?? "";
const portaldot = defineChain({ id: NET.id, name: NET.name, nativeCurrency: { name: NET.symbol, symbol: NET.symbol, decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain: portaldot, transport: http(RPC, { timeout: 15_000, retryCount: 1 }) });

const SITE = (env.VITE_SITE_URL || "https://potkit.pro").trim().replace(/\/+$/, "");
const KINDS = ["Invoice", "Content right", "Equipment"];
const TOPIC = keccak256(toBytes("Activity(uint256,address,uint256,uint256,uint256,uint256)"));
const U40 = (1n << 40n) - 1n;

const reply = (status: number, body: unknown, ttl = 0) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": ttl ? `public, s-maxage=${ttl}` : "no-store" },
  });

const word = async (kit: Address, slot: Hex) => {
  const v = await pub.getStorageAt({ address: kit, slot });
  return v && v !== "0x" ? BigInt(v) : 0n;
};
const slot = (id: bigint, field: bigint) => keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [id, field]));
/** control and text-direction characters removed, cut to 140 (the same rule as the app) */
const clean = (v: string) => [...v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ")].slice(0, 140).join("").trim();

/** kind and note live only in the log of the issue transaction, whose block the invoice word records */
async function issueText(kit: Address, id: bigint, block: bigint) {
  try {
    const logs = (await pub.request({ method: "eth_getLogs", params: [{ address: kit, fromBlock: toHex(block), toBlock: toHex(block), topics: [TOPIC, toHex(id, { size: 32 })] }] })) as { data: Hex }[];
    const log = logs.find((l) => BigInt(l.data.slice(0, 66)) === 1n);
    if (!log) return { kind: "", note: "" };
    const args = decodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "string" }], `0x${log.data.slice(66)}`);
    return { kind: KINDS[Number(args[3])] ?? KINDS[0]!, note: clean(args[4]) };
  } catch { return { kind: "", note: "" }; }
}

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const id = q.get("id") ?? "";
  const kit = q.get("kit") || KIT;
  if (!/^\d{1,15}$/.test(id) || id === "0") return reply(400, { error: "bad_id" });
  if (!isAddress(kit)) return reply(503, { error: "not_configured", message: "Set VITE_KIT to the PotKit address." });
  try {
    const code = (await pub.getCode({ address: kit })) ?? "0x";
    // the constructor only returns the runtime, so a PotKit's code is the tail of the bytecode
    if (code.length < 100 || !PotKit.bytecode.endsWith(code.slice(2).toLowerCase())) return reply(404, { error: "not_potkit" });
    const n = BigInt(id);
    if (n > (await word(kit, toHex(0, { size: 32 })))) return reply(404, { error: "no_invoice" });
    const [head, t] = await Promise.all([word(kit, slot(n, 1n)), word(kit, slot(n, 2n))]);
    const name = `PotKit invoice #${id}`;
    const image = `${SITE}/og.png`;
    if (t === 0n) return reply(200, { name, image, description: "Redeemed: the issuer removed this invoice and its storage record was cleared. Its history is in the event log.", attributes: [{ trait_type: "Status", value: "Redeemed" }] }, 60);
    const issuer = getAddress(`0x${(head & ((1n << 160n) - 1n)).toString(16).padStart(40, "0")}`);
    const due = Number((t >> 80n) & U40);
    const settled = t >> 255n === 1n;
    const { kind, note } = await issueText(kit, n, (t >> 120n) & U40);
    return reply(200, {
      name, image, description: note,
      attributes: [
        { trait_type: "Kind", value: kind },
        { trait_type: "Issuer", value: issuer },
        { trait_type: "Face value", value: `${formatUnits(head >> 160n, 18)} ${NET.token}` },
        { trait_type: "Shares issued", value: Number(t & U40) },
        { trait_type: "Due date", value: due ? new Date(due * 1000).toISOString().slice(0, 10) : "" },
        { trait_type: "Status", value: settled ? "Settled" : due && due * 1000 < Date.now() ? "Overdue" : "Unpaid" },
      ],
    }, 60);
  } catch (e) {
    return reply(502, { error: "rpc", message: String((e as Error)?.message ?? e).slice(0, 200) });
  }
}
