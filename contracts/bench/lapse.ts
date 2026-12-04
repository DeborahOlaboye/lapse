// Lapse live-loop tool: runs real loops on testnet, records the three transactions of each
// (origin approve -> reactive tx on Lasna -> revoke callback) and measures full-loop latency.
//
//   npx tsx lapse.ts status
//   npx tsx lapse.ts loops [count=10] [base|unichain|both=both]
//   npx tsx lapse.ts unlimited [base|unichain]      demo scene: unlimited approval to a stranger
//   npx tsx lapse.ts ttl                            demo scene: trusted router, approval lapses
//   npx tsx lapse.ts panic                          demo scene: one call on Lasna revokes everywhere
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  maxUint256,
  parseAbi,
  parseUnits,
  type Address,
  type Chain,
  type Hash,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia, unichainSepolia } from "viem/chains";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

// --- Config ------------------------------------------------------------------------------------

function loadEnv(path: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

const env = loadEnv(join(root, ".env"));
const deployments = JSON.parse(readFileSync(join(root, "deployments/testnet.json"), "utf8"));
const WALLET = deployments.wallet as Address;
const REACTIVE = deployments.lasna.LapseReactive as Address;

const lasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "lREACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: [env.LASNA_RPC] } },
});

type Dest = {
  key: "base" | "unichain";
  name: string;
  chain: Chain;
  rpc: string;
  usdc: Address;
  blockMs: number;
  explorer: string;
};

const DESTS: Record<"base" | "unichain", Dest> = {
  base: {
    key: "base",
    name: "Base Sepolia",
    chain: baseSepolia,
    rpc: env.BASE_SEPOLIA_RPC,
    usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    blockMs: 200,
    explorer: "https://sepolia.basescan.org",
  },
  unichain: {
    key: "unichain",
    name: "Unichain Sepolia",
    chain: unichainSepolia,
    rpc: env.UNICHAIN_SEPOLIA_RPC,
    usdc: "0x31d0220469e10c4E71834a79b1f276d740d3768F",
    blockMs: 1000,
    explorer: "https://sepolia.uniscan.xyz",
  },
};
const LASNA_EXPLORER = "https://lasna.reactscan.net";

const erc20 = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
]);
const accountAbi = parseAbi([
  "event Lapsed(address indexed token, address indexed spender, uint256 previousAllowance)",
  "event LapseSkipped(address indexed token, address indexed spender, uint8 reason)",
  "function config() view returns (address reactive, uint96 feeCap, bool paused)",
]);
const reactiveAbi = parseAbi([
  "event LapseRequested(uint256 indexed chainId, address indexed token, address indexed spender, uint8 reason, uint8 attempt)",
  "function setSpender(uint256 chainId, address spender, uint64 ttl)",
  "function lapseAll(uint256 chainId)",
  "function cronOn() view returns (bool)",
  "function defaultTtl() view returns (uint64)",
  "function NEVER() view returns (uint64)",
  "function entries() view returns ((uint64 chainId, address token, address spender, uint64 expiresAt, uint64 sentAt, uint8 attempts)[])",
]);

const walletAccount = privateKeyToAccount(env.WALLET_KEY as Hash);
const ownerAccount = privateKeyToAccount((env.DEPLOYER_KEY || env.PRIVATE_KEY) as Hash);
const lasnaClient = createPublicClient({ chain: lasna, transport: http(env.LASNA_RPC) });
const lasnaOwner = createWalletClient({ account: ownerAccount, chain: lasna, transport: http(env.LASNA_RPC) });

function clients(d: Dest) {
  const pub = createPublicClient({ chain: d.chain, transport: http(d.rpc) }) as PublicClient;
  const wal = createWalletClient({ account: walletAccount, chain: d.chain, transport: http(d.rpc) });
  return { pub, wal };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const short = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;
const randomAddress = () => privateKeyToAccount(generatePrivateKey()).address;

// --- One loop ------------------------------------------------------------------------------------

type Loop = {
  chain: string;
  chainId: number;
  token: Address;
  spender: Address;
  amount: string;
  origin: Hash;
  originBlock: number;
  originTs: number;
  reactive: Hash | null;
  reactiveBlock: number | null;
  reactiveTs: number | null;
  callback: Hash;
  callbackBlock: number;
  callbackTs: number;
  blocks: number;
  chainMs: number;
  wallMs: number;
  at: string;
};

async function waitForLog<T>(fn: () => Promise<T[]>, timeoutMs: number, everyMs = 300): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await fn().catch(() => [] as T[]);
    if (found.length) return found[0];
    await sleep(everyMs);
  }
  throw new Error("timed out waiting for log");
}

