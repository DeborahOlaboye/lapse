import { useCallback, useEffect, useMemo, useState } from "react";
import { decodeEventLog, isAddress, parseEventLogs, zeroHash, type Address, type Hash } from "viem";
import { accountAbi, NEVER, proxyAbi, reactiveAbi, tokenAbi, UNLIMITED } from "./abi";
import { CHAIN_KEYS, DEST, destClients, keyOf, lasna, lasnaClient, txUrl, type ChainKey } from "./chains";
import { deployment } from "./deployment";
import { amountLabel, ethLabel, hueOf, seconds, short, ttlLabel } from "./format";
import type { Actions, ActivityItem, Approval, Flash, InstallChain, LapseView, Reason, Trusted } from "./model";
import { explain, send, type Write } from "./wallet";

// Reads one wallet's Lapse from the chain: LapseReactive's state and event history on Lasna,
// plus the wallet's delegation, fee settings and revoke transactions on Base and Unichain
// Sepolia. Everything shown in live mode comes from here.

const dep = deployment;
const REACTIVE = dep?.lasna.LapseReactive;
const WALLET = dep?.wallet;
const ACCOUNT: Record<ChainKey, Address> = { base: dep?.baseSepolia.LapseAccount, uni: dep?.unichainSepolia.LapseAccount };
const CHAIN_ID: Record<ChainKey, number> = { base: DEST.base.chain.id, uni: DEST.uni.chain.id };
const REASONS: Reason[] = ["Unlimited", "Expired", "Manual", "Retry"];
const SKIP_TEXT = ["Wallet paused", "Allowance was already zero", "Token refused approve(0)"];
/** Measured on a Base Sepolia fork, see the README. */
const FEE_PER_REVOKE = 500_000_000_000n;
const DEFAULT_FEE_CAP = 10_000_000_000_000n; // 0.00001 ETH
const KNOWN: Record<string, string> = { "0x000000000022d473030f116ddee9f6b43ac78ba3": "Permit2" };

const k3 = (chainId: number | bigint, token: string, spender: string) =>
  `${Number(chainId)}:${token.toLowerCase()}:${spender.toLowerCase()}`;
const k2 = (chainId: number | bigint, spender: string) => `${Number(chainId)}:${spender.toLowerCase()}`;

// --- Event history (Lasna) ------------------------------------------------------------------

interface Base3 {
  key: string;
  chainId: number;
  token: Address;
  spender: Address;
  ts: number;
  tx: Hash;
}
type Ev =
  | (Base3 & { kind: "Tracked"; amount: bigint; expiresAt: bigint; origin: Hash })
  | (Base3 & { kind: "LapseRequested"; reason: number; attempt: number })
  | (Base3 & { kind: "Cleared"; origin: Hash })
  | (Base3 & { kind: "GaveUp" })
  | { kind: "SpenderSet"; chainId: number; spender: Address; ttl: bigint; ts: number; tx: Hash }
  | { kind: "ChainWatched"; chainId: number; watched: boolean; ts: number; tx: Hash };

const history = { events: [] as Ev[], next: null as bigint | null };
const CHUNK = 25_000n; // Lasna's RPC allows 30,000 blocks per getLogs
let syncing: Promise<boolean> | null = null;

/** One sync at a time: two overlapping ones would read the same blocks twice. */
function syncHistory(): Promise<boolean> {
  syncing ??= readNewEvents().finally(() => {
    syncing = null;
  });
  return syncing;
}

