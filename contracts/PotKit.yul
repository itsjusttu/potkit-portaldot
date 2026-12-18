/// PotKit D — the minimal invoice contract for Portaldot V3 (pallet-revive), hand-written in Yul because every byte of
/// deployed code costs storage deposit. One contract holds the invoice records, an internal share ledger, the settlement
/// pool and a fixed-price share market; everything is paid in native POT.
///
///   issue   create + lock an invoice: face value, due date, a fixed number of whole shares, all given to the issuer
///   list    offer some of your shares at a fixed price (one listing per seller and invoice)
///   buy     take shares from a listing; the seller is paid in the same transaction
///   cancel  close your own listing and take back what is unsold
///   settle  anyone pays exactly the face value into the pool
///   claim   burn your shares and receive their pro-rata part of the pool
///   redeem  the issuer clears the invoice: before settlement while holding every share, after it once all are claimed
///
/// Anyone can issue. Nothing here verifies an invoice, an issuer or a debtor: apps must show the issuer address.
/// ABI: IPotKit.sol. There are no view functions: apps read storage with eth_getStorageAt and the Activity event.
/// Reverts carry no reason (each one would cost code); src/lib/chain.ts checks the same conditions before sending.
///
/// Storage (k(a, b) = keccak256(a . b), both as 32-byte words):
///   slot 0              invoice count (ids are 1-based and never reused)
///   k(id, 1)            issuer (160) | face value in wei (96 @ 160)
///   k(id, 2)            shares issued (40) | shares claimed (40 @ 40) | due date (40 @ 80) | block of the issue (40 @ 120) |
///                       settled (1 @ 255)
///   k(k(id, 3), holder) share balance of holder
///   k(k(id, 4), seller) listing: price in wei per share (96 @ 64) | shares still in escrow (40)
/// Escrowed shares exist only in the listing word, so:  sum(balances) + sum(listings) + claimed = issued.
///
/// Storage deposit rule. Portaldot refunds a slot's deposit to whoever signs the transaction that clears it, so every
/// slot is cleared only by the account whose transaction created it:
///   k(id,1), k(id,2)    created by the issuer (issue), cleared by the issuer (redeem)
///   k(k(id,3), holder)  created by the holder's own issue / buy / cancel, cleared by the holder's list / claim / redeem
///   k(k(id,4), seller)  created by the seller (list), cleared by the seller (cancel). A buy that takes the last share
///                       leaves the price in the word, so the slot (and its deposit) stays until the seller cancels
///   slot 0              never cleared
/// There is deliberately no transfer between wallets: it would create a slot that someone else later clears.
object "PotKit" {
    code {
        datacopy(0, dataoffset("runtime"), datasize("runtime"))
        return(0, datasize("runtime"))
    }
    object "runtime" {
        code {
            // Only buy and settle take POT. Each sets `value` to the exact amount due; the single check after the switch
            // refuses any other msg.value, including POT sent with a function that takes none (it could never leave).
            let value := 0
            let result := 0
            let id := calldataload(4)
            switch shr(224, calldataload(0))
            case 0xd7a93a6e { // issue(uint256 units, uint256 face, uint256 due, uint256 kind, string note) -> id
                let units := id
                let face := calldataload(36)
                let due := calldataload(68)
                // x - 1 < max means 1 <= x <= max (0 wraps to 2^256 - 1)
                need(lt(sub(units, 1), 1000000000000))
                need(lt(sub(face, 1), 0xffffffffffffffffffffffff))
                if due { need(and(gt(due, timestamp()), iszero(shr(40, due)))) }
                id := add(sload(0), 1)
                sstore(0, id)
                sstore(k(id, 1), or(caller(), shl(160, face)))
                sstore(k(id, 2), or(units, or(shl(80, due), shl(120, number()))))
                sstore(bal(id, caller()), units)
                result := id
                // Activity with kind 1: the data is the word 1 followed by this call's arguments as they arrived, i.e.
                // (1, units, face, due, kind, note). The note and the invoice kind live only in this log.
                mstore(0, 1)
                calldatacopy(0x20, 4, sub(calldatasize(), 4))
                log3(0, add(calldatasize(), 28), 0x9474b02fc45390e98fd94699500c2cb9403c4315f81209bfdf574aa18e8777b7, id, caller())
            }
            case 0x19aeb490 { // list(uint256 id, uint256 price, uint256 amount)
                let price := calldataload(36)
                let amount := calldataload(68)
                need(lt(sub(price, 1), 0xffffffffffffffffffffffff))
                pop(openInvoice(id))
                let l := listing(id, caller())
                need(iszero(and(sload(l), 0xffffffffff))) // one open listing per seller: cancel it to change the price
                let b := bal(id, caller())
                let have := sload(b)
                need(lt(sub(amount, 1), have))
                sstore(b, sub(have, amount))
                sstore(l, or(shl(64, price), amount))
                act(id, 6, price, amount, 0)
            }
            case 0x2afaca20 { // buy(uint256 id, address seller, uint256 amount) payable: msg.value = price * amount
                let seller := calldataload(36) // bits above 160 select an empty slot, so they buy nothing
                let amount := calldataload(68)
                pop(openInvoice(id))
                let l := listing(id, seller)
                let w := sload(l)
                need(lt(sub(amount, 1), and(w, 0xffffffffff)))
                value := mul(shr(64, w), amount)
                sstore(l, sub(w, amount)) // the price stays, so the seller's slot is never cleared here
                let b := bal(id, caller())
                sstore(b, add(sload(b), amount))
                act(id, 7, amount, value, seller)
                pay(seller, value)
            }
            case 0x40e58ee5 { // cancel(uint256 id): the caller's own listing, also when sold out or after settlement
                let l := listing(id, caller())
                let w := sload(l)
                need(w)
                sstore(l, 0)
                let amount := and(w, 0xffffffffff)
                let b := bal(id, caller())
                sstore(b, add(sload(b), amount))
                act(id, 8, amount, 0, 0)
            }
            case 0x8df82800 { // settle(uint256 id) payable: msg.value = face value
                let t := openInvoice(id)
                value := shr(160, sload(k(id, 1)))
                sstore(k(id, 2), or(t, shl(255, 1)))
                act(id, 4, value, 0, 0)
            }
            case 0x379607f5 { // claim(uint256 id): all of the caller's shares
                let t := sload(k(id, 2))
                need(shr(255, t))
                let b := bal(id, caller())
                let shares := sload(b)
                need(shares)
                let face := shr(160, sload(k(id, 1)))
                let units := and(t, 0xffffffffff)
                let claimed := and(shr(40, t), 0xffffffffff)
                // cumulative rounding: the payouts add up to exactly `face` once every share is claimed
                let payout := sub(div(mul(face, add(claimed, shares)), units), div(mul(face, claimed), units))
                sstore(b, 0)
                sstore(k(id, 2), add(t, shl(40, shares)))
                act(id, 5, shares, payout, 0)
                pay(caller(), payout)
            }
            case 0xdb006a75 { // redeem(uint256 id): issuer only
                let issuer := k(id, 1)
                need(eq(caller(), and(sload(issuer), 0xffffffffffffffffffffffffffffffffffffffff)))
                let t := sload(k(id, 2))
                let b := bal(id, caller())
                // settled: every share must have been claimed; open: the issuer must hold every share
                let held := sload(b)
                if shr(255, t) { held := and(shr(40, t), 0xffffffffff) }
                need(eq(held, and(t, 0xffffffffff)))
                sstore(b, 0)
                sstore(issuer, 0)
                sstore(k(id, 2), 0)
                act(id, 2, 0, 0, 0)
            }
            default { revert(0, 0) }
            need(eq(callvalue(), value))
            mstore(0, result)
            return(0, 0x20)

            // ======================= helpers =======================
            function k(a, b) -> s {
                mstore(0, a)
                mstore(0x20, b)
                s := keccak256(0, 0x40)
            }
            function bal(inv, holder) -> s { s := k(k(inv, 3), holder) }
            function listing(inv, seller) -> s { s := k(k(inv, 4), seller) }
            function need(ok) { if iszero(ok) { revert(0, 0) } }
            /// the invoice word of an invoice that exists (not redeemed) and is not settled
            function openInvoice(inv) -> t {
                t := sload(k(inv, 2))
                need(and(iszero(iszero(t)), iszero(shr(255, t))))
            }
            /// Activity(id, actor, kind, a, b, c)
            ///   1 issue (data: units, face, due, invoice kind, note) · 2 redeem · 4 settle(amount) · 5 claim(shares, payout)
            ///   6 list(price, amount) · 7 buy(amount, cost, seller) · 8 cancel(shares returned)
            function act(inv, kind, a, b, c) {
                mstore(0, kind)
                mstore(0x20, a)
                mstore(0x40, b)
                mstore(0x60, c)
                log3(0, 0x80, 0x9474b02fc45390e98fd94699500c2cb9403c4315f81209bfdf574aa18e8777b7, inv, caller())
            }
            /// send POT, or revert the whole transaction. State is always updated before this call.
            function pay(to, v) { need(call(gas(), to, v, 0, 0, 0, 0)) }
        }
    }
}
