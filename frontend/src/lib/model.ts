import type { Address, Hash } from "viem";
import { DEST, type ChainKey } from "./chains";
import { ago, fmt, H, tokenColors } from "./format";

export type Status = "active" | "revoking" | "revoked";
export type Reason = "Unlimited" | "Expired" | "Manual" | "Retry";

export interface Approval {
  id: string;
  chain: ChainKey;
  token?: Address;
  spender?: Address;
  sym: string;
  hue: number;
  amount: string;
  spenderName: string;
  /** Short spender address. */
  addr: string;
  trusted: boolean;
  unlimited: boolean;
  /** Deadline length in ms; 0 when there is none. */
  total: number;
  /** Deadline (ms epoch), null when there is none. */
  ends: number | null;
  status: Status;
  /** When Lapse saw the approval (ms epoch). */
  seen: number;
  sentAt?: number;
  doneAt?: number;
  reason?: Reason;
  originTx?: Hash;
  clearTx?: Hash;
  attempts?: number;
}

export interface Trusted {
  id: string;
  name: string;
  addr: string;
  address?: Address;
  chain: ChainKey;
  ttl: string;
}

export interface ActivityItem {
  id: string;
  t: number;
  title: string;
  sub: string;
  chain: string;
  hash: string;
  href?: string;
  latency: string;
  tone: string;
}

export interface FeeRow {
  label: string;
  value: string;
}

export interface InstallChain {
  key: ChainKey;
  name: string;
  installed: boolean | null;
  detail: string;
}

export interface LapseView {
  ready: boolean;
  error: string | null;
  now: number;
  wallet: string;
  /** The owner of LapseReactive, who signs policy changes on Lasna. */
  owner: string | null;
  approvals: Approval[];
  trusted: Trusted[];
  activity: ActivityItem[];
  ttlSeconds: number;
  unlimitedOn: boolean;
  feeMode: "cap" | "prepay";
  feeCap: FeeRow[];
  reserve: FeeRow[];
  reserveNote: string;
  install: InstallChain[];
  installCommand: string | null;
  watching: boolean;
}

export interface NewTrusted {
  name: string;
  address: string;
  chain: ChainKey;
  /** null: no deadline. */
  ttlSeconds: number | null;
}

export interface Actions {
  revoke(a: Approval): Promise<void>;
  /** Revokes an approval Lapse isn't tracking, e.g. one made before installing. */
  revokeAddress(chain: ChainKey, token: string, spender: string): Promise<void>;
  extend(a: Approval): Promise<void>;
  lapseAll(): Promise<void>;
  setTtl(seconds: number): Promise<void>;
  toggleUnlimited(): Promise<void>;
  addTrusted(input: NewTrusted): Promise<void>;
  removeTrusted(t: Trusted): Promise<void>;
  setFeeMode(mode: "cap" | "prepay"): Promise<void>;
  topUp(): Promise<void>;
  /** Resolves "done" once installed, "manual" when the user has to run a command. */
  install(ttlSeconds: number): Promise<"done" | "manual">;
}

export type Flash = (message: string) => void;

export const TTL_OPTIONS: [number, string, string][] = [
  [3600, "1h", "quick"],
  [86400, "24h", "default"],
  [604800, "7d", "relaxed"],
  [2592000, "30d", "long"],
];

/** Everything a row, the hero card and the drawer need to draw one approval. */
export function rowView(a: Approval, now: number) {
  let tone: string;
  let toneSoft: string;
  let statusLabel: string;
  let remaining: string;
  let pct: string;
  let dotAnim = "none";
  if (a.status === "revoked") {
    tone = "var(--faint)";
    toneSoft = "var(--line)";
    statusLabel = "Revoked";
    remaining = "—";
    pct = "0%";
  } else if (a.status === "revoking") {
    tone = "var(--danger)";
    toneSoft = "var(--dangerSoft)";
    statusLabel = a.unlimited ? "Revoking unlimited" : "Revoking";
    remaining = "now";
    pct = "100%";
    dotAnim = "lpPulse 1s infinite";
  } else if (!a.ends) {
    tone = "var(--accent)";
    toneSoft = "var(--accentSoft)";
    statusLabel = "Trusted · no deadline";
    remaining = "∞";
    pct = "100%";
  } else {
    const r = a.ends - now;
    remaining = fmt(r);
    pct = `${Math.max(2, Math.min(100, (r / Math.max(1, a.total)) * 100))}%`;
    const urgent = r < H;
    tone = urgent ? "var(--warn)" : "var(--accent)";
    toneSoft = urgent ? "var(--warnSoft)" : "var(--accentSoft)";
    statusLabel = urgent ? "Lapsing soon" : "Counting down";
  }
  return {
    tone,
    toneSoft,
    statusLabel,
    remaining,
    pct,
    dotAnim,
    chainLabel: DEST[a.chain].name,
    opacity: a.status === "revoked" ? 0.55 : 1,
    token: tokenColors(a.hue),
  };
}

export interface TimelineStep {
  title: string;
  sub: string;
  dot: string;
  ring: string;
  fg: string;
}

export function timelineOf(a: Approval, now: number): TimelineStep[] {
  const done = a.status === "revoked";
  const rv = a.status === "revoking" || done;
  const chain = DEST[a.chain].name;
  const T = (title: string, sub: string, on: boolean, cur = false): TimelineStep => ({
    title,
    sub,
    dot: on ? "var(--accent)" : "var(--surface)",
    ring: cur ? "var(--danger)" : on ? "var(--accent)" : "var(--line)",
    fg: on || cur ? "var(--ink)" : "var(--faint)",
  });
  const instant = a.unlimited && !a.trusted;
  return [
    T("Approval seen", `${ago(now - a.seen)} · Approval event on ${chain}`, true),
    T(
      "Classified on Reactive",
      instant
        ? "Unlimited to an unknown spender → revoke now"
        : a.reason === "Manual" && !a.ends
          ? "Revoke requested by hand"
          : a.trusted && !a.ends
            ? "Trusted spender, no deadline"
            : `Deadline set · ${fmt(a.total)}`,
      true,
    ),
    T(
      "Deadline",
      instant ? "Skipped — revoked immediately" : a.ends ? (rv ? "Reached" : `in ${fmt(a.ends - now)}`) : "None",
      rv || instant,
    ),
    T("Revoke sent", "lapse() via the callback proxy", rv, a.status === "revoking"),
    T(
      "Confirmed on chain",
      done
        ? `Approval(wallet, spender, 0) · ${ago(now - (a.doneAt ?? now))}`
        : "Waiting for the token’s own event",
      done,
    ),
  ];
}