async function readNewEvents(): Promise<boolean> {
  const head = await lasnaClient.getBlockNumber();
  if (history.next === null) {
    history.next = dep.lasna.fromBlock != null ? BigInt(dep.lasna.fromBlock) : head > 150_000n ? head - 150_000n : 0n;
  }
  let changed = false;
  let from: bigint = history.next;
  while (from <= head) {
    const to: bigint = from + CHUNK - 1n < head ? from + CHUNK - 1n : head;
    const logs = await lasnaClient.getLogs({ address: REACTIVE, fromBlock: from, toBlock: to });
    const parsed = parseEventLogs({ abi: reactiveAbi, logs });
    // Lasna's public RPC sends blockTimestamp 0x0 on logs, so 0 counts as missing too.
    const stampOf = (l: (typeof parsed)[number]) => (l.blockTimestamp ? Number(l.blockTimestamp) * 1000 : null);
    const missing = [...new Set(parsed.filter((l) => stampOf(l) === null).map((l) => l.blockNumber))];
    const stamps = new Map<bigint, number>();
    await Promise.all(
      missing.map(async (n) => stamps.set(n, Number((await lasnaClient.getBlock({ blockNumber: n })).timestamp) * 1000)),
    );
    for (const l of parsed) {
      const ts = stampOf(l) ?? stamps.get(l.blockNumber) ?? Date.now();
      const tx = l.transactionHash;
      let ev: Ev | null = null;
      switch (l.eventName) {
        case "Tracked":
        case "LapseRequested":
        case "Cleared":
        case "GaveUp": {
          const a = l.args;
          const base = { key: k3(a.chainId, a.token, a.spender), chainId: Number(a.chainId), token: a.token, spender: a.spender, ts, tx };
          if (l.eventName === "Tracked") ev = { ...base, kind: "Tracked", amount: l.args.amount, expiresAt: l.args.expiresAt, origin: l.args.originTx };
          else if (l.eventName === "LapseRequested") ev = { ...base, kind: "LapseRequested", reason: l.args.reason, attempt: l.args.attempt };
          else if (l.eventName === "Cleared") ev = { ...base, kind: "Cleared", origin: l.args.originTx };
          else ev = { ...base, kind: "GaveUp" };
          break;
        }
        case "SpenderSet":
          ev = { kind: "SpenderSet", chainId: Number(l.args.chainId), spender: l.args.spender, ttl: l.args.ttl, ts, tx };
          break;
        case "ChainWatched":
          ev = { kind: "ChainWatched", chainId: Number(l.args.chainId), watched: l.args.watched, ts, tx };
          break;
      }
      if (ev) {
        history.events.push(ev);
        changed = true;
      }
    }
    from = to + 1n;
    history.next = from;
  }
  return changed;
}

// --- Current state (Lasna) ------------------------------------------------------------------

interface Entry {
  chainId: bigint;
  token: Address;
  spender: Address;
  expiresAt: bigint;
  sentAt: bigint;
  attempts: number;
}
interface Snapshot {
  entries: readonly Entry[];
  defaultTtl: bigint;
  instantThreshold: bigint;
  active: boolean;
  owner: Address;
}

async function readSnapshot(): Promise<Snapshot> {
  const c = { address: REACTIVE, abi: reactiveAbi } as const;
  const [entries, defaultTtl, instantThreshold, active, owner] = await Promise.all([
    lasnaClient.readContract({ ...c, functionName: "entries" }),
    lasnaClient.readContract({ ...c, functionName: "defaultTtl" }),
    lasnaClient.readContract({ ...c, functionName: "instantThreshold" }),
    lasnaClient.readContract({ ...c, functionName: "active" }),
    lasnaClient.readContract({ ...c, functionName: "owner" }),
  ]);
  return { entries, defaultTtl, instantThreshold, active, owner };
}

// --- Token metadata and destination transactions, cached across reloads ---------------------

function stored<T>(name: string): Record<string, T> {
  try {
    return JSON.parse(localStorage.getItem(name) ?? "{}") as Record<string, T>;
  } catch {
    return {};
  }
}
function store(name: string, value: unknown) {
  try {
    localStorage.setItem(name, JSON.stringify(value));
  } catch {
    // storage full or blocked: caching is optional
  }
}

const tokens = stored<{ symbol: string; decimals: number }>("lapse.tokens");
const tokenPending = new Set<string>();

