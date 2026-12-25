// SS58 addresses of 32-byte accounts and pallet-revive's two address rules. Small on purpose: screens that only show an
// address must not load the Substrate library.
import { blake2b } from "@noble/hashes/blake2b";
import { getAddress, keccak256, type Address } from "viem";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const PRE = new TextEncoder().encode("SS58PRE");

function base58(b: Uint8Array) {
  let n = 0n;
  for (const x of b) n = n * 256n + BigInt(x);
  let s = "";
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const x of b) { if (x) break; s = "1" + s; }
  return s;
}
function unbase58(s: string) {
  let n = 0n;
  for (const ch of s) {
    const v = B58.indexOf(ch);
    if (v < 0) throw new Error("Not an SS58 address");
    n = n * 58n + BigInt(v);
  }
  const out: number[] = [];
  while (n > 0n) { out.unshift(Number(n % 256n)); n /= 256n; }
  for (const ch of s) { if (ch !== "1") break; out.unshift(0); }
  return Uint8Array.from(out);
}
const checksum = (body: Uint8Array) => {
  const msg = new Uint8Array(PRE.length + body.length);
  msg.set(PRE); msg.set(body, PRE.length);
  return blake2b(msg, { dkLen: 64 });
};

/** SS58 text of an account id. 42 is the generic prefix Portaldot uses. */
export function encodeSs58(accountId: Uint8Array, prefix = 42): string {
  if (accountId.length !== 32 || prefix > 63) throw new Error("Not a 32-byte account");
  const body = new Uint8Array(33);
  body[0] = prefix; body.set(accountId, 1);
  const out = new Uint8Array(35);
  out.set(body); out.set(checksum(body).slice(0, 2), 33);
  return base58(out);
}

/** The 32-byte account id of an SS58 address with any prefix; throws when the checksum does not match. */
export function decodeSs58(address: string): Uint8Array {
  const raw = unbase58(address);
  const head = raw[0]! < 64 ? 1 : 2;
  if (raw.length !== head + 34 || raw[0]! >= 128) throw new Error("Not an SS58 address");
  const sum = checksum(raw.slice(0, head + 32));
  if (raw[head + 32] !== sum[0] || raw[head + 33] !== sum[1]) throw new Error("Not an SS58 address");
  return raw.slice(head, head + 32);
}

const hex = (b: Uint8Array) => `0x${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}` as `0x${string}`;

/** The 0x address a contract sees for a Substrate account (pallet-revive): an account that is a 0x address padded with 0xEE
 *  is that address, any other one is the last 20 bytes of keccak256(account id). */
export function h160Of(accountId: Uint8Array): Address {
  const padded = accountId.slice(20).every((b) => b === 0xee);
  return getAddress(padded ? hex(accountId.slice(0, 20)) : (`0x${keccak256(accountId).slice(26)}` as Address));
}

/** The account behind an EVM key: the 20 address bytes followed by 12 x 0xEE. */
export function evmAccountId(h160: string): Uint8Array {
  const body = h160.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{40}$/.test(body)) throw new Error("Not a 0x address");
  const out = new Uint8Array(32).fill(0xee);
  for (let i = 0; i < 20; i++) out[i] = parseInt(body.slice(i * 2, i * 2 + 2), 16);
  return out;
}
