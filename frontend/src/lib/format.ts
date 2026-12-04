export const S = 1e3;
export const M = 60e3;
export const H = 3600e3;
export const D = 24 * H;

/** Countdown: "2h 14m", "47m 12s", "42s". */
export function fmt(ms: number): string {
  if (ms <= 0) return "0s";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const x = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m) return `${m}m ${String(x).padStart(2, "0")}s`;
  return `${x}s`;
}

export function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** A deadline length, the way the policy screen names it: 1h, 24h, 7d, 30d, 2m. */
export function ttlLabel(seconds: number): string {
  if (seconds >= 2 * 86400 && seconds % 86400 === 0) return `${seconds / 86400}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

export const short = (a: string, head = 6, tail = 4) => (a.length > head + tail ? `${a.slice(0, head)}…${a.slice(-tail)}` : a);

const KNOWN_HUES: Record<string, number> = {
  USDC: 250,
  WETH: 300,
  ETH: 300,
  DAI: 85,
  LINK: 230,
  OP: 25,
  USDT: 160,
  COMP: 140,
  UNI: 330,
};

export function hueOf(sym: string): number {
  if (sym in KNOWN_HUES) return KNOWN_HUES[sym];
  let h = 0;
  for (const c of sym) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

export function tokenColors(hue: number) {
  return { background: `oklch(0.9 0.05 ${hue})`, color: `oklch(0.38 0.1 ${hue})` };
}

/** Token amount for display: "1,000.00", "Unlimited". */
export function amountLabel(raw: bigint, decimals: number, unlimited: boolean): string {
  if (unlimited) return "Unlimited";
  const base = 10n ** BigInt(decimals);
  const whole = raw / base;
  const frac = Number(raw % base) / Number(base);
  const value = Number(whole) + frac;
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: value < 1 ? 6 : 2 });
}

export function ethLabel(wei: bigint): string {
  if (wei === 0n) return "0 ETH";
  const eth = Number(wei) / 1e18;
  return `${eth.toLocaleString("en-US", { maximumSignificantDigits: 3 })} ETH`;
}

export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}