async function loadTokens(list: [ChainKey, Address][]): Promise<boolean> {
  const todo = list.filter(([k, t]) => {
    const id = `${k}:${t.toLowerCase()}`;
    return !(id in tokens) && !tokenPending.has(id);
  });
  await Promise.all(
    todo.map(async ([k, t]) => {
      const id = `${k}:${t.toLowerCase()}`;
      tokenPending.add(id);
      try {
        const [symbol, decimals] = await Promise.all([
          destClients[k].readContract({ address: t, abi: tokenAbi, functionName: "symbol" }),
          destClients[k].readContract({ address: t, abi: tokenAbi, functionName: "decimals" }),
        ]);
        tokens[id] = { symbol, decimals };
      } catch {
        tokens[id] = { symbol: short(t, 4, 2), decimals: 18 };
      } finally {
        tokenPending.delete(id);
      }
    }),
  );
  if (todo.length) store("lapse.tokens", tokens);
  return todo.length > 0;
}

interface TxInfo {
  block: string;
  ts: number;
  lapsed: boolean;
  skip: number | null;
}
/** null: the transaction could not be found after a few tries. */
const txs = stored<TxInfo | null>("lapse.txs");
const txPending = new Set<string>();
const txFailures = new Map<string, number>();

async function loadTxs(list: [ChainKey, Hash][]): Promise<boolean> {
  const todo = list.filter(([k, h]) => !(`${k}:${h}` in txs) && !txPending.has(`${k}:${h}`)).slice(0, 12);
  let loaded = false;
  for (let i = 0; i < todo.length; i += 3) {
    await Promise.all(
      todo.slice(i, i + 3).map(async ([k, hash]) => {
        const id = `${k}:${hash}`;
        txPending.add(id);
        try {
          const c = destClients[k];
          const r = await c.getTransactionReceipt({ hash });
          const b = await c.getBlock({ blockNumber: r.blockNumber });
          let lapsed = false;
          let skip: number | null = null;
          for (const log of r.logs) {
            if (log.address.toLowerCase() !== WALLET.toLowerCase()) continue;
            try {
              const d = decodeEventLog({ abi: accountAbi, data: log.data, topics: log.topics });
              if (d.eventName === "Lapsed") lapsed = true;
              if (d.eventName === "LapseSkipped") skip = d.args.reason;
            } catch {
              // another event from the wallet
            }
          }
          txs[id] = { block: r.blockNumber.toString(), ts: Number(b.timestamp) * 1000, lapsed, skip };
          loaded = true;
        } catch {
          // not indexed yet or an RPC hiccup: try again on the next poll, a few times
          const n = (txFailures.get(id) ?? 0) + 1;
          txFailures.set(id, n);
          if (n >= 4) {
            txs[id] = null;
            loaded = true;
          }
        } finally {
          txPending.delete(id);
        }
      }),
    );
  }
  // Only what was found is kept across reloads; a miss is retried in the next session.
  if (loaded) store("lapse.txs", Object.fromEntries(Object.entries(txs).filter(([, v]) => v !== null)));
  return loaded;
}

// --- Wallet on each destination chain -------------------------------------------------------

interface ChainState {
  delegate: Address | null;
  configured: boolean;
  feeCap: bigint | null;
  reserves: bigint | null;
  debt: bigint | null;
}

async function readChain(key: ChainKey): Promise<ChainState> {
  const c = destClients[key];
  const proxy = { address: DEST[key].callbackProxy, abi: proxyAbi } as const;
  const [code, config, reserves, debt] = await Promise.all([
    c.getCode({ address: WALLET }),
    c.readContract({ address: WALLET, abi: accountAbi, functionName: "config" }).catch(() => null),
    c.readContract({ ...proxy, functionName: "reserves", args: [WALLET] }).catch(() => null),
    c.readContract({ ...proxy, functionName: "debt", args: [WALLET] }).catch(() => null),
  ]);
  const delegate = code && code.toLowerCase().startsWith("0xef0100") ? (`0x${code.slice(8, 48)}` as Address) : null;
  return {
    delegate,
    configured: !!config && config[0].toLowerCase() === REACTIVE.toLowerCase(),
    feeCap: config ? config[1] : null,
    reserves,
    debt,
  };
}

