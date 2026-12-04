import type { Address } from "viem";

/** contracts/deployments/testnet.json, written by contracts/script/deploy.sh. */
export interface DeploymentJson {
  wallet: Address;
  lasna: { chainId: number; LapseReactive: Address; fromBlock?: number };
  baseSepolia: { chainId: number; LapseAccount: Address; callbackProxy: Address };
  unichainSepolia: { chainId: number; LapseAccount: Address; callbackProxy: Address };
}

// Both are inlined at build time by next.config.ts.
const rawDeployment = process.env.NEXT_PUBLIC_LAPSE_DEPLOYMENT;
const rawEvidence = process.env.NEXT_PUBLIC_LAPSE_EVIDENCE;

const built: DeploymentJson | null = rawDeployment ? JSON.parse(rawDeployment) : null;
const parsedEvidence = rawEvidence ? JSON.parse(rawEvidence) : null;

/** Whether this build knows a deployment (true on the server and the client alike). */
export const HAS_DEPLOYMENT = built !== null;

/** `?demo` shows the simulated wallet even when a deployment exists; it sticks for the session. */
function demoForced(): boolean {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  if (params.has("demo")) sessionStorage.setItem("lapse.demo", params.get("demo") === "0" ? "0" : "1");
  return sessionStorage.getItem("lapse.demo") === "1";
}

export const deployment: DeploymentJson | null = demoForced() ? null : built;
export const LIVE = deployment !== null;
export const evidence: { loops: number; p50Ms: number } | null = parsedEvidence || null;