/// Public RPCs are load-balanced: a node can be a block behind the one that served the receipt.
async function blockAt(pub: PublicClient, blockNumber: bigint) {
  for (let i = 0; ; i++) {
    try {
      return await pub.getBlock({ blockNumber });
    } catch (e) {
      if (i >= 20) throw e;
      await sleep(500);
    }
  }
}

/// Lapsed logs for one approval. Base Sepolia's RPC caps getLogs at 200 blocks, so long waits
/// query a sliding window over the most recent blocks instead of everything since the approve.
async function lapsedSince(pub: PublicClient, token: Address, spender: Address, from: bigint) {
  const latest = await pub.getBlockNumber();
  const start = latest - 150n > from ? latest - 150n : from;
  return pub.getLogs({ address: WALLET, event: accountAbi[0], args: { token, spender }, fromBlock: start, toBlock: latest });
}

/// Sends approve() from the wallet, then waits for Lapse to revoke it, recording every leg.
async function approveAndWatch(d: Dest, spender: Address, amount: bigint, timeoutMs = 60_000): Promise<Loop> {
  const { pub, wal } = clients(d);
  const lasnaFrom = (await lasnaClient.getBlockNumber()) - 2n;

  const origin = await wal.writeContract({ address: d.usdc, abi: erc20, functionName: "approve", args: [spender, amount] });
  const receipt = await pub.waitForTransactionReceipt({ hash: origin, pollingInterval: 200 });
  const seenOrigin = Date.now();
  const originBlock = await blockAt(pub, receipt.blockNumber);

  const lapsed = await waitForLog(
    () => lapsedSince(pub, d.usdc, spender, receipt.blockNumber),
    timeoutMs,
  );
  const wallMs = Date.now() - seenOrigin;
  const cbBlock = await blockAt(pub, lapsed.blockNumber!);

  const requested = await waitForLog(
    () =>
      lasnaClient.getLogs({
        address: REACTIVE,
        event: reactiveAbi[0],
        args: { chainId: BigInt(d.chain.id), token: d.usdc, spender },
        fromBlock: lasnaFrom,
      }),
    20_000,
    500,
  ).catch(() => null);
  const reactiveBlock = requested ? await blockAt(lasnaClient as PublicClient, requested.blockNumber!) : null;

  const blocks = Number(cbBlock.number - originBlock.number);
  return {
    chain: d.name,
    chainId: d.chain.id,
    token: d.usdc,
    spender,
    amount: amount.toString(),
    origin,
    originBlock: Number(originBlock.number),
    originTs: Number(originBlock.timestamp),
    reactive: requested?.transactionHash ?? null,
    reactiveBlock: reactiveBlock ? Number(reactiveBlock.number) : null,
    reactiveTs: reactiveBlock ? Number(reactiveBlock.timestamp) : null,
    callback: lapsed.transactionHash!,
    callbackBlock: Number(cbBlock.number),
    callbackTs: Number(cbBlock.timestamp),
    blocks,
    chainMs: blocks * d.blockMs,
    wallMs,
    at: new Date().toISOString(),
  };
}

function printLoop(l: Loop, d: Dest) {
  console.log(
    `  ${l.chain}: origin ${short(l.origin)} (block ${l.originBlock}) -> reactive ${l.reactive ? short(l.reactive) : "?"} -> ` +
      `revoke ${short(l.callback)} (block ${l.callbackBlock}) | ${l.blocks} blocks = ${(l.chainMs / 1000).toFixed(1)} s on ${d.name}`,
  );
}

// --- Evidence ------------------------------------------------------------------------------------

const evidenceDir = join(root, "evidence");
const loopsFile = join(evidenceDir, "loops.json");

function readLoops(): Loop[] {
  return existsSync(loopsFile) ? JSON.parse(readFileSync(loopsFile, "utf8")) : [];
}

function pct(sorted: number[], p: number) {
  if (!sorted.length) return NaN;
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, i)];
}

