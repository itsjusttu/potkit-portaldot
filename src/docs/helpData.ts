import { app } from "./Chrome";
import { NETWORK, TOKEN } from "../lib/network";
import { NETWORKS } from "../lib/netconfig.js";

const t = NETWORKS.testnet, m = NETWORKS.mainnet;
const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

/* Help content shared by the help page (src/Help.tsx) and the older doc layout (src/docs/Docs.tsx). */
export const HELP_LINKS: { ico: string; title: string; desc: string; href: string; tag: string }[] = [
  { ico: "M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z", title: "Getting started", desc: "Connect a wallet, understand the network, and learn the receipt lifecycle.", href: "/how-it-works", tag: "Guide" },
  { ico: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", title: "Issue an invoice", desc: "Mint a receipt, lock it, and set its face value and due date.", href: "/how-it-works#mint", tag: "Issuers" },
  { ico: "M4 8h13l-3-3M20 16H7l3 3", title: "Trade receipt shares", desc: "Learn about listings, escrow, prices, and buying shares.", href: "/how-it-works#trade", tag: "Markets" },
  { ico: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.5 10h7M8.5 14h7", title: "Settlement & claims", desc: "See how invoice payments are split between share holders.", href: "/how-it-works#settle", tag: "Holders" },
  { ico: "M12 3l8 3v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6zM9 12l2 2 4-4", title: "Verify a receipt", desc: "Check backing, terms, status, and settlement from chain data.", href: app("?tab=verify"), tag: "Verification" },
  { ico: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3", title: "Security model", desc: "Understand custody, contract permissions, and what is not protected.", href: "/security", tag: "Security" },
];
export const HELP_FAQ = [
  ["What is a PotKit receipt?", "A receipt is an NFT representing an invoice or other receivable. Its owner can lock it and issue fixed-supply shares backed by the receipt."],
  ["Why does the app ask me to switch networks?", `PotKit transactions run on ${NETWORK.name} (chain ${NETWORK.id}). Read-only pages such as Explore and Verify can still be used without switching.`],
  ["How do I issue an invoice?", "Connect an eligible wallet, mint a receipt, then lock it with the invoice amount and optional due date. Minting is limited to the contract issuer and approved minters."],
  ["Can I sell only part of my shares?", "Yes. A seller chooses the share amount and price when creating a listing. Buyers can take a partial amount, and the seller can cancel the unsold remainder, which also returns the storage deposit of the listing."],
  ["How are holders paid after settlement?", `The debtor pays exactly the face value in native ${TOKEN}. Each holder claims their pro-rata share at any time; the contract's cumulative rounding distributes the pool exactly, whatever the claim order.`],
  ["Why must the debtor pay the exact amount?", "So nobody pays too much by mistake. Settlement reverts if the amount is a single unit below the face value (underpaid) or above it (overpaid), and the pay page fills in the exact amount."],
  ["What if I do not claim after settlement?", "Claim as soon as you can. For 30 days after settlement only you can claim your payout, so you also get back the storage deposit of your shares. After that, the wallet that locked the receipt (the depositor) can pay out holders who have not claimed; the payout still goes to the holder, never to the depositor."],
  ["What if a payout cannot be delivered?", `If the receiving address is a contract that refuses ${TOKEN}, the payout does not block the other holders: PotKit holds it as a credit for that address, and the address takes it with withdraw.`],
  ["Who can take the receipt back?", "Only the wallet that locked it (the depositor): before settlement while it holds every share, after settlement once every share has been paid out."],
  ["What does it cost to use PotKit?", `Gas plus a refundable storage deposit for every byte of code and every storage slot. Both ${t.name} and ${m.name} run the same cut deposit rates (${t.costs.perByte} per byte of code, ${t.costs.perItem} per storage item). Deploying PotKit cost ${n(t.costs.deploy)} ${t.token} on ${t.name} (measured 9 Dec 2026) and the first mint ${n(t.costs.mint)} ${t.token}; on ${m.name} expect about the same in ${m.token}, an estimate from those measurements, because PotKit is not deployed on mainnet yet. Each new storage slot is about ${n(t.costs.slot)}. Deposits come back when the storage is cleared.`],
  ["Does PotKit charge a protocol fee?", "The current contract has no protocol fee. Market prices are set by sellers; the contract does not promise invoice payment or investment returns. Network gas and storage deposits are paid to the chain, not to PotKit."],
  ["Who guarantees the debtor pays?", "Nobody. PotKit does not verify the invoice or the debtor; payment is a credit risk on the issuer and the debtor, and buyers should price it as one. The app shows the issuer's record and labels everything as issuer-provided."],
  ["Can an overdue invoice still be bought?", "The contract still accepts a purchase after the due date. This app hides Buy on overdue listings as a product rule. Do not buy shares of an invoice that is past due and unpaid unless you accept that risk."],
  ["Where can I find a transaction?", "Open History in the app for wallet activity, or follow the transaction hash in your wallet. Chain events are public and may take a moment to load."],
];
