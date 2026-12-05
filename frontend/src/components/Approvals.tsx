"use client";

import Link from "next/link";
import { useState } from "react";
import { useAppFrame } from "./AppFrame";
import { useLapseContext } from "./Providers";
import { TryIt } from "./TryIt";
import { Dot, TokenBadge } from "./ui";
import type { ChainKey } from "../lib/chains";
import { rowView } from "../lib/model";

type Filter = "all" | ChainKey;

export function Approvals() {
  const { view } = useLapseContext();
  const { open } = useAppFrame();
  const [filter, setFilter] = useState<Filter>("all");
  const live = view.approvals.filter((a) => a.status !== "revoked");
  const rows = view.approvals.filter((a) => filter === "all" || a.chain === filter);
  const unlimited = live.filter((a) => a.unlimited && a.status === "revoking").length;

  const summary = !view.ready
    ? "Reading LapseReactive on Reactive Lasna…"
    : `${live.length} ${live.length === 1 ? "approval" : "approvals"} live across 2 chains. ` +
      (unlimited === 0
        ? "Nothing unlimited is left standing."
        : unlimited === 1
          ? "One unlimited approval to a stranger is being revoked."
          : `${unlimited} unlimited approvals to strangers are being revoked.`);

  return (
    <div className="up">
      <h1 className="display">Approvals</h1>
      <p style={{ margin: "0 0 28px", color: "var(--muted)", textWrap: "pretty" }}>{summary}</p>
      <TryIt />
      <div className="filters">
        {(
          [
            ["all", "All chains"],
            ["base", "Base Sepolia"],
            ["uni", "Unichain Sepolia"],
          ] as [Filter, string][]
        ).map(([key, label]) => (
          <button key={key} className={`seg${filter === key ? " on" : ""}`} onClick={() => setFilter(key)}>
            {label}
          </button>
        ))}
      </div>
      <div className="list">
        {rows.map((a) => {
          const r = rowView(a, view.now);
          return (
            <button key={a.id} className="arow" style={{ opacity: r.opacity }} onClick={() => open(a)}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                <TokenBadge sym={a.sym} hue={a.hue} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 500, whiteSpace: "nowrap" }} className="ellipsis">{a.amount} {a.sym}</div>
                  <div style={{ fontSize: 12, color: "var(--faint)", whiteSpace: "nowrap" }}>{r.chainLabel}</div>
                </div>
              </div>
              <div className="col-spender" style={{ minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
                  <span className="ellipsis">{a.spenderName}</span>
                  {a.trusted && <span className="chip">Trusted</span>}
                </div>
                <div className="mono faint" style={{ fontSize: 12 }}>{a.addr}</div>
              </div>
              <div className="col-status">
                <span className="status" style={{ background: r.toneSoft, color: r.tone }}>
                  <Dot color={r.tone} anim={r.dotAnim} />
                  {r.statusLabel}
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12, justifyContent: "flex-end" }}>
                <div style={{ textAlign: "right" }}>
                  <div className="mono" style={{ fontSize: 14 }}>{r.remaining}</div>
                  <div className="bar">
                    <div style={{ background: r.tone, width: r.pct }} />
                  </div>
                </div>
                <span style={{ color: "var(--faint)" }}>›</span>
              </div>
            </button>
          );
        })}
        {view.ready && rows.length === 0 && (
          <div className="empty">
            {filter === "all"
              ? "No approvals yet. Approve any token from this wallet on Base Sepolia or Unichain Sepolia and it appears here within seconds."
              : "No approvals on this chain."}
          </div>
        )}
      </div>
      <p style={{ fontSize: 13, color: "var(--faint)", marginTop: 16 }}>
        Approvals made before you installed Lapse aren't listed. You can still revoke them by address in{" "}
        <Link href="/app/policy" style={{ color: "inherit" }}>Policy</Link>.
      </p>
    </div>
  );
}