// --- Building the view ----------------------------------------------------------------------

interface Cycle {
  tracked?: Extract<Ev, { kind: "Tracked" }>;
  reason?: number;
  requestTs?: number;
  attempts: number;
}
interface Closed {
  key: string;
  chainId: number;
  token: Address;
  spender: Address;
  cycle: Cycle;
  end: Extract<Ev, { kind: "Cleared" | "GaveUp" }>;
}

function digest(events: Ev[]) {
  const open = new Map<string, Cycle>();
  const closed: Closed[] = [];
  const lastClosed = new Map<string, Closed>();
  const trust = new Map<string, { chainId: number; spender: Address; ttl: bigint }>();
  let deploy: { tx: Hash; ts: number } | null = null;
  for (const ev of events) {
    switch (ev.kind) {
      case "Tracked":
        open.set(ev.key, { tracked: ev, attempts: 0 });
        break;
      case "LapseRequested": {
        const c = open.get(ev.key) ?? { attempts: 0 };
        if (ev.reason !== 3 && c.reason === undefined) c.reason = ev.reason;
        c.requestTs ??= ev.ts;
        c.attempts = ev.attempt;
        open.set(ev.key, c);
        break;
      }
      case "Cleared":
      case "GaveUp": {
        const done: Closed = { key: ev.key, chainId: ev.chainId, token: ev.token, spender: ev.spender, cycle: open.get(ev.key) ?? { attempts: 0 }, end: ev };
        closed.push(done);
        lastClosed.set(ev.key, done);
        open.delete(ev.key);
        break;
      }
      case "SpenderSet":
        trust.set(k2(ev.chainId, ev.spender), { chainId: ev.chainId, spender: ev.spender, ttl: ev.ttl });
        break;
      case "ChainWatched":
        deploy ??= { tx: ev.tx, ts: ev.ts };
        break;
    }
  }
  return { open, closed, lastClosed, trust, deploy };
}

/** Destination transactions the activity feed needs: each revoke, and for instant revokes the approval too. */
function neededTxs(closed: Closed[]): [ChainKey, Hash][] {
  const out: [ChainKey, Hash][] = [];
  for (const c of closed.slice(-25).reverse()) {
    const key = keyOf(c.chainId);
    if (!key || c.end.kind !== "Cleared" || c.end.origin === zeroHash) continue;
    out.push([key, c.end.origin]);
    if (c.cycle.reason === 0 && c.cycle.tracked) out.push([key, c.cycle.tracked.origin]);
  }
  return out;
}

interface Inputs {
  now: number;
  snap: Snapshot | null;
  chains: Partial<Record<ChainKey, ChainState>>;
  names: Record<string, string>;
  error: string | null;
}

