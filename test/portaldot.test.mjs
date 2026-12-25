// Portaldot Wallet: address rules, the two node reads, the wallet adapter, the review handshake and the signing limits.
// The signing tests use a stand-in node: nothing here holds a key or talks to a network.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

let vite, S, N, W, F, L, Sub, T;
const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) }; };

// the user's testnet account, its 0x address as the chain reports it (reviveApi.address) and public test vectors
const ME = "5FqGjqGutGqtLy7bJxjsYhS6r6LhQSQoFTnJRpWEs74FnXPC", ME_H160 = "0x75EeA3704f9D0f71B51E76f09b7eBC2055735880";
const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY", ALICE_POLKADOT = "15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5";
const EVM = "0xd1AffC3b88E23bCBfF209b36267744f8e2035BFB", EVM_SS58 = "5Goe9HNCyEtz1YLhSUFt79vzSoSqCwPdFzRdxLpQqP6VRqhB";

before(async () => {
  globalThis.localStorage = store(); globalThis.window = globalThis.window ?? {};
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
  [S, N, W, F, L, Sub, T] = await Promise.all(["ss58", "nodeRpc", "portaldotWallet", "signFlow", "walletLog", "substrate", "txerrors"].map((m) => vite.ssrLoadModule(`/src/lib/${m}.ts`)));
});
after(async () => { await vite?.close(); });

test("SS58 and pallet-revive's 0x rules match the chain", () => {
  assert.equal(S.h160Of(S.decodeSs58(ME)), ME_H160);
  assert.equal(S.encodeSs58(S.decodeSs58(ALICE_POLKADOT)), ALICE); // any prefix in, generic prefix out
  assert.equal(S.encodeSs58(S.decodeSs58(ALICE), 0), ALICE_POLKADOT);
  assert.equal(S.encodeSs58(S.evmAccountId(EVM)), EVM_SS58);
  assert.equal(S.h160Of(S.evmAccountId(EVM)), EVM);
  assert.throws(() => S.decodeSs58(ME.slice(0, -1) + "D"));
  assert.throws(() => S.decodeSs58("0x75EeA3704f9D0f71B51E76f09b7eBC2055735880"));
});

// System.Account of ME, as the testnet node returned it on 25 Dec 2026
const ACCOUNT = "0x080000000000000001000000000000009693176a726f020000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000080";

test("an account's balance: total, and what can leave it above the 0.1 POT minimum", () => {
  const a = N.decodeAccount(ACCOUNT);
  assert.deepEqual([a.nonce, a.free, a.reserved, a.frozen], [8, 685487150306198n, 0n, 0n]);
  assert.deepEqual(N.potBalances(a), { total: 685487150306198n, spendable: 675487150306198n });
  assert.deepEqual(N.potBalances(N.decodeAccount(null)), { total: 0n, spendable: 0n });
  assert.deepEqual(N.potBalances({ free: N.MINIMUM - 1n, reserved: 0n, frozen: 0n }), { total: N.MINIMUM - 1n, spendable: 0n });
  assert.deepEqual(N.potBalances({ free: 10n * N.MINIMUM, reserved: 0n, frozen: 4n * N.MINIMUM }), { total: 10n * N.MINIMUM, spendable: 6n * N.MINIMUM });
});

test("someone else's 5… address: only what is certain, otherwise none", async () => {
  const id = Buffer.from(S.decodeSs58(ME)).toString("hex"), real = globalThis.fetch;
  let owner = null, asked;
  globalThis.fetch = async (_url, init) => { asked = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ result: owner }) }; };
  try {
    owner = `0x${id}`;
    assert.equal(await N.nativeAddressOf(ME_H160, async () => 0), ME);
    // the storage key the node itself builds for Revive.OriginalAccount
    assert.deepEqual([asked.method, asked.params[0]], ["state_getStorage", "0x735f040a5d490f1107ad9c56f5ca00d2c56ab6c1f203b345fe5879f81962772375eea3704f9d0f71b51e76f09b7ebc2055735880"]);
    assert.equal(await N.nativeAddressOf(EVM, async () => 0), null); // an entry that does not hash back to this address
    owner = null;
    assert.equal(await N.nativeAddressOf(EVM, async () => 3), EVM_SS58); // has sent EVM transactions: an EVM key
    assert.equal(await N.nativeAddressOf(ME_H160, async () => 0), null); // unused, or a Substrate account below the minimum
    assert.equal(await N.nativeAddressOf("not an address", async () => 9), null);
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    await assert.rejects(N.nativeAddressOf(EVM, async () => 3), /did not answer/);
  } finally { globalThis.fetch = real; }
});

