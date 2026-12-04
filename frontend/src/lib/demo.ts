import { useEffect, useMemo, useState } from "react";
import { DEST, type ChainKey } from "./chains";
import { D, ethLabel, H, M, S, short, ttlLabel } from "./format";
import type { Actions, ActivityItem, Approval, Flash, LapseView, Trusted } from "./model";

// The design's sample wallet, simulated in the browser. Shown when nothing is deployed, or
// with ?demo in the URL.

type DemoApproval = Approval & { revokeAt?: number };

function seed(n: number): DemoApproval[] {
  const a = (x: Omit<DemoApproval, "spenderName"> & { who: string }): DemoApproval => {
    const { who, ...rest } = x;
    return { ...rest, spenderName: who };
  };
  return [
    a({ id: "a2", sym: "WETH", hue: 300, amount: "Unlimited", who: "Unknown contract", addr: "0x7a3E…0f19", chain: "uni", trusted: false, unlimited: true, total: 4000, ends: null, revokeAt: n + 4000, status: "revoking", seen: n - 800, reason: "Unlimited" }),
    a({ id: "a4", sym: "LINK", hue: 230, amount: "80.00", who: "1inch Router", addr: "0x1111…0582", chain: "uni", trusted: false, unlimited: false, total: H, ends: n + 42 * S, status: "active", seen: n - H + 42 * S }),
    a({ id: "a3", sym: "DAI", hue: 85, amount: "1,000.00", who: "Aave Pool", addr: "0x6Ae4…2b1C", chain: "base", trusted: false, unlimited: false, total: D, ends: n + 47 * M + 12 * S, status: "active", seen: n - D + 47 * M }),
    a({ id: "a1", sym: "USDC", hue: 250, amount: "250.00", who: "Uniswap Router", addr: "0x3fC9…7FAD", chain: "base", trusted: true, unlimited: false, total: D, ends: n + 2 * H + 14 * M, status: "active", seen: n - 21 * H - 46 * M }),
    a({ id: "a6", sym: "OP", hue: 25, amount: "12.50", who: "Velodrome Router", addr: "0xa062…4858", chain: "uni", trusted: true, unlimited: false, total: 7 * D, ends: n + 5 * D + 3 * H, status: "active", seen: n - 2 * D }),
    a({ id: "a5", sym: "USDT", hue: 160, amount: "500.00", who: "Permit2", addr: "0x0000…8BA3", chain: "base", trusted: true, unlimited: false, total: 0, ends: null, status: "active", seen: n - 3 * D }),
  ];
}

export const DEMO_HERO = seed(Date.now()).slice(1, 4);
export const DEMO_WALLET = "0xD3b9…41aE";

