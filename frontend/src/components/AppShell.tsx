"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Brand, Dot, type Theme } from "./ui";
import { addressUrl } from "../lib/chains";
import { short } from "../lib/format";
import type { LapseView } from "../lib/model";

export type Screen = "approvals" | "policy" | "activity" | "fees" | "install";

export const SCREEN_PATH: Record<Screen, string> = {
  approvals: "/app",
  policy: "/app/policy",
  activity: "/app/activity",
  fees: "/app/fees",
  install: "/app/install",
};

export function AppShell({
  view,
  screen,
  theme,
  toggleTheme,
  openPanic,
  children,
}: {
  view: LapseView;
  screen: Screen;
  theme: Theme;
  toggleTheme: () => void;
  openPanic: () => void;
  children: ReactNode;
}) {
  const live = view.approvals.filter((a) => a.status !== "revoked").length;
  const nav: [Screen, string, number | ""][] = [
    ["approvals", "Approvals", live],
    ["policy", "Policy", ""],
    ["activity", "Activity", view.activity.length],
    ["fees", "Fees", ""],
    ["install", "Install", ""],
  ];
  const walletShort = view.live ? short(view.wallet) : view.wallet;

  let status: { dot: string; pulse: boolean; title: string; sub: string };
  if (!view.live) status = { dot: "var(--faint)", pulse: false, title: "Demo wallet", sub: "Sample data, simulated in your browser." };
  else if (view.error) status = { dot: "var(--danger)", pulse: false, title: "Offline", sub: view.error };
  else if (!view.ready) status = { dot: "var(--faint)", pulse: true, title: "Connecting", sub: "Reading LapseReactive on Lasna…" };
  else if (!view.watching) status = { dot: "var(--warn)", pulse: false, title: "Paused", sub: "The owner paused watching. Approvals are kept." };
  else status = { dot: "var(--accent)", pulse: true, title: "Protected", sub: "Watching Base Sepolia and Unichain Sepolia from Lasna." };

  return (
    <div className="shell">
      <aside className="side">
        <Link href="/" className="side-brand">
          <Brand size={24} font={22} />
        </Link>
        {nav.map(([key, label, count]) => (
          <Link key={key} href={SCREEN_PATH[key]} className={`side-item${screen === key ? " on" : ""}`}>
            <span>{label}</span>
            <span className="mono faint" style={{ fontSize: 12, marginLeft: 10 }}>{count}</span>
          </Link>
        ))}
        <div className="grow" style={{ flex: 1 }} />
        <div className="side-status">
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 500 }}>
            <Dot color={status.dot} size={7} anim={status.pulse ? "lpPulse 2s infinite" : undefined} />
            {status.title}
          </div>
          <div style={{ color: "var(--muted)", marginTop: 4, overflowWrap: "anywhere" }}>{status.sub}</div>
        </div>
      </aside>

      <main style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <header className="topbar">
          {view.live ? (
            <a className="addr-chip" href={addressUrl("base", view.wallet)} target="_blank" rel="noreferrer" title={view.wallet}>
              <div className="avatar" style={{ width: 22, height: 22, boxSizing: "border-box" }} />
              <span className="mono" style={{ fontSize: 13 }}>{walletShort}</span>
            </a>
          ) : (
            <div className="addr-chip">
              <div className="avatar" style={{ width: 22, height: 22, boxSizing: "border-box" }} />
              <span className="mono" style={{ fontSize: 13 }}>{walletShort}</span>
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button className="btn-quiet" onClick={toggleTheme}>
              {theme === "light" ? "Dark mode" : "Light mode"}
            </button>
            <button className="btn-panic" onClick={openPanic}>
              Revoke everything
            </button>
          </div>
        </header>
        <div className="page">{children}</div>
      </main>
    </div>
  );
}