test("the wallet adapter says who is connected and can sign nothing", async () => {
  let watch;
  const list = [{ address: ALICE_POLKADOT, name: "a", type: "sr25519" }, { address: "0x0000000000000000000000000000000000000001", type: "ethereum" }, { address: ME, name: "b" }];
  window.injectedWeb3 = { "portaldot extension": { enable: async () => ({ accounts: { get: async () => list, subscribe: (f) => { watch = f; return () => {}; } }, signer: { id: 1 } }) } };
  const p = W.portaldotProvider;
  assert.equal(await p.request({ method: "eth_chainId" }), "0x190f1ca9");
  const first = await p.request({ method: "eth_requestAccounts" });
  assert.deepEqual(first, [S.h160Of(S.decodeSs58(ALICE))]);
  assert.deepEqual(W.portaldotAccounts().map((a) => a.ss58), [ALICE, ME]); // the Ethereum-type account is left out
  let changes = 0; const on = () => { changes++; };
  p.on("accountsChanged", on);
  W.choosePortaldotAccount(ME);
  assert.deepEqual(await p.request({ method: "eth_accounts" }), [ME_H160]);
  watch([list[0]]);
  assert.equal(W.portaldotAccount().ss58, ALICE);
  assert.equal(changes, 2);
  p.removeListener("accountsChanged", on);
  for (const method of ["eth_sendTransaction", "personal_sign", "eth_signTypedData_v4", "eth_sign"]) await assert.rejects(p.request({ method }), /Use MetaMask or OKX for this/);
  await p.request({ method: "wallet_revokePermissions" });
  assert.equal(W.portaldotAccount(), null);
  window.injectedWeb3 = { "portaldot extension": { enable: async () => ({ accounts: { get: async () => [] } }) } };
  await assert.rejects(p.request({ method: "eth_requestAccounts" }), /shared no account/);
  window.injectedWeb3 = {};
  assert.equal(W.portaldotExtension(), undefined);
});

test("the review handshake: nothing is confirmed without a screen, or once it is closed", async () => {
  const review = { action: "x" };
  assert.equal(await F.askReview(review), false);
  const off = F.subscribeSign(() => {});
  let asked = F.askReview(review); F.confirmReview();
  assert.equal(await asked, true);
  assert.equal(F.signState().step, "wallet");
  asked = F.askReview(review); F.closeSign();
  assert.equal(await asked, false);
  F.confirmReview(); // nothing left to confirm
  assert.equal(F.signState(), null);
  off();
});

test("this browser's record of Portaldot Wallet transactions", () => {
  const tx = { at: "2026-12-25T00:00:00Z", chain: 1, kit: "0xAb", account: "0xCd", action: "buy", id: 3, shares: "1", value: "10", hash: "0x01", status: "pending" };
  L.saveWalletTx(tx); L.saveWalletTx({ ...tx, status: "confirmed", block: 9 }); L.saveWalletTx({ ...tx, hash: "0x02" });
  assert.deepEqual(L.walletTxsFor(1, "0xab", "0xCD").map((t) => [t.hash, t.status]), [["0x02", "pending"], ["0x01", "confirmed"]]);
  assert.deepEqual([L.walletTxsFor(2, "0xab", "0xcd"), L.walletTxsFor(1, "0xab", "0xee")], [[], []]);
  localStorage.setItem("potkit.portaldot.tx", "not json");
  assert.deepEqual(L.readWalletTxs(), []);
});

