// Optional: pre-configure the deployed contract so anyone opening the site sees the live board.
// PotKit is ONE contract (receipts + vault + settlement + market). Set VITE_KIT in .env after you deploy
// (see .env.example). For older .env files, VITE_VAULT / VITE_RECEIPT / VITE_MARKET are accepted too and may
// all hold the same address; VITE_USD is no longer used (payments are native tPOT).
// A mainnet build without one uses the recorded deployment (buildKit), so it never offers to deploy another.
import { buildKit } from "./lib/netconfig.js";
import { NETWORK } from "./lib/network";

const env = import.meta.env as Record<string, string | undefined>;
const kit = buildKit(NETWORK, env);
export const DEFAULTS = {
  kit,
  receipt: kit,
  vault: kit,
  market: kit,
  usd: "",
};
