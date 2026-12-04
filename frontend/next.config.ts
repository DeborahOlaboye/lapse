import type { NextConfig } from "next";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

// The dashboard reads its addresses from the contracts' deploy output, and the landing page quotes
// the latency the bench measured, so neither is copied by hand. LAPSE_DEPLOYMENT points at another
// deployment file, e.g. one on a local fork.
const contracts = join(process.cwd(), "..", "contracts");

function readJson<T>(path: string): T | null {
  const file = isAbsolute(path) ? path : join(contracts, path);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null;
}

function evidence() {
  const loops = readJson<{ chainMs: number }[]>("evidence/loops.json");
  if (!loops?.length) return null;
  const ms = loops.map((l) => l.chainMs).sort((a, b) => a - b);
  return { loops: loops.length, p50Ms: ms[Math.ceil(ms.length / 2) - 1] };
}

const deploymentPath = process.env.LAPSE_DEPLOYMENT || "deployments/testnet.json";
const deployment = readJson(deploymentPath);
if (!deployment) {
  throw new Error(`No deployment at ${deploymentPath}. Run contracts/script/deploy.sh, or set LAPSE_DEPLOYMENT.`);
}

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_LAPSE_DEPLOYMENT: JSON.stringify(deployment),
    NEXT_PUBLIC_LAPSE_EVIDENCE: JSON.stringify(evidence() ?? ""),
  },
  turbopack: { root: process.cwd() },
  devIndicators: false,
};

export default nextConfig;