function writeEvidence(loops: Loop[]) {
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(loopsFile, JSON.stringify(loops, null, 2) + "\n");

  const tx = (chainId: number, h: string) => {
    const d = Object.values(DESTS).find((x) => x.chain.id === chainId)!;
    return `[${short(h)}](${d.explorer}/tx/${h})`;
  };
  const rtx = (h: string | null) => (h ? `[${short(h)}](${LASNA_EXPLORER}/tx/${h})` : "n/a");

  let md = "# Lapse live loops\n\n";
  md += "Generated by `contracts/bench/lapse.ts` from real testnet transactions. Each loop: the wallet signs an ";
  md += "unlimited USDC approval to a fresh random spender; LapseReactive on Reactive Lasna sees it and requests ";
  md += "a revoke; the callback proxy calls the wallet (delegated to LapseAccount through EIP-7702), which sets the ";
  md += "allowance back to zero.\n\n";
  md += "Latency is measured on the destination chain: blocks between the approve and the revoke, times the chain's ";
  md += "block time (Base Sepolia 0.2 s, Unichain Sepolia 1 s). Block timestamps are whole seconds, so the block count ";
  md += "is the finer measure. `wall` is what the script saw: from the approve receipt to the revoke log, including RPC ";
  md += "polling (300 ms) and indexing lag.\n\n";

  md += "## Summary\n\n| Chain | Loops | p50 | p95 | min | max | p50 wall |\n|---|---|---|---|---|---|---|\n";
  for (const d of Object.values(DESTS)) {
    const ls = loops.filter((l) => l.chainId === d.chain.id);
    if (!ls.length) continue;
    const ms = ls.map((l) => l.chainMs).sort((a, b) => a - b);
    const wall = ls.map((l) => l.wallMs).sort((a, b) => a - b);
    const s = (v: number) => `${(v / 1000).toFixed(1)} s`;
    md += `| ${d.name} | ${ls.length} | ${s(pct(ms, 50))} | ${s(pct(ms, 95))} | ${s(ms[0])} | ${s(ms[ms.length - 1])} | ${s(pct(wall, 50))} |\n`;
  }

  md += "\n## Loops\n\n| # | Chain | Approve (origin) | Reactive tx (Lasna) | Revoke (callback) | Blocks | Latency | Wall |\n";
  md += "|---|---|---|---|---|---|---|---|\n";
  loops.forEach((l, i) => {
    md += `| ${i + 1} | ${l.chain} | ${tx(l.chainId, l.origin)} | ${rtx(l.reactive)} | ${tx(l.chainId, l.callback)} | ${l.blocks} | ${(l.chainMs / 1000).toFixed(1)} s | ${(l.wallMs / 1000).toFixed(1)} s |\n`;
  });
  writeFileSync(join(evidenceDir, "EVIDENCE.md"), md);
  console.log(`wrote ${loops.length} loops to contracts/evidence/`);
}

// --- Commands ------------------------------------------------------------------------------------

async function status() {
  console.log(`wallet   ${WALLET}`);
  console.log(`reactive ${REACTIVE} (Lasna)`);
  for (const d of Object.values(DESTS)) {
    const { pub } = clients(d);
    const code = await pub.getCode({ address: WALLET });
    const [reactive, feeCap, paused] = await pub.readContract({ address: WALLET, abi: accountAbi, functionName: "config" });
    const bal = await pub.getBalance({ address: WALLET });
    console.log(
      `${d.name}: code ${code} | reactive ${reactive} | feeCap ${feeCap} | paused ${paused} | balance ${Number(bal) / 1e18} ETH`,
    );
  }
  const entries = await lasnaClient.readContract({ address: REACTIVE, abi: reactiveAbi, functionName: "entries" });
  const cron = await lasnaClient.readContract({ address: REACTIVE, abi: reactiveAbi, functionName: "cronOn" });
  const bal = await lasnaClient.getBalance({ address: REACTIVE });
  console.log(`Lasna: ${entries.length} tracked | cron ${cron} | balance ${Number(bal) / 1e18} lREACT`);
  for (const e of entries) console.log(`  ${e.chainId} ${e.token} -> ${e.spender} expires ${e.expiresAt} sent ${e.sentAt}`);
}

