// The ONE place that says which Portaldot network PotKit talks to. Plain, import-free JavaScript (typed in netconfig.d.ts) so
// the app (src/lib/network.ts), the Vercel functions (api/*), the Node scripts (scripts/set-minter.mjs) and the tests can all read it.
//
// Pick an entry with VITE_NETWORK ("testnet" or "mainnet"). Without it the build is the testnet, exactly as before. The
// older single-value overrides still work on top of the chosen entry: VITE_CHAIN_ID, VITE_CHAIN_NAME, VITE_NATIVE_SYMBOL,
// VITE_RPC_URL (comma-separated list allowed), VITE_TOKEN_SYMBOL.
//
// "mainnet" has its chain id and RPC (checked 18 Dec 2026) but no PotKit address yet (TODO below). An entry whose chain id or
// RPC is missing still fails loudly with the list of what is missing instead of silently pointing at the testnet.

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
    /** block of the kit's deploy transaction: where the landing page starts reading its events */
    kitBlock: 97421,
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
    // Our label: the Substrate chain is called "PortaldotV3 Live" (spec 3002). TODO(mainnet): use the name Portaldot publishes for the EVM side, if it differs.
    name: "Portaldot Mainnet",
    // Verified on 18 Dec 2026: eth_chainId answers 0x2e89c4e9, and the runtime constant Revive.ChainId is 780780777.
    chainId: 780780777,
    // The Substrate token is POT with 14 decimals; NativeToEthRatio is 10,000, so the EVM side shows 18 decimals like the testnet.
    // TODO(mainnet): confirm the symbol Portaldot wants wallets to show.
    symbol: "POT",
    token: "POT",
    // Public EVM JSON-RPC, given by the Portaldot team and checked on 18 Dec 2026 (no backup URL is known).
    rpcUrls: ["https://live-evm-rpc-v3.portaldot.dev"],
    nodeWs: "wss://live-v3-node.portaldot.dev",
    // TODO(mainnet): address of the PotKit deployment and the block of its deploy transaction, once there is one (nothing is
    // deployed on mainnet). Until then a mainnet build takes the address from VITE_KIT and the block from VITE_FROM_BLOCK.
    kit: "",
    kitBlock: null,
    costs: {
      // Mainnet (spec 3002) already runs the cut deposit rates, read from its runtime constants on 18 Dec 2026:
      // DepositPerByte 0.012, DepositPerItem 0.03, DepositPerChildTrieItem 0.0015, CodeHashLockup 30%.
      level: "the cut level, as on the testnet since 9 Dec 2026",
      perByte: 0.012,
      perItem: 0.03,
      slot: 0.8, // estimate, as on the testnet
      deploy: 72.19, // estimate: the testnet measurement of 9 Dec 2026 (mainnet's own eth_estimateGas said 73.31 on 18 Dec, the testnet's said 73.31 and 72.19 was charged)
      mint: 1.57, // estimate: the testnet measurement
      basis: "Estimates from the testnet measurements of 9 Dec 2026, not measured on mainnet: the mainnet runtime has the same deposit rates, and its own eth_estimateGas for the deploy answered 73.31 on 18 Dec 2026, the same as the testnet's estimate before 72.19 was charged there. The first mint was not estimated on mainnet (it needs a deployed kit).",
      caption: "An estimate from the testnet measurement of 9 Dec 2026 (mainnet has the same deposit rates). It was 359 before the cut and 1,386 in the first four-contract design.",
    },
  },
};

const clean = (v) => String(v ?? "").trim();

/** Picks the network entry named by VITE_NETWORK and applies the optional single-value overrides. Throws on a bad or unfinished setup. */
export function resolveNetwork(env = {}, table = NETWORKS) {
  const asked = clean(env.VITE_NETWORK).toLowerCase();
  const key = asked || DEFAULT_NETWORK;
  const base = table[key];
  if (!base) throw new Error(`VITE_NETWORK must be one of ${Object.keys(table).join(", ")}, got "${clean(env.VITE_NETWORK)}"`);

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
    /** true for the test network: the app says "testnet", "test tokens" and "no real value" only there */
    testnet: key === "testnet",
    id,
    name: clean(env.VITE_CHAIN_NAME) || base.name,
    symbol,
    token: clean(env.VITE_TOKEN_SYMBOL) || base.token,
    rpcUrls,
    nodeWs: base.nodeWs,
    kit: base.kit,
    kitBlock: base.kitBlock,
    costs: base.costs,
  };
}

/** Explorer link for a block: the node console pointed at this network's Substrate node. */
export const blockLink = (net, block) => `https://node-console.portaldot.dev/?rpc=${encodeURIComponent(net.nodeWs)}#/explorer/query/${block}`;
