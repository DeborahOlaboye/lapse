import { parseAbi } from "viem";

export const reactiveAbi = parseAbi([
  "function owner() view returns (address)",
  "function wallet() view returns (address)",
  "function defaultTtl() view returns (uint64)",
  "function instantThreshold() view returns (uint256)",
  "function active() view returns (bool)",
  "function cronOn() view returns (bool)",
  "function spenderTtl(uint256 chainId, address spender) view returns (uint64)",
  "function entries() view returns ((uint64 chainId, address token, address spender, uint64 expiresAt, uint64 sentAt, uint8 attempts)[])",
  "function setSpender(uint256 chainId, address spender, uint64 ttl)",
  "function setDefaultTtl(uint64 ttl)",
  "function setInstantThreshold(uint256 threshold)",
  "function lapseNow(uint256 chainId, address token, address spender)",
  "function lapseAll(uint256 chainId)",
  "function extend(uint256 chainId, address token, address spender, uint64 by)",
  "event Tracked(uint256 indexed chainId, address indexed token, address indexed spender, uint256 amount, uint64 expiresAt, bytes32 originTx)",
  "event LapseRequested(uint256 indexed chainId, address indexed token, address indexed spender, uint8 reason, uint8 attempt)",
  "event Cleared(uint256 indexed chainId, address indexed token, address indexed spender, bytes32 originTx)",
  "event GaveUp(uint256 indexed chainId, address indexed token, address indexed spender)",
  "event Extended(uint256 indexed chainId, address indexed token, address indexed spender, uint64 expiresAt)",
  "event SpenderSet(uint256 indexed chainId, address indexed spender, uint64 ttl)",
  "event ChainWatched(uint256 indexed chainId, bool watched)",
  "error NotOwner(address caller)",
  "error BadTtl(uint64 ttl)",
  "error NotWatching(uint256 chainId)",
  "error NotTracked(uint256 chainId, address token, address spender)",
  "error NotCountingDown(uint256 chainId, address token, address spender)",
]);

export const accountAbi = parseAbi([
  "function config() view returns (address reactive, uint96 feeCap, bool paused)",
  "function configure(address reactive, uint96 feeCap)",
  "event Lapsed(address indexed token, address indexed spender, uint256 previousAllowance)",
  "event LapseSkipped(address indexed token, address indexed spender, uint8 reason)",
  "error NotSelf()",
]);

export const proxyAbi = parseAbi([
  "function reserves(address) view returns (uint256)",
  "function debt(address) view returns (uint256)",
  "function depositTo(address) payable",
]);

export const tokenAbi = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
]);

/** LapseReactive.Reason */
export const REASON = ["Unlimited", "Expired", "Manual", "Retry"] as const;
export const NEVER = 2n ** 64n - 1n;
/** Default instant-revoke threshold: 2^160 - 1, which also catches Permit2-style maximums. */
export const UNLIMITED = 2n ** 160n - 1n;
