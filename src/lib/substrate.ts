// Signing with Portaldot Wallet: the same PotKit call as ABI data inside revive.call. Loaded only when that wallet signs.
// Order: dry run, limits = dry run + 25%, balance covers value + deposit + fee on top of the 0.1 POT minimum, review on
// screen, dry run again, and only then the wallet opens. If any step fails, the wallet does not open.
import { ApiPromise, WsProvider } from "@polkadot/api";
import type { SubmittableExtrinsic } from "@polkadot/api/types";
import type { ISubmittableResult, Signer } from "@polkadot/types/types";
import { TypeRegistry } from "@polkadot/types";
import { u8aToHex } from "@polkadot/util";
import { formatUnits, type Address, type Hex } from "viem";
import { NETWORK, TOKEN } from "./network";
import { MINIMUM, NATIVE_TO_ETH, POT_DECIMALS, potAccount, potBalances, type PotAccount } from "./nodeRpc";
import { askReview, closeSign, signBalance, signProgress, type Review } from "./signFlow";
import { USE_EVM } from "./portaldotWallet";
import { decodeSs58 } from "./ss58";

export type Call = {
  kit: Address; data: Hex;
  /** msg.value in wei */
  value: bigint;
  /** SS58 address that signs */
  from: string; signer: unknown;
  action: string; amountLabel: string;
  /** wei the contract is expected to pay the signer (claim) */
  receive?: bigint;
  /** message when the contract would revert */
  refused: string;
};
export type Sent = { hash: Hex; block: number; fee?: bigint };
export type Progress = (e: { hash: Hex; state: "pending" | "slow" | "confirmed" | "failed"; block?: number }) => void;
type Quote = { tx: SubmittableExtrinsic<"promise">; planck: bigint; deposit: bigint; refund: bigint; maxDeposit: bigint; fee: bigint; error: string; reverted: boolean };
/** Injected in tests. */
export type Io = {
  api: () => Promise<ApiPromise>;
  account: (id: Uint8Array, at?: string) => Promise<PotAccount>;
  review: (r: Review) => Promise<boolean>;
  sameBytes: (api: ApiPromise, tx: SubmittableExtrinsic<"promise">, from: string) => boolean;
};

const MARGIN = 125n; // percent of the dry run's weight and deposit that is signed as the limit
const plus = (v: bigint) => (v * MARGIN) / 100n;
const pot = (v: bigint) => `${formatUnits(v, POT_DECIMALS)} ${TOKEN}`;

let connected: Promise<ApiPromise> | null = null;
function liveApi() {
  connected ??= ApiPromise.create({ provider: new WsProvider(NETWORK.nodeWs), throwOnConnect: true, noInitWarn: true })
    .catch((e) => { connected = null; throw new Error(`Could not reach the Portaldot node, so nothing was signed. ${(e as Error).message ?? ""}`.trim()); });
  return connected;
}

/** The node must be the chain the app reads, with the constants the balance figures rely on. */
function checkChain(api: ApiPromise) {
  const c = api.consts as unknown as { revive: { chainId: { toString(): string }; nativeToEthRatio: { toString(): string } }; balances: { existentialDeposit: { toString(): string } } };
  if (c.revive.chainId.toString() !== String(NETWORK.id) || BigInt(c.revive.nativeToEthRatio.toString()) !== NATIVE_TO_ETH || BigInt(c.balances.existentialDeposit.toString()) !== MINIMUM)
    throw new Error("The Portaldot node does not match this app's network. Nothing was signed.");
}

