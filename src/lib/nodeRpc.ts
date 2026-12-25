// Two reads from the Substrate node, over plain HTTP: who owns a 0x address, and an account's native balance. Neither is
// visible on the EVM RPC. Kept free of the Substrate library so showing an address or a balance stays light.
import { blake2b } from "@noble/hashes/blake2b";
import { NETWORK } from "./network";
import { decodeSs58, encodeSs58, evmAccountId, h160Of } from "./ss58";

/** Chain constants, the same on testnet and mainnet (read 25 Dec 2026). Signing checks them against the node first. */
export const POT_DECIMALS = 14;
export const NATIVE_TO_ETH = 10_000n;
export const MINIMUM = 10n ** 13n; // existential deposit: 0.1 POT

// storage prefixes: twox128(pallet) + twox128(item)
const ORIGINAL_ACCOUNT = "735f040a5d490f1107ad9c56f5ca00d2c56ab6c1f203b345fe5879f819627723"; // Revive.OriginalAccount, key = H160 as is
const SYSTEM_ACCOUNT = "26aa394eea5630e07c48ae0c9558cef7b99d880ec681799c0cf30e8886371da9"; // System.Account, key = blake2_128 + id

const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (h: string) => Uint8Array.from(h.replace(/^0x/, "").match(/../g) ?? [], (x) => parseInt(x, 16));
export const nodeHttp = () => NETWORK.nodeWs.replace(/^ws/, "http");

async function storage(key: string, at?: string): Promise<string | null> {
  const r = await fetch(nodeHttp(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "state_getStorage", params: at ? [`0x${key}`, at] : [`0x${key}`] }), signal: AbortSignal.timeout(20_000) });
  const j = (await r.json()) as { result?: string | null; error?: { message?: string } };
  if (!r.ok || j.error || j.result === undefined) throw new Error(`The Portaldot node did not answer (${j.error?.message ?? `HTTP ${r.status}`}).`);
  return j.result;
}

export type PotAccount = { nonce: number; free: bigint; reserved: bigint; frozen: bigint };
/** System.Account: nonce, consumers, providers, sufficients (u32 each), then free, reserved, frozen (u128, little endian). */
export function decodeAccount(value: string | null): PotAccount {
  if (!value) return { nonce: 0, free: 0n, reserved: 0n, frozen: 0n };
  const b = fromHex(value);
  if (b.length < 64) throw new Error("Unexpected account data from the node.");
  const u = (at: number, n: number) => { let v = 0n; for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[at + i]!); return v; };
  return { nonce: Number(u(0, 4)), free: u(16, 16), reserved: u(32, 16), frozen: u(48, 16) };
}
/** `at` is a block hash: the account as that block left it. Without it, the latest. */
export const potAccount = async (accountId: Uint8Array, at?: string) => decodeAccount(await storage(`${SYSTEM_ACCOUNT}${toHex(blake2b(accountId, { dkLen: 16 }))}${toHex(accountId)}`, at));
export const potAccountOf = (ss58: string) => potAccount(decodeSs58(ss58));

/** `total` is what the account holds; `spendable` is what can leave it while keeping the 0.1 POT minimum. */
export function potBalances(a: PotAccount) {
  const keep = a.frozen - a.reserved > MINIMUM ? a.frozen - a.reserved : MINIMUM;
  return { total: a.free + a.reserved, spendable: a.free > keep ? a.free - keep : 0n };
}

/** The 5… address behind a 0x address, or null when it is not certain. A Substrate account is named by the chain
 *  (Revive.OriginalAccount). Without an entry there it is an EVM key only if it has sent a transaction: a Substrate account
 *  that fell below the minimum loses its entry too, and its POT must not be sent to the padded address. */
export async function nativeAddressOf(h160: string, sentCount: (a: `0x${string}`) => Promise<number>): Promise<string | null> {
  const key = h160.replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(key)) return null;
  const owner = await storage(`${ORIGINAL_ACCOUNT}${key}`);
  if (owner) {
    const id = fromHex(owner);
    return id.length === 32 && h160Of(id).toLowerCase() === `0x${key}` ? encodeSs58(id) : null;
  }
  return (await sentCount(`0x${key}`)) > 0 ? encodeSs58(evmAccountId(key)) : null;
}