const hx = () => `0x${Math.random().toString(16).slice(2, 6)}…${Math.random().toString(16).slice(2, 6)}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface State {
  now: number;
  approvals: DemoApproval[];
  trusted: Trusted[];
  activity: ActivityItem[];
  ttl: number;
  unlimited: boolean;
  fee: "cap" | "prepay";
  reserveWei: bigint;
}

function initial(): State {
  const n = Date.now();
  return {
    now: n,
    approvals: seed(n),
    trusted: [
      { id: "t1", name: "Uniswap Router", addr: "0x3fC9…7FAD", chain: "base", ttl: "24h" },
      { id: "t2", name: "Velodrome Router", addr: "0xa062…4858", chain: "uni", ttl: "7d" },
      { id: "t3", name: "Permit2", addr: "0x0000…8BA3", chain: "base", ttl: "None" },
    ],
    activity: [
      { id: "e1", t: n - 3 * H, title: "COMP approval lapsed", sub: "Deadline reached · Compound Comet", chain: "Base Sepolia", hash: "0x9e1a…c04d", latency: "2.1s", tone: "var(--accent)" },
      { id: "e2", t: n - 9 * H, title: "Unlimited UNI approval revoked", sub: "Unknown spender 0x51f2…aa90", chain: "Unichain Sepolia", hash: "0x2b7c…e81f", latency: "1.7s", tone: "var(--danger)" },
      { id: "e3", t: n - 26 * H, title: "Lapse installed", sub: "EIP-7702 delegation to LapseAccount on both chains", chain: "Lasna", hash: "0x44d0…19ab", latency: "1 tx", tone: "var(--ink)" },
    ],
    ttl: 86400,
    unlimited: true,
    fee: "prepay",
    reserveWei: 2_000_000_000_000_000n,
  };
}

function step(s: State): State {
  const now = Date.now();
  const added: ActivityItem[] = [];
  const approvals = s.approvals.map((a): DemoApproval => {
    if (a.status === "active" && a.ends && now >= a.ends) return { ...a, status: "revoking", reason: "Expired", revokeAt: now + 2200 };
    if (a.status === "revoking" && a.revokeAt && now >= a.revokeAt) {
      added.push({
        id: `${a.id}-${now}`,
        t: now,
        title: `${a.unlimited ? "Unlimited " : ""}${a.sym} approval ${a.unlimited ? "revoked" : "lapsed"}`,
        sub: `${a.spenderName} · ${a.addr}`,
        chain: DEST[a.chain].name,
        hash: hx(),
        latency: `${(1.4 + Math.random()).toFixed(1)}s`,
        tone: a.unlimited ? "var(--danger)" : "var(--accent)",
      });
      return { ...a, status: "revoked", doneAt: now };
    }
    return a;
  });
  return { ...s, now, approvals, activity: added.length ? [...added, ...s.activity] : s.activity };
}

export function useDemo(flash: Flash): { view: LapseView; actions: Actions } {
  const [s, setS] = useState<State>(initial);

  useEffect(() => {
    const iv = setInterval(() => setS(step), 1000);
    return () => clearInterval(iv);
  }, []);

  const actions = useMemo<Actions>(
    () => ({
      async revoke(a) {
        setS((x) => ({ ...x, approvals: x.approvals.map((y) => (y.id === a.id ? { ...y, status: "revoking", reason: "Manual", revokeAt: Date.now() + 2000 } : y)) }));
        flash("Revoke requested via lapseNow");
      },
      async revokeAddress(chain, token, spender) {
        flash(`Revoke requested via lapseNow · ${short(token)} → ${short(spender)} on ${DEST[chain].name}`);
      },
      async extend(a) {
        setS((x) => ({ ...x, approvals: x.approvals.map((y) => (y.id === a.id && y.ends ? { ...y, ends: y.ends + D, total: y.total + D } : y)) }));
        flash("Deadline extended by 24 hours");
      },
      async lapseAll() {
        const n = Date.now();
        setS((x) => ({
          ...x,
          approvals: x.approvals.map((a) => (a.status === "revoked" ? a : { ...a, status: "revoking", reason: "Manual", revokeAt: n + (a.chain === "base" ? 1800 : 2600) })),
        }));
      },
      async setTtl(sec) {
        setS((x) => ({ ...x, ttl: sec }));
      },
      async toggleUnlimited() {
        setS((x) => ({ ...x, unlimited: !x.unlimited }));
      },
      async addTrusted(t) {
        const name = t.name.trim() || "Spender";
        const addr = t.address.trim() ? short(t.address.trim()) : "0x9008…ab41";
        setS((x) => ({ ...x, trusted: [...x.trusted, { id: `t${Date.now()}`, name, addr, chain: t.chain, ttl: t.ttlSeconds ? ttlLabel(t.ttlSeconds) : "None" }] }));
        flash(`${name} trusted on ${DEST[t.chain].name}`);
      },
      async removeTrusted(t) {
        setS((x) => ({ ...x, trusted: x.trusted.filter((y) => y.id !== t.id) }));
        flash(`${t.name} is no longer trusted`);
      },
      async setFeeMode(mode) {
        setS((x) => ({ ...x, fee: mode }));
      },
      async topUp() {
        setS((x) => ({ ...x, reserveWei: x.reserveWei + 2_000_000_000_000_000n }));
        flash("Added 0.002 ETH to the reserve");
      },
      async install(ttl) {
        await wait(1600);
        setS((x) => ({ ...x, ttl }));
        return "done";
      },
    }),
    [flash],
  );

  const view = useMemo<LapseView>(() => {
    const revokes = Number(s.reserveWei / 500_000_000_000n);
    return {
      live: false,
      ready: true,
      error: null,
      now: s.now,
      wallet: DEMO_WALLET,
      approvals: s.approvals,
      trusted: s.trusted,
      activity: s.activity,
      ttlSeconds: s.ttl,
      unlimitedOn: s.unlimited,
      feeMode: s.fee,
      feeCap: [{ label: "feeCap", value: "0.00001 ETH" }],
      reserve: [{ label: `Reserve · ≈ ${revokes.toLocaleString("en-US")} revokes`, value: ethLabel(s.reserveWei) }],
      reserveNote: "",
      install: (["base", "uni"] as ChainKey[]).map((key) => ({ key, name: DEST[key].name, installed: null, detail: "" })),
      installCommand: null,
      watching: true,
    };
  }, [s]);

  return { view, actions };
}