// ---- signing against a stand-in node -----------------------------------------------------------------------------------
const POT = 10n ** 14n, SLOT = 76_950_000_000_000n, FEE = 4_000_000_000_000n, PRICE = POT / 100n; // 0.01 POT
const num = (v) => ({ toString: () => String(v) });
function node({ dry = [{}], cancel = false, failed = false, chainId = 420420777 } = {}) {
  const seen = { tx: [], dry: 0, signed: 0, sent: 0, reviews: [] };
  const api = {
    consts: { revive: { chainId: num(chainId), nativeToEthRatio: num(10_000) }, balances: { existentialDeposit: num(10n ** 13n) } },
    call: { reviveApi: { call: async () => {
      const d = dry[Math.min(seen.dry++, dry.length - 1)];
      return {
        weightRequired: { refTime: num(1000), proofSize: num(80) },
        storageDeposit: d.refund ? { isCharge: false, asRefund: num(d.refund) } : { isCharge: true, asCharge: num(d.deposit ?? SLOT) },
        maxStorageDeposit: { isCharge: true, asCharge: num(d.refund ? 0 : d.deposit ?? SLOT) },
        result: d.error ? { isOk: false, asErr: { isModule: false, toString: () => d.error } } : { isOk: true, asOk: { flags: { bits: { toNumber: () => (d.reverted ? 1 : 0) } } } },
      };
    } } },
    tx: { revive: { call: (...args) => {
      seen.tx.push(args);
      return {
        paymentInfo: async () => ({ partialFee: num(FEE) }),
        signAsync: async () => {
          if (cancel) throw new Error("Cancelled");
          seen.signed++;
          return { hash: { toHex: () => "0xfeed" }, send: async (cb) => {
            seen.sent++;
            setTimeout(() => cb({ status: { isInBlock: true, asInBlock: "0xb" }, events: [{ event: { section: "transactionPayment", method: "TransactionFeePaid", data: [num("who"), num(123)] } }], ...(failed ? { dispatchError: { isModule: true, asModule: {} } } : {}) }));
            return () => {};
          } };
        },
      };
    } } },
    registry: { findMetaError: () => ({ section: "revive", name: "ContractReverted" }) },
    rpc: { chain: { getHeader: async () => ({ number: { toNumber: () => 77 } }) } },
  };
  const io = (free = 10n * POT, over = {}) => ({ api: async () => api, account: async () => ({ nonce: 0, free, reserved: 0n, frozen: 0n }), review: async (r) => { seen.reviews.push(r); return true; }, sameBytes: () => true, ...over });
  return { seen, io };
}
const call = (over = {}) => ({ kit: "0xE0b17AcE5FF16565C30e08d41667c528478F322A", data: "0x1234", value: PRICE * 10_000n, from: ME, signer: {}, action: "Buy 1 share of invoice #3", amountLabel: "Price of the shares", refused: "The listing changed.", ...over });
const send = (n, c = call(), io = n.io(), events = []) => Sub.sendWithPortaldot(c, (e) => events.push(e.state), io);

test("signs with the dry run's weight and deposit plus 25%, after showing the figures", async () => {
  const n = node(), events = [];
  assert.deepEqual(await send(n, call(), n.io(), events), { hash: "0xfeed", block: 77, fee: 123n });
  const [kit, value, weight, depositLimit, data] = n.seen.tx.at(-1);
  assert.deepEqual([kit, value, weight, depositLimit, data], [call().kit, PRICE, { refTime: 1250n, proofSize: 100n }, (SLOT * 125n) / 100n, "0x1234"]);
  const [r] = n.seen.reviews;
  assert.deepEqual([r.action, r.amount, r.deposit, r.fee, r.account], ["Buy 1 share of invoice #3", PRICE, SLOT, FEE, ME]);
  assert.equal(n.seen.dry, 2); // again after the review
  assert.deepEqual(events, ["pending", "confirmed"]);
});

