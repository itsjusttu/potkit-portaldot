import { app } from "./Chrome";
import { NETWORK, TOKEN } from "../lib/network";
import { NETWORKS } from "../lib/netconfig.js";

const t = NETWORKS.testnet, m = NETWORKS.mainnet;
const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

/* Help content shared by the help page (src/Help.tsx) and the older doc layout (src/docs/Docs.tsx). */
export const HELP_LINKS: { ico: string; title: string; desc: string; href: string; tag: string }[] = [
  { ico: "M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z", title: "Getting started", desc: "Connect a wallet, understand the network, and learn the invoice lifecycle.", href: "/how-it-works", tag: "Guide" },
  { ico: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", title: "Issue an invoice", desc: "Create it with a face value, due date and number of shares.", href: "/how-it-works#issue", tag: "Issuers" },
  { ico: "M4 8h13l-3-3M20 16H7l3 3", title: "Trade invoice shares", desc: "Learn about listings, escrow, prices, and buying shares.", href: "/how-it-works#trade", tag: "Markets" },
  { ico: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.5 10h7M8.5 14h7", title: "Settlement & claims", desc: "See how invoice payments are split between share holders.", href: "/how-it-works#settle", tag: "Holders" },
  { ico: "M12 3l8 3v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6zM9 12l2 2 4-4", title: "Verify an invoice", desc: "Check terms, status and settlement from chain data.", href: app("?tab=verify"), tag: "Verification" },
  { ico: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3", title: "Security model", desc: "Understand escrow, permissions, and what is not protected.", href: "/security", tag: "Security" },
];
export const HELP_FAQ = [
  ["What is a PotKit invoice?", "An on-chain record of an invoice or other receivable: the issuer's address, face value, optional due date and a fixed number of shares. Anyone can create one, and PotKit does not verify it. The shares are balances inside the PotKit contract, not tokens, and cannot be sent between wallets."],
  ["Why does the app ask me to switch networks?", `PotKit transactions run on ${NETWORK.name} (chain ${NETWORK.id}). Read-only pages such as Explore and Verify can still be used without switching.`],
  ["How do I issue an invoice?", "Connect a wallet, enter the note, kind, face value, optional due date and number of shares, and confirm one transaction. Any wallet can issue; the invoice carries its address."],
  ["Can I sell only part of my shares?", "Yes. A seller sets a price per share and a number of whole shares, one listing per invoice. Buyers can take part of it. Cancel the listing, or close it once sold out, to get back the unsold shares and the listing's storage deposit."],
  ["How are holders paid after settlement?", `The debtor pays exactly the face value in native ${TOKEN}. Each holder claims their pro-rata share at any time; the contract's cumulative rounding distributes the pool exactly, whatever the claim order (which order you claim in can change your payout by 1 wei).`],
  ["Why must the debtor pay the exact amount?", "So nobody pays too much by mistake. Settlement reverts if the amount is a single unit below the face value (underpaid) or above it (overpaid), and the pay page fills in the exact amount."],
  ["What if I do not claim after settlement?", "Your share stays in the contract and only you can claim it; nobody else can take or move it, and there is no deadline. Until every share is claimed the issuer cannot redeem the invoice, so please claim."],
  ["What if my address cannot receive the payment?", `If your address is a contract that refuses ${TOKEN}, your claim or sale fails and nothing changes: your shares stay yours and other holders are not affected. PotKit never moves or converts your shares for you, so an address that can never receive ${TOKEN} can never claim, and the issuer then cannot redeem that invoice.`],
  ["Who can remove an invoice?", "Only the wallet that issued it (redeem): before payment while it holds every share, after payment once every share has been claimed. Redeeming clears the record and returns the issuer's storage deposit."],
  ["Can a storage deposit stay locked?", `Yes, in one known case: a holder who never claims keeps about 1.54 ${TOKEN} of that issuer's deposit locked, because redeeming needs every share claimed. Nobody else's funds are at risk. If the debtor never pays, the issuer can redeem only after holding every share again, and each holder's share slot keeps its deposit (about 0.77 ${TOKEN}) unless they sell.`],
  ["What does it cost to use PotKit?", `Gas plus a storage deposit: for every byte of contract code (paid once at deploy and not returned) and for every storage slot (returned when the slot is cleared). Both ${t.name} and ${m.name} run the same cut deposit rates (${t.costs.perByte} per byte of code, ${t.costs.perItem} per storage item). On the testnet, deploying PotKit cost ${n(t.costs.deploy)} ${t.token} (once, not returned); creating an invoice ${n(t.costs.invoice)}, of which 2.31 comes back; listing or buying shares about 0.79, of which about 0.75 comes back. These were measured on 18 Dec 2026, gas fee included. On ${m.name} the deploy was measured on 19 Dec 2026 at ${n(m.costs.deploy)} ${m.token}; it has the same deposit rates, but the other actions have not been measured there.`],
  ["What changed from the earlier PotKit?", `The current contract (D) is a minimal version: 1,096 bytes instead of 4,381, because the deploy deposit is permanent (about 20 instead of 72 ${t.token} on the testnet). The receipt NFT, share tokens, transfers between wallets, minter permissions, claiming for someone else and error messages are gone. Earlier versions were v1 (the hackathon build) and v2/v2.1 (fixes, tested on the testnet).`],
  ["Where is the contract, and is it audited?", `It is not audited. ${t.name}: ${t.kit}. ${m.name}: ${m.kit || "not deployed yet"}.`],
  ["Does PotKit charge a protocol fee?", "The current contract has no protocol fee. Market prices are set by sellers; the contract does not promise invoice payment or investment returns. Network gas and storage deposits are paid to the chain, not to PotKit."],
  ["Who guarantees the debtor pays?", "Nobody. PotKit does not verify the invoice or the debtor; payment is a credit risk on the issuer and the debtor, and buyers should price it as one. The app shows the issuer's record and labels everything as issuer-provided."],
  ["Can an overdue invoice still be bought?", "The contract still accepts a purchase after the due date. This app hides Buy on overdue listings as a product rule. Do not buy shares of an invoice that is past due and unpaid unless you accept that risk."],
  ["Where can I find a transaction?", "Open History in the app for wallet activity, or follow the transaction hash in your wallet. Chain events are public and may take a moment to load."],
];