/** Does the payload an extension builds from the signed-extension names alone equal the one this runtime expects? */
function sameBytes(api: ApiPromise, tx: SubmittableExtrinsic<"promise">, from: string) {
  const payload = api.registry.createType("SignerPayload", {
    address: from, method: tx, genesisHash: api.genesisHash, blockHash: api.genesisHash, blockNumber: 0, nonce: 0, tip: 0, version: 4,
    era: api.registry.createType("ExtrinsicEra", { current: 100, period: 64 }), runtimeVersion: api.runtimeVersion, signedExtensions: api.registry.signedExtensions,
  } as never) as unknown as { toPayload: () => { signedExtensions: string[] } };
  const p = payload.toPayload();
  const bytes = (r: { createType: (t: string, v: unknown, o: unknown) => unknown }) =>
    u8aToHex((r.createType("ExtrinsicPayload", p, { version: 4 }) as { toU8a: (o: unknown) => Uint8Array }).toU8a({ method: true }));
  const bare = new TypeRegistry();
  bare.setSignedExtensions(p.signedExtensions);
  return bytes(api.registry as never) === bytes(bare as never);
}

/** Connects to the node ahead of the first signature, so the review screen appears without a wait. */
export const warmUp = () => liveApi().then(() => {}, () => {});

export const liveIo: Io = { api: liveApi, account: potAccount, review: askReview, sameBytes };

const moduleError = (api: ApiPromise, e: { isModule: boolean; asModule: unknown; toString(): string }) =>
  e.isModule ? (({ section, name }) => `${section}.${name}`)(api.registry.findMetaError(e.asModule as never)) : e.toString();

async function quote(api: ApiPromise, call: Call): Promise<Quote> {
  const planck = call.value / NATIVE_TO_ETH;
  const r = (await api.call.reviveApi!.call!(call.from, call.kit, planck, null, null, call.data)) as unknown as {
    weightRequired: { refTime: { toString(): string }; proofSize: { toString(): string } };
    storageDeposit: { isCharge: boolean; asCharge: { toString(): string }; asRefund: { toString(): string } };
    maxStorageDeposit: { isCharge: boolean; asCharge: { toString(): string } };
    result: { isOk: boolean; asOk: { flags: { bits: { toNumber(): number } } }; asErr: { isModule: boolean; asModule: unknown; toString(): string } };
  };
  const reverted = r.result.isOk && r.result.asOk.flags.bits.toNumber() !== 0;
  const error = reverted ? "reverted" : r.result.isOk ? "" : moduleError(api, r.result.asErr);
  const deposit = r.storageDeposit.isCharge ? BigInt(r.storageDeposit.asCharge.toString()) : 0n;
  const refund = r.storageDeposit.isCharge ? 0n : BigInt(r.storageDeposit.asRefund.toString());
  const maxDeposit = r.maxStorageDeposit.isCharge ? BigInt(r.maxStorageDeposit.asCharge.toString()) : 0n;
  const weight = { refTime: plus(BigInt(r.weightRequired.refTime.toString())), proofSize: plus(BigInt(r.weightRequired.proofSize.toString())) };
  const tx = api.tx.revive!.call!(call.kit, planck, weight as never, plus(maxDeposit), call.data);
  const fee = BigInt((await tx.paymentInfo(call.from)).partialFee.toString());
  return { tx, planck, deposit, refund, maxDeposit, fee, error, reverted };
}

/** Throws unless this quote may be signed by an account that can spend `spendable`. */
function check(q: Quote, spendable: bigint, total: bigint, refused: string) {
  const need = q.planck + q.maxDeposit + q.fee;
  if (spendable < need)
    throw new Error(`Not enough ${TOKEN} for this transaction: it needs ${pot(need)} (amount, storage deposit and fee) on top of the 0.1 ${TOKEN} minimum, and this account can spend ${pot(spendable)} of its ${pot(total)}.`);
  if (q.reverted) throw new Error(refused);
  if (q.error) throw new Error(`Nothing was signed: the dry run was refused (${q.error}).`);
}

const rejected = () => Object.assign(new Error("Request rejected."), { name: "UserRejectedRequestError" });

