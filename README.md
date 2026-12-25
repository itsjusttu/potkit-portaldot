# PotKit - invoice shares on Portaldot V3

**Links:** [Live app](https://app.potkit.pro) · [Website](https://potkit.pro) · [Demo video](https://youtu.be/Cr7XRDwAU6g) · [X](https://x.com/potkitpro). Since 19 Dec 2026 the live app and website run the **mainnet** contract described here. The demo video shows the hackathon build (**v1**).

**Track:** Ecosystem DApps (RWA tokenisation) · Portaldot Hacker House 2026

PotKit records an unpaid invoice on-chain with a face value, an optional due date and a fixed number of whole shares. The issuer can sell shares at a fixed price for native tPOT today; when the debtor pays exactly the face value into the contract, each holder claims a pro-rata part. It is **one hand-written Yul contract of 1,096 bytes** with no backend and no admin.

**The contract in this repository is PotKit D**, the minimal version built for mainnet (see [Versions](#versions)).

| | |
|---|---|
| Testnet contract (D) | `0xE0b17AcE5FF16565C30e08d41667c528478F322A` (chain 420420777, block 952358) |
| **Mainnet contract (D)** | `0x3c26351Ad8b9DC7Bb4F837c5B921879C35e20fb7` (chain 780780777, block 1575254); see [Mainnet deployment](#mainnet-deployment-19-dec-2026) |
| Audit | **Unaudited.** No one other than the author has reviewed the contract, and it cannot be changed after deployment |
| Limits | Issuer-provided information is not verified. Payment is not guaranteed |

## Versions
| Version | What it is | Status |
|---|---|---|
| v1 | The hackathon build: receipt NFT, ERC-20 shares, vault, settlement and market in one contract (3,910 bytes) | Testnet `0x3c26351ad8b9dc7bb4f837c5b921879c35e20fb7`, deployed 19 Oct 2026; behind the live app until 19 Dec 2026 |
| v2 / v2.1 | Fixes: exact settlement, depositor-only redeem, `claimFor`, credit and `withdraw`, a 30-day grace period (4,381 bytes) | Tested on the testnet, 26 Nov to 9 Dec 2026. Source at commit `5f71f33` |
| **D** | The minimal contract for mainnet (1,096 bytes) | Run through one full cycle on the testnet, 18 Dec 2026. **On mainnet since 19 Dec 2026** |

## How it works
1. **Issue (create and lock):** any wallet calls `issue(units, face, due, kind, note)`. One transaction records the invoice and gives the caller all of its shares. The terms cannot be changed. The note and kind are kept only in the transaction's event log.
2. **List and buy:** a holder calls `list(id, price, amount)`; the shares go into escrow in the contract. A buyer calls `buy(id, seller, amount)` for all or part of them and sends exactly `price × amount`; the seller is paid in the same transaction. One listing per seller and invoice. `cancel(id)` closes your own listing, returns the unsold shares and refunds the listing's storage deposit.
3. **Settle:** anyone calls `settle(id)` sending **exactly** the face value, once. Listing and buying stop. Nobody is compelled to make this payment.
4. **Claim:** each holder calls `claim(id)` whenever they like. It burns all of the caller's shares and pays their part of the pool. A seller with an open listing cancels it first.
5. **Redeem:** only the issuer can remove the record: before settlement while holding every share, after settlement once every share has been claimed.

```mermaid
sequenceDiagram
  participant I as Issuer
  participant K as PotKit
  participant B as Investor / debtor
  I->>K: issue(units, face, due, kind, note)
  I->>K: list(id, price, amount)
  B->>K: buy(id, seller, amount) + tPOT
  K-->>I: tPOT paid directly
  B->>K: settle(id) + face value
  Note over K: settled, trading closed
  B->>K: claim(id)
  K-->>B: pro-rata tPOT
  I->>K: claim(id)
  K-->>I: pro-rata tPOT
  I->>K: redeem(id)
  Note over K: record cleared
```

## What was removed since v2.1, and why
Portaldot V3 charges a **storage deposit** for every byte of deployed code, and the deploy deposit is **permanent**: a testnet test on 18 Dec 2026 found that self-destruct returns a contract's balance but leaves its code, storage and deposit in place. So every byte is money that does not come back. Cutting the contract from 4,381 to 1,096 bytes took the deploy from **72.19 to 19.84 tPOT** (both measured on the testnet at the same deposit rates).

| Removed | What that means now |
|---|---|
| Receipt NFT (ERC-721, `tokenURI`) | An invoice is a record in the contract. `/api/r?id=N` still returns it as JSON |
| ERC-20 share tokens | Shares are balances inside PotKit: whole numbers, not visible in wallets, **no transfers between wallets** |
| Minter permissions | **Anyone can create an invoice.** The issuer address is the one thing the chain vouches for, so the app labels and filters invoices by it |
| Separate mint and lock | One `issue` transaction |
| View functions and `Lens.sol` | The app reads storage with `eth_getStorageAt` and takes notes and history from event logs |
| Revert reasons | A refused call fails without a message; the app checks the same conditions before asking you to sign |
| `claimFor` and the 30-day grace period | Nobody can claim for another wallet (see [Known lock case](#known-lock-case)) |
| `withdraw` / credit for failed payments | A payment to an address that refuses tPOT reverts the whole transaction |

## Try it
None of these need test tokens; reading needs no wallet. The quickest look is the live app, [app.potkit.pro](https://app.potkit.pro), which reads the mainnet contract.
1. **Read the testnet contract:**
   ```bash
   npm install
   npm run dev      # then open http://localhost:8080/app?kit=0xE0b17AcE5FF16565C30e08d41667c528478F322A
   ```
   Dashboard, Explore and Verify read from Portaldot V3. The two invoices of the test cycle are redeemed, so none is open.
2. **Check the on-chain evidence:** [Testnet evidence](#testnet-evidence).
3. **Run it on a local chain with sample data:**
   ```bash
   npx ganache --chain.chainId 420420777 --wallet.deterministic    # terminal 1: local chain, in memory
   npm run compile && node scripts/seed-local.mjs                  # terminal 2: prints {"kit":"0x…","alice":"0x…","bob":"0x…"}
   VITE_KIT=<kit from terminal 2> VITE_RPC_URL=http://localhost:8545 npm run dev   # terminal 3: open /app
   ```
   To transact, add the local network in MetaMask (RPC `http://localhost:8545`, chain ID `420420777`) and import a Ganache deterministic account. Restarting Ganache resets the chain.

## On-chain cost (Portaldot storage deposit)
Measured on the testnet on 18 Dec 2026. Each figure includes the gas fee; the deposit part was read from the chain's `balances.Held` / `Released` events.

| Action | Signer pays (tPOT) | What comes back later |
|---|---:|---|
| **Deploy PotKit** (once) | **19.84** (19.72 deposit + 0.12 fee) | nothing: permanent |
| First invoice on a new contract | 3.11 | 2.31; the invoice counter's 0.77 stays |
| **Each later invoice** | **2.34** | **2.31** |
| List shares | 0.79 | about 0.75, when the listing is cancelled |
| Buy shares (first purchase of that invoice) | 0.79 (plus the price) | about 0.75, when the buyer claims |
| Settle | 0.016 (plus the face value) | nothing |
| Claim, cancel | 0.015 fee | each returns a slot: the balance goes up by about 0.75 |
| Redeem | 0.015 fee | the balance goes up by 1.52 after a sale and settlement, 2.29 if the shares never moved |

The 2.31 of an invoice is three storage slots: two for the record (1.54, returned by `redeem`) and one for the issuer's share balance (0.77, returned when it is emptied). A slot's deposit is refunded to whoever signs the transaction that clears it, so PotKit lets each slot be cleared only by the wallet that created it. Listing and cancelling move shares between your balance slot and the listing slot, so they return or charge a slot only when one of the two empties or is created: listing everything you hold costs about the fee alone, and so does cancelling a listing that gives you back all your shares.

The deploy figure is for code the chain has not stored yet. Deploying the same code again costs less: the testnet's estimate after this deploy was 5.94 tPOT.

**Mainnet** has the same deposit rates (0.012 per byte, 0.03 per item). The deploy there cost **19.84 POT**, the same as on the testnet, and the first invoice **3.12 POT** (19 Dec 2026); the other actions have not been measured on mainnet.

**Wallet fee display.** On Portaldot the gas estimate includes the storage deposit, so the gas *limit* is worth real money. For every write the app sets the limit to the estimate + 20% (less if that would exceed your balance, never below the estimate) and passes the chain's gas price with a zero tip.

## Known lock case
**A holder who never claims keeps about 1.54 POT of that issuer's storage deposit locked.** `redeem` after settlement requires every share to have been claimed, and only the holder can claim. A lost key, a contract that refuses tPOT, or shares left in a listing that is never cancelled have the same effect, and a holder can do it on purpose. **Nobody else's funds are at risk:** the holder's money stays claimable by the holder, and other holders, sellers and invoices are not affected.

The related case before payment: if the debtor **never pays**, the issuer can redeem only by holding every share again (buying them back from holders who list them). Until then the issuer's record deposit stays, and so does the deposit of each holder's share slot (about 0.77), which a holder gets back only by selling.

## Safety properties
| Concern | What the contract does |
|---|---|
| Who can take the settlement money | Only the holder of the matching shares, by `claim`. There is no owner, pause or admin function |
| Wrong payment | `settle` takes exactly the face value, once; a wrong amount is refused. POT sent with a call that takes none is refused |
| Rounding | Payouts use cumulative rounding and add up exactly to the face value once all shares are claimed. A single claim can differ by 1 wei with the claim order |
| Re-entrancy | State is written before any POT is sent, and the payment is the last call |
| A payee that refuses POT | The whole transaction reverts. It can block only that wallet's own claim or listing |
| Double selling | Listed shares leave the seller's balance |
| Removing an invoice | Issuer only, and only while holding every share (unpaid) or after all are claimed (paid) |
| Storage deposits | Each slot is cleared only by the account that created it |

## Architecture
```mermaid
flowchart LR
  WALLET["EVM wallet"] --> REACT["React app + viem"]
  REACT -- "transactions" --> RPC["Portaldot V3 EVM RPC"]
  REACT -- "eth_getStorageAt, eth_getLogs" --> RPC
  RPC --> KIT["PotKit.yul<br/>(one contract)"]
  META["api/r.ts<br/>invoice JSON"] -- "storage and logs" --> RPC
  REACT -. "request test gas" .-> FAUCET["api/faucet.ts"]
```
The storage layout and the ABI are documented at the top of [contracts/PotKit.yul](contracts/PotKit.yul) and in [contracts/IPotKit.sol](contracts/IPotKit.sol). Limits: 1 to 10¹² whole shares; face value and price per share below 2⁹⁶ wei; due date 0 (none) or in the future.

## Assumptions & limitations
- **Unaudited.**
- Invoice notes and terms are whatever the issuer typed. Nothing verifies the invoice, the delivery, the debtor, the debtor's consent or legal enforceability. There is no oracle, KYC or credit check. Anyone can create a fake invoice.
- A share is a pro-rata claim on the POT the contract receives for that invoice. It is not legal ownership of the invoice or a guaranteed return.
- The contract does not know which wallet is the real debtor. The pay page offers an optional off-chain EIP-712 acknowledgement, which only shows which wallet signed.
- The contract does not read the due date when someone buys, so it accepts a purchase on an overdue, unpaid invoice. The app hides Buy on overdue listings as a product rule.
- Notes, kinds, the list of listings and the history come from event logs. If the RPC drops old logs, the app cannot show them; balances and money are unaffected.
- Event times are estimated from block numbers (about six seconds per block) and labelled approximate.

## Default / overdue handling
An unpaid invoice past its due date is shown as **Overdue**. This is computed by the app; nothing happens on-chain. There is no penalty, collateral, forced repayment or compensation. A late `settle` is still accepted, and holders cannot claim until then.

## Who guarantees the debtor pays?
Nobody. Payment is a credit risk on the issuer and the debtor, and buyers should price it as one. The app shows the issuer's address and record, labels everything as issuer-provided, marks invoices paid from the issuer's own wallet (a hint only: an issuer can pay from a second wallet) and hides Buy on overdue invoices.

## Networks
The network is read from **one table**, `src/lib/netconfig.js`, by the app, `api/r.ts` and `api/faucet.ts`. `VITE_NETWORK` picks the entry (default `testnet`); `VITE_CHAIN_ID`, `VITE_CHAIN_NAME`, `VITE_NATIVE_SYMBOL`, `VITE_RPC_URL` and `VITE_TOKEN_SYMBOL` override single values (see `.env.example`).

| | Testnet (`testnet`) | Mainnet (`mainnet`) |
|---|---|---|
| Name | Portaldot V3 Testnet | Portaldot Mainnet (our label; the Substrate chain is "PortaldotV3 Live") |
| EVM chain ID | 420420777 | **780780777** |
| EVM RPC | `https://test-evm-rpc-v3.portaldot.dev` | `https://live-evm-rpc-v3.portaldot.dev` (no backup URL known) |
| Substrate node | `wss://test-node-v3.portaldot.dev` | `wss://live-v3-node.portaldot.dev` |
| Runtime spec (18 Dec 2026) | 3003 | 3002 |
| Token | tPOT (wallets: tPOTv3) | POT (wallet symbol to be confirmed) |
| Storage deposit | 0.012 per byte, 0.03 per item | the same |
| PotKit address | `0xE0b17AcE5FF16565C30e08d41667c528478F322A` (D) | `0x3c26351Ad8b9DC7Bb4F837c5B921879C35e20fb7` (D) |

The app reads the contract from `?kit=0x…` in the address, else `VITE_KIT`, else (mainnet only) the network table's `kit`. Links the site makes name the contract only when it is not the one the app opens by itself, and an old `?kit=` link to that one is shortened in the address bar. When a link opens any other contract, the app says so on every page and switches buying and paying off: the deployer of such a contract can invent its history. The landing page reads the table's `kit`, else `VITE_KIT`. An entry that lacks its chain id or RPC makes the app and the functions stop with a message naming what is missing. Testnet wording ("test tokens", "no real value") is shown only on the testnet; on mainnet the app says that the software is unaudited and the funds are real.

### Checked on the mainnet RPC (read-only, 18 Dec 2026)
| What | Result |
|---|---|
| `eth_chainId` / `net_version` | `0x2e89c4e9` / `780780777` |
| Substrate genesis hash (`chain_getBlockHash(0)`) | `0x6e7f1f24628d2fa3a1ac81a8b45157c63b1037fee4123a7664aae2c55cdbbc36`, the one the Portaldot team gave. The EVM view's block 0 has another hash, so do not compare the two |
| Gas price | 5,000 wei |
| Decimals | The node reports 14; `NativeToEthRatio` is 10,000, so the EVM view uses 18, as on the testnet |
| `eth_getLogs` range | No limit seen over the whole chain; every answer was empty (no contract events then), so a limit on the number of results could not be tested |
| Deploy estimate (D) | `eth_estimateGas`: 20.15 POT. Nothing was signed or sent |

### Mainnet deployment, 19 Dec 2026
| What | Value |
|---|---|
| Contract | `0x3c26351Ad8b9DC7Bb4F837c5B921879C35e20fb7` |
| Transaction | `0x38a7dfda230fdfa0f6a0f7b66854ff3f80f77c3b43a6eeacc5322294efedbc6a` |
| Block and time | 1575254, 2026-12-19 05:18:36 UTC |
| Cost | 19.84 POT: 13.992 code deposit + 5.7276 contract deposit + 0.121 fee. The wallet went from 27 to 7.16 POT |
| Code | 1,096 bytes, keccak-256 `0xc0684968515f8ebee9261d5e32a9f841638af2443c053066d0a356bc11127993`: equal to the build in this repository and to the testnet contract |

The deploy transaction's data equals the testnet deploy's, byte for byte. It was signed in a browser wallet from the app's **Issue → Deploy** button. **Demo invoice #1** (19 Dec 2026, block 1575517, tx `0x251b5e8c4e4547c18ab0dd281d07c0a46ba75dc721da851a78f57bc7f632139d`): face value 1 POT, 100 shares, due 18 Jan 2027, issued by the author's wallet. It is illustrative, not a real receivable. [Verify it](https://app.potkit.pro/?tab=verify&id=1). Creating it cost 3.12 POT: 3.078 deposit (four storage slots, the first of them the invoice counter) and 0.041 fee.

The address is the same as that of the **v1 testnet kit**, because each was the deploying wallet's first transaction on its chain. They are different contracts on different chains: always check the chain ID.

**Running a mainnet build:** set `VITE_NETWORK=mainnet`, `VITE_KIT=0x3c26351Ad8b9DC7Bb4F837c5B921879C35e20fb7` and `VITE_FROM_BLOCK=1575254`. Without `VITE_KIT` a mainnet build uses the recorded address above, so it never offers **Issue → Deploy** and cannot pay for a second contract by accident. Still open: the symbol wallets should show for POT, an explorer that resolves EVM transaction hashes, how to map an account on mainnet, and whether the node console works with the live node for block links.

## Testnet evidence
### PotKit D, 18 Dec 2026
Contract `0xE0b17AcE5FF16565C30e08d41667c528478F322A` on chain 420420777. Its on-chain code equals the build in this repository. All transactions were signed in a browser wallet from `scripts/testnet` and read back with `eth_getTransactionReceipt` (status success). A is the issuer, B the buyer and debtor. Times are block timestamps in UTC.

| Step | Block | Time | Transaction hash |
|---|---:|---|---|
| Deploy | [952358](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952358) | 16:01:00 | `0x40bfcf76963cfc8eb381f7eca502a3979c6ad4c4f60ada3007054eb1445ddc7a` |
| A: issue invoice #1 (100 shares, face 1 tPOT) | [952360](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952360) | 16:01:12 | `0xd9292852881bb3fdbfc8314d404fdd7410c5ce2d8cdc61e1e2f3c379fee742cd` |
| A: list 40 at 0.009 | [952362](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952362) | 16:01:24 | `0x0e343e659a772a1822f011081390ad95137fa1fadbb4e0e1f4158c76d1b568c4` |
| B: buy 40 (0.36 tPOT) | [952393](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952393) | 16:04:30 | `0x908355fe4fad206261c16ce0407548d4fdd3d09d73e88c0fa651f7a84993edea` |
| B: settle (1 tPOT) | [952395](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952395) | 16:04:42 | `0xe932049f8758a2b55fbd3cffc78e869faced2752c5f20b342f929ce3d8af6ee8` |
| B: claim (0.4 tPOT) | [952405](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952405) | 16:05:42 | `0x9b378f801f785df1f07720d05a48a37e91f68e3e44472242df15a60b70d7e175` |
| A: close the sold-out listing | [952413](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952413) | 16:06:30 | `0xcb30bcfac75f52f0972dea2e14536e7f01ef94f1001671a38d8240bc1d610187` |
| A: claim (0.6 tPOT) | [952415](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952415) | 16:06:42 | `0xae8769e5bc1bf6ccdb29e8118c4d11fcf5cbabdda47e23167fc341b0fe6eb4bd` |
| A: redeem #1 | [952417](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952417) | 16:06:54 | `0x537a88c85ebf10a28c60c956ecf259a3e4260611c7d18ae18f5e370ca20d91e6` |
| A: issue invoice #2 | [952419](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952419) | 16:07:06 | `0x3bc6993c320af7b50778a30487acc353bb0d537d0973d9c7ce25da60a0300f13` |
| A: redeem #2 | [952421](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/952421) | 16:07:18 | `0xf1cd61734a7c4c6577fd9d4d55183352f21719d8a6cac7d23348eb76f5e56701` |

After the cycle the contract held 0 wei and every record, share and listing slot read 0. Refused cases (wrong settle amount, claim before settlement, buying more than listed, cancel by a non-seller, redeem by a non-issuer or too early, buy, list or settle after settlement, a second claim) were replayed with `eth_call` at the cycle's blocks: each was refused, and valid calls at the same blocks were accepted.

### v1 recorded run, 19 Oct 2026
The end-to-end run for the v1 kit `0x3c26351ad8b9dc7bb4f837c5b921879c35e20fb7` (3,910 bytes), the one behind the live app until 19 Dec 2026. Each hash was re-checked against the public RPC (status `0x1`, sent to the kit); times are block timestamps in UTC.

| Step | Block | Time (UTC) | Transaction hash |
|---|---:|---|---|
| Deploy kit | [97421](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/97421) | 2026-10-19 03:15:12 | [`0x5ce8a4a4661025a4cac0fe059dd3f10b111a05890c4530abb5d6490c9bf41614`](https://pindex.onrender.com/app/?q=0x5ce8a4a4661025a4cac0fe059dd3f10b111a05890c4530abb5d6490c9bf41614) |
| Mint receipt #1 | [97600](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/97600) | 2026-10-19 03:33:06 | [`0x734848b6b369f4b54fd204f0fe96253bab46bb6cd73ff495f5f36bba2bcd7bee`](https://pindex.onrender.com/app/?q=0x734848b6b369f4b54fd204f0fe96253bab46bb6cd73ff495f5f36bba2bcd7bee) |
| Lock + terms + issue 100 shares | [97632](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/97632) | 2026-10-19 03:36:18 | [`0x6b36874b7e82cb29098017292314243aea17accc1825169b6ea81223637a846d`](https://pindex.onrender.com/app/?q=0x6b36874b7e82cb29098017292314243aea17accc1825169b6ea81223637a846d) |
| List 90 shares @ 0.009 tPOT | [97654](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/97654) | 2026-10-19 03:38:30 | [`0x36d70079020ad47a3b7350794c706bc68a87980cac1e08789a0516f4cc7ede4d`](https://pindex.onrender.com/app/?q=0x36d70079020ad47a3b7350794c706bc68a87980cac1e08789a0516f4cc7ede4d) |
| Buy 90 shares (0.81 tPOT) | [97684](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/97684) | 2026-10-19 03:41:30 | [`0xd9adf39c377817b8761e9e48814ba18c605dd464e9e3fd7515b9fbab8b930cb5`](https://pindex.onrender.com/app/?q=0xd9adf39c377817b8761e9e48814ba18c605dd464e9e3fd7515b9fbab8b930cb5) |
| Settle (debtor pays 1 tPOT) | [97706](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/97706) | 2026-10-19 03:43:42 | [`0xa3c4e3920fc77a62d5c6c9902994285ff22345f92feb69e824d6583db81df25c`](https://pindex.onrender.com/app/?q=0xa3c4e3920fc77a62d5c6c9902994285ff22345f92feb69e824d6583db81df25c) |
| Claim (investor, 0.9 tPOT) | [97713](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/97713) | 2026-10-19 03:44:24 | [`0x41e96b79547671cf597ee0c3f7b27635fbfaf82c55b8b1231cecf47b640dd557`](https://pindex.onrender.com/app/?q=0x41e96b79547671cf597ee0c3f7b27635fbfaf82c55b8b1231cecf47b640dd557) |
| Claim (issuer, 0.1 tPOT) | [97719](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/97719) | 2026-10-19 03:45:00 | [`0x83cc9d7f3606d28e9cdd4c9dcd58525731987b79ffdf404a1952dd2bcf420e66`](https://pindex.onrender.com/app/?q=0x83cc9d7f3606d28e9cdd4c9dcd58525731987b79ffdf404a1952dd2bcf420e66) |
| Redeem paid receipt NFT | [97722](https://node-console.portaldot.dev/?rpc=wss%3A%2F%2Ftest-node-v3.portaldot.dev#/explorer/query/97722) | 2026-10-19 03:45:18 | [`0x8e4f7704cce8d0224116c855f5789a5ef18260714a9520eddb00ed4e0cdf1b89`](https://pindex.onrender.com/app/?q=0x8e4f7704cce8d0224116c855f5789a5ef18260714a9520eddb00ed4e0cdf1b89) |

The node console opens block numbers but cannot resolve an EVM transaction hash; the community explorer [Pindex](https://pindex.onrender.com) does (all nine v1 hashes were checked on it on 2026-10-30). The D hashes above have not been checked on Pindex.

### v2 and v2.1 runs
Every transaction of these runs is in [DEVLOG.md](./DEVLOG.md).

| Run | What it shows | DEVLOG section |
|---|---|---|
| v2, 26 Nov 2026, blocks 636480–637403 | 16 transactions and 14 `eth_call` checks. Found that storage-deposit refunds go to whoever signs the clearing transaction | *v2 on the testnet* |
| v2.1 (10-minute grace build), 27–28 Nov 2026 | Both sides of the grace period. Contract `0xf9f626ef008eff5684fe3842dd2ed0a71ce9e743` | *v2.1 on the testnet* |
| Deposit cut measurement, 9 Dec 2026 | The v2.1 build deployed for 72.19 tPOT (359.12 before the cut). Contract `0x445bdee678e1ffb67e853e079c4658175067bb37` | *Deposit cut measurement* |

## Run guide

### 1. Local dev
Requires Node.js 20+.
```bash
npm install
npm test        # compiles the contract, then runs the suite in test/ (118 tests as of 24 Dec 2026)
npm run dev     # open the URL Vite prints (http://localhost:8080 by default)
npm run build   # type-check + production build into dist/
```
The tests cover the contract on a local Ganache chain (every refused case, exact payouts, recipients that refuse POT, re-entrancy, a randomised lifecycle), the app's read and write functions, the faucet, network switching and formatting. Ganache does not charge storage deposits, so deposit figures can only be evidenced on the testnet.

### 2. Add Portaldot V3 Testnet to MetaMask
MetaMask → network selector → **Add network → Add a network manually**:

| Field | Value |
|---|---|
| Network name | Portaldot V3 Testnet |
| RPC URL | `https://test-evm-rpc-v3.portaldot.dev` |
| Chain ID | `420420777` |
| Currency symbol | `tPOTv3` (wallets need 18 decimals; the node's own unit has 14, the Ethereum RPC scales it) |

(Or press **Switch to Portaldot V3** in the app: it adds the network for you.)

### 3. Map your account and fund gas
Portaldot gas is paid by the **mapped** Substrate account, not the 0x address directly.
1. Open the [node console](https://node-console.portaldot.dev/) → Developer → Runtime calls → `reviveApi` → `accountId` and enter your 0x address.
2. Fund that mapped account with tPOTv3 (ask the Portaldot team on Discord; the PotKit faucet is closed. See the [testnet guide](https://github.com/ItsCogumellum/portaldot-v3-testnet-guide)).
3. A plain transfer to a 0x address credits its mapped account. A buyer/debtor wallet needs about 3 tPOT for the demo below; the issuer about 4, plus about 6 to deploy its own contract on the testnet.

### 4. Use a contract
Open `/app?kit=0xE0b17AcE5FF16565C30e08d41667c528478F322A`, or deploy your own with **Issue → Deploy** (shown when no contract is configured; permanent; about 6 tPOT on the testnet, where this code is already stored). To bake an address into a hosted build, set `VITE_KIT` and `VITE_FROM_BLOCK` (see `.env.example`) and rebuild. The old names `VITE_RECEIPT` / `VITE_VAULT` / `VITE_MARKET` are still read.

### 5. Demo script (about 3 minutes)
1. **Issue:** note *"Invoice 042 — content delivery"*, 100 shares, face value 1 tPOT, due in about 2 days → **Due soon**.
2. **Trade → List** 90 shares at 0.009 tPOT (a 10% discount for cash now).
3. Switch to wallet B and buy 90 shares (0.81 tPOT goes to the seller).
4. Wallet B as debtor → **Explore → Pay**: exactly 1 tPOT → **Settled**.
5. B claims 0.9 tPOT. A closes the sold-out listing and claims 0.1 tPOT.
6. A **redeems** the invoice and gets the record's storage deposit back. Show **Verify**.

## App and website
`/` is the landing page (light, with a muted hero video); its figures are read from the chain by the visitor's browser. The app lives at **`/app`**: Dashboard, Issue, Trade, Explore, Portfolio, History, Profile and Verify, plus a pay page for debtors (`?tab=pay&id=N`). It is light by default with an optional dark theme. Every on-chain write shows a step panel: approve in the wallet, sent, confirmed or failed. Explore and Verify need no wallet.

## Hosting on Vercel
`vercel.json` rewrites every path except `/api/*` to `index.html`. Redeploy with `vercel --prod`.

`GET /api/r?id=N` (`api/r.ts`) returns invoice N as JSON, read from the contract's storage and event log for the address in `VITE_KIT` (override with `&kit=0x…`).

A hostname that starts with `app.` renders the app at `/`. To set that up, add `app.yourdomain.com` under Vercel → Settings → Domains and the CNAME record it shows.

## Gas faucet
The production faucet is **closed**; test tokens come from the Portaldot team. The code (`api/faucet.ts`, a Vercel Function) is kept for self-hosting: create a new wallet used only for the faucet, fund its mapped account with a small amount, and set `FAUCET_PRIVATE_KEY` in the Vercel environment (never with a `VITE_` prefix, which would ship it to browsers). Optional: `FAUCET_AMOUNT`, `FAUCET_THRESHOLD`, `FAUCET_MAX_PER_HOUR`, and Vercel KV / Upstash Redis so rate limits hold across instances. Limits are one request per address and per client IP a day and a global hourly cap; without KV they reset on a cold start. There is no captcha. Testnet only.

## Layout
```
contracts/   PotKit.yul (the contract), IPotKit.sol (ABI), test/, v30/ (reference)
scripts/     compile.mjs, seed-local.mjs (local sample data), testnet/ (signing helper used for the D cycle)
api/         r.ts (invoice JSON), faucet.ts
src/lib/     netconfig.js (network table), network.ts, chain.ts (viem, storage reads)
src/         App.tsx, Landing.tsx, lp/ (landing), tabs/ (app views), docs/ (guides), styles/
test/        node:test suites
```
Contract builds generate `src/generated/` (`npm run compile`, pinned `solc` 0.8.28, EVM `paris`, no metadata).

## Roadmap
- An optional on-chain debtor acknowledgement and dispute, issuer reputation, and document verification without pretending that on-chain metadata is proof.
- A default and recovery policy, including partial payments.
- Refusing purchases after the due date, and an answer to the lock case that is worth its deposit.
- An indexer, optional stablecoin settlement, and compliance integrations.
- Portaldot Wallet, later step: a server-side index of its transactions, so they appear in shared history and charts (today they are saved only in the signer's browser).

## For Portaldot builders
What building PotKit taught us about V3 (pallet-revive).

| Item | How it behaves | What PotKit does |
|---|---|---|
| Deployed code | Deposit per byte (0.012), and it does not come back: self-destruct leaves code, storage and deposit in place | One 1,096-byte Yul contract |
| New storage slot | 0.7695, refunded to whoever signs the transaction that clears it | Packed fields, notes in event logs only, each slot cleared only by its creator |
| Gas limit | The estimate includes the deposit, so the limit is worth real money | Limit = estimate + 20%, the chain's gas price, zero tip |
| Reading state | View functions cost code | `eth_getStorageAt` with slots computed off-chain, plus event logs |

- **Mapped account.** Gas is paid by the mapped Substrate account of your 0x address (`reviveApi` → `accountId`).
- **Explorers.** The node console opens block numbers only; Pindex resolves EVM transaction hashes on the testnet.
- **RPC quirks.** Old log ranges can be discarded, and the public gateway sometimes answers 503 without CORS headers. The app scans in windows of at most 100,000 blocks, narrows them if refused, retries gateway failures and says when a scan is incomplete.

## Third-party software and assets
No third-party Solidity or Yul code is used in the contract (`PotKit.yul` is original). The web app and tooling use:

| Package | Version | License | Use |
|---|---|---|---|
| react, react-dom | 19.x | MIT | UI |
| viem | 2.57 | MIT | RPC, ABI encoding, wallet calls |
| @noble/hashes | 1.8 | MIT | blake2b for `5…` addresses and node storage keys |
| @polkadot/api | 16.5 | Apache-2.0 | Portaldot Wallet signing (`revive.call`); loaded only when that wallet is connected |
| @privy-io/react-auth | 3.50.0 (pinned) | Apache-2.0 | optional wallet connect; loaded only when `VITE_PRIVY_APP_ID` is set, signing stays in the app's own code |
| @stripe/stripe-js | 1.54.2 | MIT | required by the Privy bundle at build time; PotKit takes no payments |
| lenis | 1.3 | MIT | still listed in package.json; not imported by the current pages |
| vite, @vitejs/plugin-react | 7.x / 5.x | MIT | build tooling |
| typescript | 5.9 | Apache-2.0 | type checking |
| solc (solc-js) | 0.8.28 | MIT | compiling Yul / Solidity |
| ganache | 7.9 | MIT | local test chain |

Assets: wallet logos are bundled locally (see `src/assets/wallets/SOURCES.md`: web3icons MIT, simple-icons CC0; trademarks belong to their owners). Fonts Fraunces, Inter and IBM Plex Mono are loaded from Google Fonts (SIL Open Font License; the docs pages still use Hanken Grotesk and Newsreader). Hero video: [Pexels video 15170398](https://www.pexels.com/video/15170398/) (free under the Pexels licence; evening traffic by Diamond Plaza, Ho Chi Minh City), trimmed to a 5.7 s crossfaded loop with no audio and no metadata. Closing photo: ["Flower bicycle on a vibrant street scene" by Tuan Phan](https://www.pexels.com/photo/flower-bicycle-on-a-vibrant-street-scene-37321262/) (Pexels licence); the How it works picture is a still from the hero video. Photo of the Dragon Bridge, Da Nang, at dusk (used in the menu previews, the social image and the video thumbnail): own work of the author, exported to WebP with all metadata removed and light sharpening; tone is adjusted in CSS only, never in the file. Landing and app visuals were created for this project; layout ideas came from public design references, and no code, images, logos or text were copied.

## License
MIT, see [LICENSE](./LICENSE).