test("the wallet does not open when funds, the dry run, the bytes or the chain are wrong", async () => {
  const need = PRICE + SLOT + FEE, minimum = 10n ** 13n;
  const short = node();
  await assert.rejects(send(short, call(), short.io(minimum + need - 1n)), (e) => T.isNoGas(e.message) && /0\.1 POT minimum|0\.1 tPOT minimum/.test(e.message));
  assert.deepEqual([short.seen.reviews.length, short.seen.signed], [0, 0]);
  const exact = node();
  await send(exact, call(), exact.io(minimum + need)); // exactly enough is enough
  assert.equal(exact.seen.signed, 1);
  for (const [setup, over, expected] of [
    [{ dry: [{ reverted: true }] }, {}, /The listing changed/],
    [{ dry: [{ error: "revive.TransferFailed" }] }, {}, /dry run was refused \(revive\.TransferFailed\)/],
    [{}, { sameBytes: () => false }, /different bytes/],
    [{ chainId: 1 }, {}, /does not match this app's network/],
  ]) {
    const n = node(setup);
    await assert.rejects(send(n, call(), n.io(10n * POT, over)), expected);
    assert.deepEqual([n.seen.reviews.length, n.seen.signed], [0, 0], String(expected));
  }
  const odd = node();
  await assert.rejects(send(odd, call({ value: PRICE * 10_000n + 1n })), /more than 14 decimals/);
  await assert.rejects(send(odd, call({ signer: null })), /not connected/);
  assert.equal(odd.seen.signed, 0);
});

test("no signature when the review is refused, when things change during it, or when the wallet cancels", async () => {
  const no = node();
  await assert.rejects(send(no, call(), no.io(10n * POT, { review: async () => false })), (e) => T.isUserRejected(e));
  assert.equal(no.seen.signed, 0);
  const moved = node({ dry: [{}, { deposit: SLOT + 1n }] });
  await assert.rejects(send(moved), /deposit changed/);
  assert.equal(moved.seen.signed, 0);
  const gone = node({ dry: [{}, { reverted: true }] });
  await assert.rejects(send(gone), /The listing changed/);
  assert.equal(gone.seen.signed, 0);
  const cancelled = node({ cancel: true });
  await assert.rejects(send(cancelled), (e) => T.isUserRejected(e));
  assert.equal(cancelled.seen.sent, 0);
});

test("a failure in the block is reported with its hash", async () => {
  const n = node({ failed: true }), events = [];
  await assert.rejects(send(n, call(), n.io(), events), (e) => e.hash === "0xfeed" && e.block === 77 && /revive\.ContractReverted/.test(e.message));
  assert.deepEqual(events, ["pending", "failed"]);
});

test("a claim shows the returned deposit and the payout, and needs only the fee", async () => {
  const n = node({ dry: [{ refund: SLOT }] });
  await send(n, call({ value: 0n, receive: POT * 10_000n }), n.io(10n ** 13n + FEE));
  const [r] = n.seen.reviews;
  assert.deepEqual([r.amount, r.deposit, r.refund, r.receive], [0n, 0n, SLOT, POT]);
  assert.equal(n.seen.tx.at(-1)[3], 0n);
});

test("after a signature the panel's balance is the new one, or none if it cannot be read", async () => {
  const off = F.subscribeSign(() => { if (F.signState()?.step === "review") F.confirmReview(); });
  const held = (free) => ({ nonce: 0, free, reserved: 0n, frozen: 0n }), minimum = 10n ** 13n;
  for (const readable of [true, false]) {
    const n = node(), at = [];
    const account = async (_id, block) => { at.push(block); if (block && !readable) throw new Error("no answer"); return held(block ? 3n * POT : 10n * POT); };
    await send(n, call(), n.io(10n * POT, { account, review: F.askReview }));
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(at, [undefined, undefined, "0xb"]); // before the review, after it, and in the block that included it
    const s = F.signState();
    assert.deepEqual([s.step, s.review.spendable, s.spendableAfter], ["done", 10n * POT - minimum, readable ? 3n * POT - minimum : undefined]);
    F.signBalance("0xanother", 1n); // a late answer for an earlier transaction changes nothing
    assert.equal(F.signState().spendableAfter, s.spendableAfter);
    F.closeSign();
  }
  off();
});
