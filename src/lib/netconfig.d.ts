export type NetworkCosts = {
  /** which deposit level the figures describe */
  level: string;
  /** deposit per byte of contract code, in the network's token */
  perByte: number;
  /** deposit per storage item */
  perItem: number;
  /** about one new storage slot */
  slot: number;
  /** gas fee of one purchase, without the deposit */
  buyFee: number;
  /** gas fee of one claim, without the returned deposit */
  claimFee: number;
  /** the same two fees when Portaldot Wallet signs */
  portaldot: { buyFee: number; claimFee: number };
  /** size of PotKit's runtime code */
  bytes: number;
  /** deploying PotKit */
  deploy: number;
  /** creating one invoice */
  invoice: number;
  /** where the figures come from, in words */
  basis: string;
  /** one sentence for the landing page: what the deploy figure is */
  caption: string;
};

export type NetworkEntry = {
  key: string;
  name: string;
  /** null until the network's EVM chain id is known */
  chainId: number | null;
  symbol: string;
  token: string;
  rpcUrls: string[];
  nodeWs: string;
  kit: string;
  /** block of the kit's deploy transaction (null while there is no kit) */
  kitBlock: number | null;
  /** the only issuer whose invoice the landing page shows */
  issuer: string;
  costs: NetworkCosts;
};

export type ResolvedNetwork = {
  key: string;
  /** true for the test network */
  testnet: boolean;
  id: number;
  name: string;
  /** gas token as wallets show it */
  symbol: string;
  /** how amounts are written in the app */
  token: string;
  rpcUrls: string[];
  nodeWs: string;
  kit: string;
  kitBlock: number | null;
  issuer: string;
  costs: NetworkCosts;
};

export const DEFAULT_NETWORK: string;
export const NETWORKS: { testnet: NetworkEntry; mainnet: NetworkEntry } & Record<string, NetworkEntry>;
export function resolveNetwork(env?: Record<string, string | undefined>, table?: Record<string, NetworkEntry>): ResolvedNetwork;
export function buildKit(net: { key: string; kit: string }, env?: Record<string, string | undefined>): string;
export function blockLink(net: { nodeWs: string }, block: bigint | number | string): string;
