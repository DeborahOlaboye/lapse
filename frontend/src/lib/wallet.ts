import {
  BaseError,
  ContractFunctionRevertedError,
  UserRejectedRequestError,
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  http,
  type Abi,
  type Address,
  type Chain,
  type Hash,
} from "viem";
import { lasna } from "./chains";
import { short } from "./format";
import type { Flash } from "./model";

const FRIENDLY: Record<string, string> = {
  NotOwner: "Only the owner of this LapseReactive can change it.",
  NotCountingDown: "That approval has no deadline to extend, or its revoke is already on its way.",
  NotTracked: "Lapse is no longer tracking that approval.",
  NotWatching: "Lapse isn't watching that chain.",
  BadTtl: "That deadline is out of range (at most 365 days).",
  NotSelf: "Only the wallet itself can change its own settings.",
};

/** A short, human message for anything a write can throw. */
export function explain(err: unknown): string {
  if (err instanceof BaseError) {
    if (err.walk((e) => e instanceof UserRejectedRequestError)) return "Cancelled in your wallet.";
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = revert?.data?.errorName;
    if (name && FRIENDLY[name]) return FRIENDLY[name];
    if (name) return `Reverted: ${name}`;
    return err.shortMessage;
  }
  const code = (err as { code?: number })?.code;
  if (code === 4001) return "Cancelled in your wallet.";
  return err instanceof Error ? err.message : String(err);
}

export interface Write {
  chain: Chain;
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
  /** Only this account may send it, e.g. the reactive contract's owner. */
  from?: { address: Address; role: string };
  label: string;
}

/**
 * Sends one contract call from the browser wallet: connects, checks the account, switches (or
 * adds) the chain, dry-runs it for a readable revert reason, then waits for the receipt.
 */
export async function send(w: Write, flash: Flash): Promise<Hash> {
  const eth = window.ethereum;
  if (!eth) throw new Error("No browser wallet found. Install one to make changes.");
  const wallet = createWalletClient({ transport: custom(eth) });
  const [account] = await wallet.requestAddresses();
  window.dispatchEvent(new CustomEvent("lapse:connected", { detail: account }));
  if (w.from && account.toLowerCase() !== w.from.address.toLowerCase()) {
    throw new Error(`Only the ${w.from.role} (${short(w.from.address)}) can do this. Switch accounts in your wallet.`);
  }

  if ((await wallet.getChainId()) !== w.chain.id) {
    try {
      await wallet.switchChain({ id: w.chain.id });
    } catch (err) {
      const code = (err as { code?: number }).code ?? ((err as BaseError).cause as { code?: number })?.code;
      if (code !== 4902 && !(err instanceof BaseError && /unrecognized|not been added|unknown chain/i.test(err.message))) throw err;
      await wallet.addChain({ chain: w.chain });
      await wallet.switchChain({ id: w.chain.id });
    }
  }

  const pub = createPublicClient({ chain: w.chain, transport: http() });
  await pub.simulateContract({
    account,
    address: w.address,
    abi: w.abi,
    functionName: w.functionName,
    args: w.args,
    value: w.value,
  } as Parameters<typeof pub.simulateContract>[0]);

  flash(`Confirm in your wallet · ${w.label}`);
  const data = encodeFunctionData({ abi: w.abi, functionName: w.functionName, args: w.args } as Parameters<typeof encodeFunctionData>[0]);
  // Lasna prices gas the old way; its fee history is not reliable for EIP-1559 estimates.
  const fees = w.chain.id === lasna.id ? { type: "legacy" as const, gasPrice: await pub.getGasPrice() } : {};
  const hash = await wallet.sendTransaction({ account, chain: w.chain, to: w.address, data, value: w.value, ...fees });

  flash(`Sent · waiting for ${w.chain.name}`);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${w.label} reverted on ${w.chain.name}.`);
  return hash;
}
