// The ONE place that says which Portaldot network PotKit talks to. Plain, import-free JavaScript (typed in netconfig.d.ts) so
// the app (src/lib/network.ts), the Vercel functions (api/*), the Node scripts (scripts/set-minter.mjs) and the tests can all read it.
//
// Pick an entry with VITE_NETWORK ("testnet" or "mainnet"). Without it the build is the testnet, exactly as before. The
// older single-value overrides still work on top of the chosen entry: VITE_CHAIN_ID, VITE_CHAIN_NAME, VITE_NATIVE_SYMBOL,
// VITE_RPC_URL (comma-separated list allowed), VITE_TOKEN_SYMBOL.
//
// "mainnet" is deliberately NOT usable yet: its EVM chain id, EVM RPC and contract address are not known (TODO below), so
// choosing it fails loudly with the list of missing values instead of silently pointing at the testnet.

export const DEFAULT_NETWORK = "testnet";

export const NETWORKS = {
  testnet: {
    key: "testnet",
    name: "Portaldot V3 Testnet",
    chainId: 420420777,
    /** gas token as wallets show it (always 18 decimals on the EVM side) */
    symbol: "tPOTv3",
    /** how amounts are written in the app: "12.5 tPOT" */
    token: "tPOT",
    rpcUrls: ["https://test-evm-rpc-v3.portaldot.dev"],
    /** Substrate node (explorer links open it in the node console) */
    nodeWs: "wss://test-node-v3.portaldot.dev",
    /** shared testnet PotKit kit the helper scripts default to (the app itself reads VITE_KIT) */
    kit: "0x3c26351ad8b9dc7bb4f837c5b921879c35e20fb7",
    /** What using PotKit costs here. Figures are in `token`; `basis` says where they come from. */
    costs: {
      level: "after the 9 Dec 2026 deposit cut",
      perByte: 0.012, // deposit per byte of contract code (chain constant DepositPerByte)
      perItem: 0.03, // deposit per storage item (chain constant DepositPerItem)
      slot: 0.8, // one new storage slot, about (estimate: 64 bytes x perByte, plus gas; not measured after the cut)
      deploy: 72.19, // deploying PotKit (4,381 bytes), measured
      mint: 1.57, // the first mint on a fresh kit, measured
      basis: "Measured on the testnet on 9 Dec 2026 (deploy 72.19, first mint 1.57); the per-slot figure is an estimate.",
      caption: "Measured on the testnet on 9 Dec 2026, after the deposit cut. It was 359 before the cut and 1,386 in the first four-contract design.",
    },
  },
  mainnet: {
    key: "mainnet",
    // TODO(mainnet): confirm the name wallets should show for the EVM side of "PortaldotV3 Live" (spec 3001).
    name: "Portaldot Mainnet",
    // TODO(mainnet): EVM chain id, not published yet.
    chainId: null,
    // TODO(mainnet): confirm the symbol wallets show for the gas token. The token itself is POT.
    symbol: "POT",
    token: "POT",
    // TODO(mainnet): public EVM JSON-RPC URL, not published yet (the Substrate node is wss://live-v3-node.portaldot.dev).
    rpcUrls: [],
    nodeWs: "wss://live-v3-node.portaldot.dev",
    // TODO(mainnet): address of the PotKit deployment, once there is one (nothing is deployed on mainnet).
    kit: "",
    costs: {
      level: "old level, until the 20% cut lands on mainnet",
      perByte: 0.06,
      perItem: 0.15,
      slot: 3.9,
      deploy: 359.12,
      mint: 7.71,
      basis: "Not measured on mainnet. These are the old-level figures measured on the testnet on 27 Nov 2026 (deploy 359.12, first mint 7.71); the team says the cut is coming to mainnet, after which they would be about a fifth.",
      caption: "Old deposit level, measured on the testnet on 27 Nov 2026; not measured on mainnet. The first four-contract design cost 1,386 at the same level.",
    },
  },
};

const clean = (v) => String(v ?? "").trim();

/** Picks the network entry named by VITE_NETWORK and applies the optional single-value overrides. Throws on a bad or unfinished setup. */
export function resolveNetwork(env = {}) {
  const asked = clean(env.VITE_NETWORK).toLowerCase();
  const key = asked || DEFAULT_NETWORK;
  const base = NETWORKS[key];
  if (!base) throw new Error(`VITE_NETWORK must be one of ${Object.keys(NETWORKS).join(", ")}, got "${clean(env.VITE_NETWORK)}"`);

  const idText = clean(env.VITE_CHAIN_ID);
  const id = idText ? Number(idText) : base.chainId;
  if (idText && !(Number.isSafeInteger(id) && id > 0)) throw new Error(`VITE_CHAIN_ID must be a positive integer, got "${env.VITE_CHAIN_ID}"`);

  const rpcText = clean(env.VITE_RPC_URL);
  const rpcUrls = (rpcText ? rpcText.split(",") : base.rpcUrls).map((u) => u.trim()).filter(Boolean);

  const missing = [];
  if (id === null || id === undefined) missing.push("the EVM chain id (VITE_CHAIN_ID)");
  if (!rpcUrls.length) missing.push("the EVM RPC URL (VITE_RPC_URL)");
  if (missing.length) throw new Error(`The "${key}" network is not set up yet: missing ${missing.join(" and ")}. Fill in its entry in src/lib/netconfig.js, or set the variables.`);

  const symbol = clean(env.VITE_NATIVE_SYMBOL) || base.symbol;
  return {
    key,
    id,
    name: clean(env.VITE_CHAIN_NAME) || base.name,
    symbol,
    token: clean(env.VITE_TOKEN_SYMBOL) || base.token,
    rpcUrls,
    nodeWs: base.nodeWs,
    kit: base.kit,
    costs: base.costs,
  };
}

/** Explorer link for a block: the node console pointed at this network's Substrate node. */
export const blockLink = (net, block) => `https://node-console.portaldot.dev/?rpc=${encodeURIComponent(net.nodeWs)}#/explorer/query/${block}`;
