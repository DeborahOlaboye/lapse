// Has the demo wallet sign one approval on testnet, so the dashboard can show Lapse taking it back.
// In real use approvals come from the dApps the wallet uses; this stands in for them.
//
// The key never reaches the browser. It comes from LAPSE_DEMO_WALLET_KEY, or on a local checkout
// from WALLET_KEY in contracts/.env. Without either, the route reports itself disabled and the
// dashboard hides the panel.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createWalletClient,
  getAbiItem,
  http,
  isAddress,
  maxUint256,
  parseEther,
  parseUnits,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { reactiveAbi } from "../../../lib/abi";
import { DEST, destClients, lasnaClient, type ChainKey } from "../../../lib/chains";
import { deployment } from "../../../lib/deployment";

const erc20 = [
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
] as const;

// Stops a burst of clicks from draining the testnet funds that pay for each loop.
const MIN_REACTIVE_BALANCE = parseEther("0.15"); // lREACT on LapseReactive
const MIN_WALLET_GAS = parseEther("0.0001"); // ETH on the destination chain
const MAX_TRACKED = 8;
const COOLDOWN_MS = 6_000;
// Counted from LapseReactive's own Tracked events, so the cap holds across serverless instances.
const MAX_PER_HOUR = 12;
const HOUR_OF_LASNA_BLOCKS = 3_400n; // Lasna makes a block about every 1.08 s
let lastSent = 0;

// Waiting for the approval's receipt can take a few seconds on Unichain Sepolia.
export const maxDuration = 30;

function demoKey(): Hex | null {
  const fromEnv = process.env.LAPSE_DEMO_WALLET_KEY;
  if (fromEnv) return fromEnv as Hex;
  const file = join(process.cwd(), "..", "contracts", ".env");
  if (!existsSync(file)) return null;
  const match = readFileSync(file, "utf8").match(/^WALLET_KEY=(0x[0-9a-fA-F]{64})\s*$/m);
  return match ? (match[1] as Hex) : null;
}

function demoAccount() {
  const key = demoKey();
  if (!key) return null;
  const account = privateKeyToAccount(key);
  // Only the wallet this deployment watches; any other key would sign approvals nobody revokes.
  return account.address.toLowerCase() === deployment.wallet.toLowerCase() ? account : null;
}

const fail = (status: number, error: string) => Response.json({ error }, { status });

export async function GET() {
  return Response.json({ enabled: demoAccount() !== null });
}

export async function POST(request: Request) {
  const account = demoAccount();
  if (!account) return fail(503, "The live demo isn't set up on this server.");

  const body = (await request.json().catch(() => null)) as { chain?: string; spender?: string } | null;
  const key = body?.chain as ChainKey;
  if (key !== "base" && key !== "uni") return fail(400, "Pick Base Sepolia or Unichain Sepolia.");
  const dest = DEST[key];
  const pub = destClients[key];
  const chainId = BigInt(dest.chain.id);
  const reactive = deployment.lasna.LapseReactive;

  // No spender: an unlimited approval to a fresh address nobody trusts. A spender: 25 USDC to one
  // the owner has trusted, which then counts down to its deadline.
  let spender: Address;
  let amount: bigint;
  if (body?.spender === undefined) {
    spender = privateKeyToAccount(generatePrivateKey()).address;
    amount = maxUint256;
  } else {
    if (!isAddress(body.spender)) return fail(400, "That spender isn't an address.");
    spender = body.spender;
    const ttl = await lasnaClient.readContract({ address: reactive, abi: reactiveAbi, functionName: "spenderTtl", args: [chainId, spender] });
    if (ttl === 0n) return fail(400, "That spender isn't trusted on this chain. Add it under Policy first.");
    amount = parseUnits("25", 6);
  }

  if (Date.now() - lastSent < COOLDOWN_MS) return fail(429, "One approval at a time: try again in a few seconds.");
  const head = await lasnaClient.getBlockNumber();
  const [reactiveBalance, entries, gas, recent] = await Promise.all([
    lasnaClient.getBalance({ address: reactive }),
    lasnaClient.readContract({ address: reactive, abi: reactiveAbi, functionName: "entries" }),
    pub.getBalance({ address: account.address }),
    lasnaClient.getLogs({
      address: reactive,
      event: getAbiItem({ abi: reactiveAbi, name: "Tracked" }),
      fromBlock: head - HOUR_OF_LASNA_BLOCKS,
      toBlock: head,
    }),
  ]);
  if (reactiveBalance < MIN_REACTIVE_BALANCE) return fail(503, "LapseReactive is low on lREACT. The demo is paused until it's topped up.");
  if (gas < MIN_WALLET_GAS) return fail(503, `The demo wallet is low on ETH on ${dest.name}.`);
  if (entries.length >= MAX_TRACKED) return fail(429, "Lapse is already tracking several demo approvals. Wait for them to lapse.");
  if (recent.length >= MAX_PER_HOUR) return fail(429, `The live demo has run ${MAX_PER_HOUR} times in the last hour. Try again a little later.`);

  lastSent = Date.now();
  try {
    const wallet = createWalletClient({ account, chain: dest.chain, transport: http() });
    const hash = await wallet.writeContract({ address: dest.usdc, abi: erc20, functionName: "approve", args: [spender, amount] });
    const receipt = await pub.waitForTransactionReceipt({ hash, pollingInterval: 250, timeout: 20_000 });
    return Response.json({
      chain: key,
      token: dest.usdc,
      spender,
      unlimited: amount === maxUint256,
      hash,
      block: receipt.blockNumber.toString(),
    });
  } catch (e) {
    lastSent = 0;
    return fail(502, (e as { shortMessage?: string }).shortMessage ?? "The approval could not be sent.");
  }
}