async function loops(count: number, which: string) {
  const dests = which === "both" ? [DESTS.base, DESTS.unichain] : [DESTS[which as "base" | "unichain"]];
  const all = readLoops();
  for (let i = 0; i < count; i++) {
    for (const d of dests) {
      try {
        const l = await approveAndWatch(d, randomAddress(), maxUint256);
        printLoop(l, d);
        all.push(l);
        writeEvidence(all);
      } catch (e) {
        console.log(`  ${d.name}: loop failed: ${(e as Error).message}`);
      }
    }
  }
}

async function ownerTx(functionName: "setSpender" | "lapseAll", args: readonly unknown[]) {
  const gasPrice = await lasnaClient.getGasPrice();
  const hash = await lasnaOwner.writeContract({
    address: REACTIVE,
    abi: reactiveAbi,
    functionName,
    args: args as never,
    type: "legacy",
    gasPrice,
  });
  await lasnaClient.waitForTransactionReceipt({ hash });
  return hash;
}

async function sceneUnlimited(which: "base" | "unichain") {
  const d = DESTS[which];
  const stranger = randomAddress();
  console.log(`Approving unlimited USDC to an unknown spender ${stranger} on ${d.name}...`);
  const l = await approveAndWatch(d, stranger, maxUint256);
  printLoop(l, d);
  const { pub } = clients(d);
  const left = await pub.readContract({ address: d.usdc, abi: erc20, functionName: "allowance", args: [WALLET, stranger] });
  console.log(`allowance now ${left}`);
  writeEvidence([...readLoops(), l]);
}

async function sceneTtl() {
  const d = DESTS.base;
  const router = randomAddress();
  const ttl = 60n;
  console.log(`Trusting router ${router} on ${d.name} for ${ttl} s (Lasna)...`);
  console.log(`  setSpender ${await ownerTx("setSpender", [BigInt(d.chain.id), router, ttl])}`);
  const { pub, wal } = clients(d);
  const hash = await wal.writeContract({
    address: d.usdc,
    abi: erc20,
    functionName: "approve",
    args: [router, parseUnits("25", 6)],
  });
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(`Approved 25 USDC to the router: ${hash} (block ${r.blockNumber}). Left alone until the deadline...`);
  const started = Date.now();
  const lapsed = await waitForLog(
    () => lapsedSince(pub, d.usdc, router, r.blockNumber),
    Number(ttl) * 1000 + 60_000,
    1000,
  );
  console.log(`Lapsed after ${((Date.now() - started) / 1000).toFixed(0)} s: revoke ${lapsed.transactionHash}`);
}

async function scenePanic() {
  const never = await lasnaClient.readContract({ address: REACTIVE, abi: reactiveAbi, functionName: "NEVER" });
  const router = randomAddress();
  const approvals: { d: Dest; block: bigint }[] = [];
  for (const d of [DESTS.base, DESTS.unichain]) {
    console.log(`Trusting ${router} forever on ${d.name}, then approving it unlimited...`);
    await ownerTx("setSpender", [BigInt(d.chain.id), router, never]);
    const { pub, wal } = clients(d);
    const hash = await wal.writeContract({ address: d.usdc, abi: erc20, functionName: "approve", args: [router, maxUint256] });
    const r = await pub.waitForTransactionReceipt({ hash });
    approvals.push({ d, block: r.blockNumber });
    console.log(`  approve ${hash}`);
  }
  await sleep(5000); // let Lasna record both approvals
  console.log("Panic button: lapseAll(0) on Lasna...");
  console.log(`  ${await ownerTx("lapseAll", [0n])}`);
  for (const { d, block } of approvals) {
    const { pub } = clients(d);
    const lapsed = await waitForLog(
      () => lapsedSince(pub, d.usdc, router, block),
      60_000,
    );
    console.log(`  ${d.name}: revoked in ${lapsed.transactionHash}`);
  }
}

const [cmd = "status", a, b] = process.argv.slice(2);
const run = {
  status: () => status(),
  loops: () => loops(Number(a ?? 10), b ?? "both"),
  unlimited: () => sceneUnlimited((a as "base" | "unichain") ?? "base"),
  ttl: () => sceneTtl(),
  panic: () => scenePanic(),
}[cmd];
if (!run) {
  console.error(`unknown command ${cmd}`);
  process.exit(1);
}
run().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
