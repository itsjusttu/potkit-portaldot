// The network the app talks to. The values live in ./netconfig.js (a "testnet" and a "mainnet" entry); VITE_NETWORK picks one
// and VITE_* variables can override single values (see .env.example). Without any of them this is the Portaldot V3 testnet,
// exactly as before. Dependency-free on purpose: netswitch.ts, the landing chrome and node tests import it without pulling in viem.
import { resolveNetwork } from "./netconfig.js";

const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};

export const NETWORK = resolveNetwork(env);
/** True on the test network. Wording about "testnet", "test tokens" and "no real value" is shown only then. */
export const IS_TESTNET = NETWORK.testnet;
/** How amounts are written in the app ("tPOT" on the testnet, "POT" on mainnet) */
export const TOKEN = NETWORK.token;
/** The gas token as wallets show it ("tPOTv3" on the testnet) */
export const GAS_SYMBOL = NETWORK.symbol;
