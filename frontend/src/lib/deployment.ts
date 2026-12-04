import type { Address } from "viem";

/** contracts/deployments/testnet.json, written by contracts/script/deploy.sh. */
export interface DeploymentJson {
  wallet: Address;
  lasna: { chainId: number; LapseReactive: Address; fromBlock?: number };
  baseSepolia: { chainId: number; LapseAccount: Address; callbackProxy: Address };
  unichainSepolia: { chainId: number; LapseAccount: Address; callbackProxy: Address };
}

// Both are inlined at build time by next.config.ts, which refuses to build without a deployment.
const rawEvidence = process.env.NEXT_PUBLIC_LAPSE_EVIDENCE;

export const deployment: DeploymentJson = JSON.parse(process.env.NEXT_PUBLIC_LAPSE_DEPLOYMENT as string);

/** The live loops the bench recorded, when there are any. */
export const evidence: { loops: number; p50Ms: number } | null = (rawEvidence && JSON.parse(rawEvidence)) || null;