export async function sendWithPortaldot(call: Call, progress: Progress = () => {}, io: Io = liveIo, slowAfter = 60_000, giveUpAfter = 600_000): Promise<Sent> {
  if (call.value % NATIVE_TO_ETH !== 0n) throw new Error(`This amount has more than 14 decimals, which Portaldot Wallet cannot send. ${USE_EVM}.`);
  if (!call.signer) throw new Error("Portaldot Wallet is not connected. Reload and connect again.");
  const api = await io.api();
  checkChain(api);
  const balances = async (at?: string) => potBalances(await io.account(decodeSs58(call.from), at));
  const [first, held] = await Promise.all([quote(api, call), balances()]);
  check(first, held.spendable, held.total, call.refused);
  if (!io.sameBytes(api, first.tx, call.from)) throw new Error("Nothing was signed: the wallet would sign different bytes from what Portaldot expects.");

  const ok = await io.review({
    action: call.action, amountLabel: call.amountLabel, amount: first.planck, deposit: first.deposit, refund: first.refund,
    receive: (call.receive ?? 0n) / NATIVE_TO_ETH, fee: first.fee, spendable: held.spendable, account: call.from, contract: call.kit,
  });
  if (!ok) throw rejected();

  // the review can stay open a long time: the listing, the price of storage or the balance may have changed
  let tx: SubmittableExtrinsic<"promise">;
  let signed: SubmittableExtrinsic<"promise">;
  try {
    const [again, now] = await Promise.all([quote(api, call), balances()]);
    check(again, now.spendable, now.total, call.refused);
    if (again.maxDeposit > first.maxDeposit) throw new Error("The storage deposit changed while you were reviewing. Nothing was signed; try again.");
    tx = again.tx;
    try { signed = await tx.signAsync(call.from, { signer: call.signer as Signer }); }
    catch (e) { if (/cancel|reject/i.test((e as Error)?.message ?? "")) throw rejected(); throw e; }
  } catch (e) {
    // refused in the wallet is a cancellation, not a failure: the screen simply closes
    if ((e as Error).name === "UserRejectedRequestError") closeSign();
    else signProgress({ step: "failed", error: (e as Error).message });
    throw e;
  }

  const hash = signed.hash.toHex() as Hex;
  signProgress({ step: "chain", hash });
  progress({ hash, state: "pending" });
  let block: number | undefined;
  try {
    const done = await new Promise<ISubmittableResult>((resolve, reject) => {
      let unsub: (() => void) | undefined, finished = false;
      const slow = setTimeout(() => progress({ hash, state: "slow" }), slowAfter);
      const stop = setTimeout(() => finish(() => reject(new Error("Still unconfirmed after 10 minutes. Check the hash in the explorer before retrying."))), giveUpAfter);
      const finish = (f: () => void) => { if (finished) return; finished = true; clearTimeout(slow); clearTimeout(stop); unsub?.(); f(); };
      signed.send((r: ISubmittableResult) => {
        if (r.status.isInvalid || r.status.isDropped || r.status.isUsurped) finish(() => reject(new Error(`The node refused the transaction (${r.status.type}).`)));
        else if (r.status.isInBlock || r.status.isFinalized) finish(() => resolve(r));
      }).then((u) => { unsub = u as unknown as () => void; if (finished) unsub(); }, (e) => finish(() => reject(e)));
    });
    const included = done.status.isInBlock ? done.status.asInBlock : done.status.asFinalized;
    block = await api.rpc.chain.getHeader(included).then((h) => h.number.toNumber());
    const paid = done.events.find((e) => e.event.section === "transactionPayment" && e.event.method === "TransactionFeePaid");
    const fee = paid ? BigInt((paid.event.data as unknown as { toString(): string }[])[1]!.toString()) : undefined;
    if (done.dispatchError) throw new Error(`The transaction failed on-chain (${moduleError(api, done.dispatchError)}). Only the network fee was charged.`);
    signProgress({ step: "done", block: block!, paidFee: fee });
    // the review's balance is from before the transaction: read it again, and show no figure if that fails
    void balances(included.toString()).then((b) => signBalance(hash, b.spendable), () => {});
    progress({ hash, state: "confirmed", block: block! });
    return { hash, block: block!, fee };
  } catch (e) {
    const message = (e as Error)?.message ?? String(e);
    signProgress({ step: "failed", error: message, block });
    progress({ hash, state: "failed", ...(block === undefined ? {} : { block }) });
    throw Object.assign(new Error(message), { hash, block });
  }
}