function buildView({ now, snap, chains, names, error }: Inputs): LapseView {
  const { open, closed, lastClosed, trust, deploy } = digest(history.events);
  const trustTtl = (chainId: number, spender: string) => trust.get(k2(chainId, spender))?.ttl ?? 0n;
  const nameOf = (chainId: number, spender: string, trusted: boolean) =>
    names[k2(chainId, spender)] ?? KNOWN[spender.toLowerCase()] ?? (trusted ? "Trusted spender" : "Unknown spender");
  const threshold = snap?.instantThreshold ?? UNLIMITED;

  function approval(chain: ChainKey, chainId: number, token: Address, spender: Address, cycle: Cycle | undefined, entry?: Entry, cleared?: Closed): Approval {
    const info = tokens[`${chain}:${token.toLowerCase()}`];
    const trusted = trustTtl(chainId, spender) !== 0n;
    const raw = cycle?.tracked?.amount;
    const instant = cycle?.reason === 0 || (raw !== undefined && !trusted && threshold !== 0n && raw >= threshold);
    const seen = cycle?.tracked?.ts ?? cycle?.requestTs ?? cleared?.end.ts ?? now;
    const expiresAt = entry?.expiresAt ?? cycle?.tracked?.expiresAt;
    const ends = expiresAt === undefined || expiresAt === NEVER ? null : Number(expiresAt) * 1000;
    let status: Approval["status"] = "revoked";
    if (entry) status = entry.sentAt !== 0n || (ends !== null && now >= ends) ? "revoking" : "active";
    return {
      id: k3(chainId, token, spender),
      chain,
      token,
      spender,
      sym: info?.symbol ?? "…",
      hue: hueOf(info?.symbol ?? token),
      amount: raw !== undefined ? amountLabel(raw, info?.decimals ?? 18, raw >= UNLIMITED) : "—",
      spenderName: nameOf(chainId, spender, trusted),
      addr: short(spender),
      trusted,
      unlimited: instant,
      total: ends ? Math.max(1000, ends - seen) : 0,
      ends: instant ? null : ends,
      status,
      seen,
      sentAt: entry && entry.sentAt !== 0n ? Number(entry.sentAt) * 1000 : cycle?.requestTs,
      doneAt: cleared?.end.ts,
      reason: cycle?.reason !== undefined ? REASONS[cycle.reason] : undefined,
      originTx: cycle?.tracked?.origin,
      clearTx: cleared?.end.kind === "Cleared" ? cleared.end.origin : undefined,
      attempts: entry?.attempts,
    };
  }

  // Approvals: everything tracked now, then what was revoked in the last day.
  const approvals: Approval[] = [];
  const liveKeys = new Set<string>();
  for (const e of snap?.entries ?? []) {
    const chain = keyOf(e.chainId);
    if (!chain) continue;
    const key = k3(e.chainId, e.token, e.spender);
    liveKeys.add(key);
    approvals.push(approval(chain, Number(e.chainId), e.token, e.spender, open.get(key), e));
  }
  const order = (a: Approval) => (a.status === "revoking" ? 0 : a.ends ? 1 : 2);
  approvals.sort((a, b) => order(a) - order(b) || (a.ends ?? 0) - (b.ends ?? 0));
  const revoked = [...lastClosed.values()]
    .filter((c) => !liveKeys.has(c.key) && c.end.kind === "Cleared" && c.end.origin !== zeroHash && now - c.end.ts < 86_400_000)
    .sort((a, b) => b.end.ts - a.end.ts)
    .slice(0, 8);
  for (const c of revoked) {
    const chain = keyOf(c.chainId);
    if (chain) approvals.push(approval(chain, c.chainId, c.token, c.spender, c.cycle, undefined, c));
  }

  // Activity: every revoke Lapse closed, newest first, with its latency on the destination chain.
  const activity: ActivityItem[] = [];
  for (const c of closed.slice(-40).reverse()) {
    const chain = keyOf(c.chainId);
    if (!chain) continue;
    const info = tokens[`${chain}:${c.token.toLowerCase()}`];
    const sym = info?.symbol ?? short(c.token);
    const name = nameOf(c.chainId, c.spender, trustTtl(c.chainId, c.spender) !== 0n);
    const base = { id: `${c.end.tx}:${c.key}`, t: c.end.ts, chain: DEST[chain].name };
    if (c.end.kind === "GaveUp") {
      activity.push({ ...base, title: `Gave up on ${sym} approval`, sub: `No confirmation after ${c.cycle.attempts} attempts · ${name}`, hash: short(c.end.tx), href: txUrl("lasna", c.end.tx), latency: `${c.cycle.attempts} attempts`, tone: "var(--warn)" });
      continue;
    }
    if (c.end.origin === zeroHash) {
      activity.push({ ...base, chain: "Lasna", title: `Stopped tracking ${sym} approval`, sub: `Forgotten by the owner, not revoked · ${name}`, hash: short(c.end.tx), href: txUrl("lasna", c.end.tx), latency: "—", tone: "var(--faint)" });
      continue;
    }
    const tx = txs[`${chain}:${c.end.origin}`];
    const reason = c.cycle.reason;
    let title: string;
    let sub: string;
    let tone = "var(--accent)";
    let latency = "…";
    if (tx === null) latency = "—";
    if (tx?.skip != null) {
      title = `${sym} revoke skipped`;
      sub = `${SKIP_TEXT[tx.skip] ?? "Skipped"} · ${name}`;
      tone = "var(--muted)";
      latency = "ack";
    } else if (reason === 0) {
      title = `Unlimited ${sym} approval revoked`;
      sub = `${name} ${short(c.spender)}`;
      tone = "var(--danger)";
      const approvalTx = c.cycle.tracked ? txs[`${chain}:${c.cycle.tracked.origin}`] : undefined;
      if (approvalTx === null) latency = "—";
      if (tx && approvalTx) latency = seconds((Number(tx.block) - Number(approvalTx.block)) * DEST[chain].blockMs);
    } else if (reason === 1) {
      title = `${sym} approval lapsed`;
      sub = `Deadline reached · ${name}`;
      const deadline = c.cycle.tracked ? Number(c.cycle.tracked.expiresAt) * 1000 : null;
      if (tx && deadline) latency = `${Math.max(0, Math.round((tx.ts - deadline) / 1000))}s past deadline`;
    } else if (reason === 2) {
      title = `${sym} approval revoked`;
      sub = `Revoked from Reactive Network · ${name}`;
      tone = "var(--ink)";
      if (tx && c.cycle.requestTs) latency = `${Math.max(0, Math.round((tx.ts - c.cycle.requestTs) / 1000))}s`;
    } else {
      title = `${sym} approval cleared`;
      sub = `Set to zero by the wallet itself · ${name}`;
      tone = "var(--muted)";
      latency = "by hand";
    }
    activity.push({ ...base, title, sub, tone, latency, hash: short(c.end.origin), href: txUrl(chain, c.end.origin) });
  }
  if (deploy) {
    activity.push({ id: deploy.tx, t: deploy.ts, title: "Lapse deployed", sub: "LapseReactive on Lasna, watching Base Sepolia and Unichain Sepolia", chain: "Lasna", hash: short(deploy.tx), href: txUrl("lasna", deploy.tx), latency: "1 tx", tone: "var(--ink)" });
  }

  const trusted: Trusted[] = [...trust.values()]
    .filter((t) => t.ttl !== 0n && keyOf(t.chainId))
    .map((t) => ({
      id: k2(t.chainId, t.spender),
      name: nameOf(t.chainId, t.spender, true),
      addr: short(t.spender),
      address: t.spender,
      chain: keyOf(t.chainId)!,
      ttl: t.ttl === NEVER ? "None" : ttlLabel(Number(t.ttl)),
    }));

  const states = CHAIN_KEYS.map((key) => [key, chains[key]] as const);
  const caps = states.map(([, s]) => s?.feeCap ?? null);
  const reserveTotal = states.reduce((sum, [, s]) => sum + (s?.reserves ?? 0n), 0n);
  const install: InstallChain[] = states.map(([key, s]) => {
    const ok = !!s && s.delegate?.toLowerCase() === ACCOUNT[key].toLowerCase() && s.configured;
    return {
      key,
      name: DEST[key].name,
      installed: s ? ok : null,
      detail: !s ? "Checking…" : ok ? `Delegated to LapseAccount ${short(s.delegate!)}` : s.delegate ? `Delegated to another contract ${short(s.delegate)}` : "Not delegated yet",
    };
  });

  return {
    ready: !!snap,
    error,
    now,
    wallet: WALLET,
    owner: snap?.owner ?? null,
    approvals,
    trusted,
    activity,
    ttlSeconds: Number(snap?.defaultTtl ?? 0n),
    unlimitedOn: threshold !== 0n,
    feeMode: caps.every((c) => c === 0n) ? "prepay" : "cap",
    feeCap: states.map(([key, s]) => ({
      label: `feeCap · ${DEST[key].name}`,
      value: !s ? "…" : s.feeCap != null ? ethLabel(s.feeCap) : "not installed",
    })),
    reserve: states.map(([key, s]) => ({
      label: `Reserve · ${DEST[key].name}`,
      value: s?.reserves != null ? ethLabel(s.reserves) + (s.debt ? ` · owes ${ethLabel(s.debt)}` : "") : "…",
    })),
    reserveNote: `≈ ${Number(reserveTotal / FEE_PER_REVOKE).toLocaleString("en-US")} revokes`,
    install,
    installCommand: CHAIN_KEYS.map(
      (key) =>
        `cast send ${WALLET} "configure(address,uint96)" ${REACTIVE} ${DEFAULT_FEE_CAP} \\\n  --auth ${ACCOUNT[key]} \\\n  --private-key $WALLET_KEY --rpc-url $${key === "base" ? "BASE_SEPOLIA_RPC" : "UNICHAIN_SEPOLIA_RPC"}`,
    ).join("\n\n"),
    watching: snap?.active ?? true,
  };
}

