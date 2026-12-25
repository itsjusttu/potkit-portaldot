// The ONE place that says which Portaldot network PotKit talks to. Plain, import-free JavaScript (typed in netconfig.d.ts) so
// the app (src/lib/network.ts), the Vercel functions (api/*), the Node scripts and the tests can all read it.
//
// Pick an entry with VITE_NETWORK ("testnet" or "mainnet"). Without it the build is the testnet, exactly as before. The
// older single-value overrides still work on top of the chosen entry: VITE_CHAIN_ID, VITE_CHAIN_NAME, VITE_NATIVE_SYMBOL,
// VITE_RPC_URL (comma-separated list allowed), VITE_TOKEN_SYMBOL.
//
// "mainnet" has its chain id and RPC (checked 18 Dec 2026) and the PotKit deployed there on 19 Dec 2026. An entry whose chain id or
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
    /** shared testnet PotKit the landing page reads (the app itself reads VITE_KIT): the minimal contract, deployed 18 Dec 2026 */
    kit: "0xE0b17AcE5FF16565C30e08d41667c528478F322A",
    /** block of the kit's deploy transaction: where the landing page starts reading its events */
    kitBlock: 952358,
    /** the only issuer whose invoice the landing page will show (anyone can create one): the project's test wallet */
    issuer: "0xd1affc3b88e23bcbff209b36267744f8e2035bfb",
    /** What using PotKit costs here. Figures are in `token`; `basis` says where they come from. */
    costs: {
      level: "after the 9 Dec 2026 deposit cut",
      perByte: 0.012, // deposit per byte of contract code (chain constant DepositPerByte)
      perItem: 0.03, // deposit per storage item (chain constant DepositPerItem)
      slot: 0.7695, // deposit of one new storage slot, from the Balances.Held events of 18 Dec 2026
      buyFee: 0.0223, // gas fee of one purchase, measured: block 952393
      claimFee: 0.015, // gas fee of one claim, measured: block 952405
      // Portaldot Wallet calls revive.call directly and pays its own fees: testnet, 25 Dec 2026, one purchase and one claim
      portaldot: { buyFee: 0.025303, claimFee: 0.017703 },
      bytes: 1096, // size of PotKit's runtime code
      deploy: 19.84, // measured: block 952358, 19.72 deposit + 0.12 fee
      invoice: 2.34, // measured: block 952419, 2.3085 deposit (three slots) + 0.0345 fee
      basis: "Measured on 18 Dec 2026: deploy in block 952358 (19.72 deposit and 0.12 fee), one invoice in block 952419 (2.31 deposit for three storage slots and 0.03 fee).",
      caption: "Measured on the testnet on 18 Dec 2026, deposit and fee. The previous contract cost 72.19 to deploy.",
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
    // PotKit D, deployed 19 Dec 2026 (tx 0x38a7dfda230fdfa0f6a0f7b66854ff3f80f77c3b43a6eeacc5322294efedbc6a). The landing page reads this; the app
    // itself takes VITE_KIT and VITE_FROM_BLOCK. The address equals the v1 testnet kit's (same wallet, first transaction on
    // each chain): another chain, another contract.
    kit: "0x3c26351Ad8b9DC7Bb4F837c5B921879C35e20fb7",
    kitBlock: 1575254,
    issuer: "0xd1affc3b88e23bcbff209b36267744f8e2035bfb",
    costs: {
      // Mainnet (spec 3002) already runs the cut deposit rates, read from its runtime constants on 18 Dec 2026:
      // DepositPerByte 0.012, DepositPerItem 0.03, DepositPerChildTrieItem 0.0015, CodeHashLockup 30%.
      level: "the cut level, as on the testnet since 9 Dec 2026",
      perByte: 0.012,
      perItem: 0.03,
      slot: 0.7695, // as measured on the testnet
      buyFee: 0.0223, // as measured on the testnet
      claimFee: 0.015, // as measured on the testnet
      portaldot: { buyFee: 0.025303, claimFee: 0.017703 }, // measured on the testnet; the mainnet runtime gave the same on a local copy
      bytes: 1096,
      deploy: 19.84, // measured: block 1575254, 19.72 deposit + 0.12 fee
      invoice: 2.34, // as measured on the testnet
      basis: "The deploy was measured on mainnet on 19 Dec 2026 (block 1575254: 19.72 deposit and 0.12 fee). The slot and invoice figures were measured on the testnet, which has the same deposit rates.",
      caption: "Measured on mainnet on 19 Dec 2026, deposit and fee. The previous contract cost 72.19 to deploy on the testnet.",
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
    issuer: base.issuer,
    costs: base.costs,
  };
}

/** The contract a build uses: VITE_KIT (or one of its older names). On mainnet, when that is unset or not an address, the
 *  recorded deployment: a mainnet build must never offer "Issue → Deploy" and pay for a second contract by accident. The
 *  testnet has no such fallback, so a local build can still deploy its own. "" when there is none. */
export function buildKit(net, env = {}) {
  const set = [env.VITE_KIT, env.VITE_VAULT, env.VITE_RECEIPT, env.VITE_MARKET].map(clean).find(Boolean) ?? "";
  if (net.key !== "mainnet" || !net.kit) return set;
  return /^0x[0-9a-fA-F]{40}$/.test(set) ? set : net.kit;
}

/** Explorer link for a block: the node console pointed at this network's Substrate node. */
export const blockLink = (net, block) => `https://node-console.portaldot.dev/?rpc=${encodeURIComponent(net.nodeWs)}#/explorer/query/${block}`;
