import { createPublicClient, defineChain, http, type Address, type Chain, type PublicClient } from "viem";
import { baseSepolia as baseSepoliaDefault, unichainSepolia as unichainSepoliaDefault } from "viem/chains";

// Public RPCs by default; NEXT_PUBLIC_*_RPC overrides them (e.g. a private endpoint or a local fork).
const withRpc = (chain: Chain, url: string | undefined): Chain =>
  url ? { ...chain, rpcUrls: { default: { http: [url] } } } : chain;
const baseSepolia = withRpc(baseSepoliaDefault, process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC);
const unichainSepolia = withRpc(unichainSepoliaDefault, process.env.NEXT_PUBLIC_UNICHAIN_SEPOLIA_RPC);

export const lasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "Lasna REACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_LASNA_RPC || "https://lasna-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "Reactscan", url: "https://lasna.reactscan.net" } },
  testnet: true,
});

export type ChainKey = "base" | "uni";

export interface Dest {
  key: ChainKey;
  chain: Chain;
  name: string;
  explorer: string;
  /** Block time, used to turn a block count into latency, as the bench does. */
  blockMs: number;
  callbackProxy: Address;
  /** Circle's testnet USDC, the token the demo approves. */
  usdc: Address;
}

export const DEST: Record<ChainKey, Dest> = {
  base: {
    key: "base",
    chain: baseSepolia,
    name: "Base Sepolia",
    explorer: "https://sepolia.basescan.org",
    blockMs: 200,
    callbackProxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585",
    usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  },
  uni: {
    key: "uni",
    chain: unichainSepolia,
    name: "Unichain Sepolia",
    explorer: "https://sepolia.uniscan.xyz",
    blockMs: 1000,
    callbackProxy: "0x775c9B990ADe401060B78D0e98684eEf8d2466C1",
    usdc: "0x31d0220469e10c4E71834a79b1f276d740d3768F",
  },
};

export const CHAIN_KEYS: ChainKey[] = ["base", "uni"];
export const LASNA_EXPLORER = "https://lasna.reactscan.net";

export function keyOf(chainId: number | bigint): ChainKey | null {
  const id = Number(chainId);
  if (id === baseSepolia.id) return "base";
  if (id === unichainSepolia.id) return "uni";
  return null;
}

export const lasnaClient = createPublicClient({ chain: lasna, transport: http(undefined, { batch: true }) });

export const destClients: Record<ChainKey, PublicClient> = {
  base: createPublicClient({ chain: baseSepolia, transport: http(), batch: { multicall: true } }) as PublicClient,
  uni: createPublicClient({ chain: unichainSepolia, transport: http(), batch: { multicall: true } }) as PublicClient,
};

export const txUrl = (key: ChainKey | "lasna", hash: string) =>
  `${key === "lasna" ? LASNA_EXPLORER : DEST[key].explorer}/tx/${hash}`;
export const addressUrl = (key: ChainKey | "lasna", address: string) =>
  `${key === "lasna" ? LASNA_EXPLORER : DEST[key].explorer}/address/${address}`;