// --- Hook -----------------------------------------------------------------------------------

export function useLive(flash: Flash): { view: LapseView; actions: Actions } {
  const [now, setNow] = useState(Date.now());
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [rev, setRev] = useState(0);
  const [chains, setChains] = useState<Partial<Record<ChainKey, ChainState>>>({});
  const [error, setError] = useState<string | null>(null);
  const [names, setNames] = useState(() => stored<string>("lapse.names"));
  const bump = useCallback(() => setRev((r) => r + 1), []);

  const refresh = useCallback(async () => {
    try {
      const [s, changed] = await Promise.all([readSnapshot(), syncHistory()]);
      setSnap(s);
      setError(null);
      if (changed) bump();
      const seen = new Map<string, [ChainKey, Address]>();
      for (const e of [...s.entries, ...history.events]) {
        if (!("token" in e)) continue;
        const key = keyOf(e.chainId);
        if (key) seen.set(`${key}:${e.token.toLowerCase()}`, [key, e.token]);
      }
      loadTokens([...seen.values()]).then((c) => c && bump());
      loadTxs(neededTxs(digest(history.events).closed)).then((c) => c && bump());
    } catch (e) {
      setError(`Can't reach Reactive Lasna: ${explain(e)}`);
    }
  }, [bump]);

  const refreshChains = useCallback(async () => {
    const results = await Promise.allSettled(CHAIN_KEYS.map(readChain));
    setChains((prev) => {
      const next = { ...prev };
      results.forEach((r, i) => {
        if (r.status === "fulfilled") next[CHAIN_KEYS[i]] = r.value;
      });
      return next;
    });
  }, []);

  useEffect(() => {
    let stop = false;
    let t1 = 0;
    let t2 = 0;
    const loop = async () => {
      await refresh();
      if (!stop) t1 = window.setTimeout(loop, 4000);
    };
    const loopChains = async () => {
      await refreshChains();
      if (!stop) t2 = window.setTimeout(loopChains, 15000);
    };
    loop();
    loopChains();
    const iv = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      stop = true;
      clearTimeout(t1);
      clearTimeout(t2);
      clearInterval(iv);
    };
  }, [refresh, refreshChains]);

  const actions = useMemo<Actions>(() => {
    const owner = () => ({ address: snap?.owner ?? WALLET, role: "owner of this LapseReactive" });
    const onLasna = (functionName: string, args: readonly unknown[], label: string): Write => ({
      chain: lasna,
      address: REACTIVE,
      abi: reactiveAbi,
      functionName,
      args,
      from: owner(),
      label,
    });
    async function run(writes: Write[], done: string, after: () => Promise<void> = refresh) {
      try {
        for (const w of writes) await send(w, flash);
        flash(done);
        await after();
      } catch (e) {
        flash(explain(e));
        throw e;
      }
    }
    const asWallet = (key: ChainKey, cap: bigint): Write => ({
      chain: DEST[key].chain,
      address: WALLET,
      abi: accountAbi,
      functionName: "configure",
      args: [REACTIVE, cap],
      from: { address: WALLET, role: "wallet itself" },
      label: `fee settings on ${DEST[key].name}`,
    });
    return {
      revoke: (a) => run([onLasna("lapseNow", [BigInt(CHAIN_ID[a.chain]), a.token, a.spender], "lapseNow")], "Revoke requested via lapseNow"),
      revokeAddress: async (chain, token, spender) => {
        if (!isAddress(token.trim()) || !isAddress(spender.trim())) {
          flash("Enter the token and spender addresses.");
          throw new Error("bad address");
        }
        await run([onLasna("lapseNow", [BigInt(CHAIN_ID[chain]), token.trim(), spender.trim()], "lapseNow")], "Revoke requested via lapseNow");
      },
      extend: (a) => run([onLasna("extend", [BigInt(CHAIN_ID[a.chain]), a.token, a.spender, 86400n], "extend by 24h")], "Deadline extended by 24 hours"),
      lapseAll: () => run([onLasna("lapseAll", [0n], "lapseAll on every chain")], "lapseAll sent · revokes are on their way"),
      setTtl: (sec) => run([onLasna("setDefaultTtl", [BigInt(sec)], `default deadline ${ttlLabel(sec)}`)], `New approvals now lapse after ${ttlLabel(sec)}`),
      toggleUnlimited: () => {
        const on = (snap?.instantThreshold ?? UNLIMITED) !== 0n;
        return run(
          [onLasna("setInstantThreshold", [on ? 0n : UNLIMITED], on ? "turn instant revokes off" : "turn instant revokes on")],
          on ? "Unlimited approvals now wait for their deadline" : "Unlimited approvals to strangers are revoked at once",
        );
      },
      addTrusted: async (t) => {
        const address = t.address.trim();
        if (!isAddress(address)) {
          flash("That isn't a valid address.");
          throw new Error("bad address");
        }
        const chainId = CHAIN_ID[t.chain];
        await run(
          [onLasna("setSpender", [BigInt(chainId), address, t.ttlSeconds ? BigInt(t.ttlSeconds) : NEVER], "trust spender")],
          `${t.name.trim() || short(address)} trusted on ${DEST[t.chain].name}`,
        );
        if (t.name.trim()) {
          const next = { ...names, [k2(chainId, address)]: t.name.trim() };
          store("lapse.names", next);
          setNames(next);
        }
      },
      removeTrusted: (t) =>
        run([onLasna("setSpender", [BigInt(CHAIN_ID[t.chain]), t.address, 0n], "remove trust")], `${t.name} is no longer trusted`),
      setFeeMode: (mode) => {
        const cap = mode === "prepay" ? 0n : DEFAULT_FEE_CAP;
        return run(CHAIN_KEYS.map((key) => asWallet(key, cap)), mode === "prepay" ? "feeCap set to 0 on both chains" : "Fees now come from the wallet, capped", refreshChains);
      },
      topUp: () =>
        run(
          [{ chain: DEST.base.chain, address: DEST.base.callbackProxy, abi: proxyAbi, functionName: "depositTo", args: [WALLET], value: 2_000_000_000_000_000n, label: "reserve top-up" }],
          "Added 0.002 ETH to the reserve on Base Sepolia",
          refreshChains,
        ),
      install: async (ttl) => {
        const states = CHAIN_KEYS.map((key) => chains[key]);
        const ok = states.every((s, i) => s && s.delegate?.toLowerCase() === ACCOUNT[CHAIN_KEYS[i]].toLowerCase() && s.configured);
        if (!ok) return "manual";
        if (snap && BigInt(ttl) !== snap.defaultTtl) {
          await run([onLasna("setDefaultTtl", [BigInt(ttl)], `default deadline ${ttlLabel(ttl)}`)], `New approvals lapse after ${ttlLabel(ttl)}`);
        }
        return "done";
      },
    };
  }, [snap, chains, names, flash, refresh, refreshChains]);

  // `rev` changes when caches outside React state (events, tokens, transactions) were updated.
  const view = useMemo(() => buildView({ now, snap, chains, names, error }), [now, snap, chains, names, error, rev]);
  return { view, actions };
}
