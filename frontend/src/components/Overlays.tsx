"use client";

import { useEffect, useState } from "react";
import { TokenBadge, useBusy } from "./ui";
import { DEST, txUrl, type ChainKey } from "../lib/chains";
import { short } from "../lib/format";
import { rowView, timelineOf, type Actions, type Approval, type LapseView } from "../lib/model";

export function Drawer({ a, view, actions, close }: { a: Approval; view: LapseView; actions: Actions; close: () => void }) {
  const [busy, run] = useBusy();
  const r = rowView(a, view.now);
  const timeline = timelineOf(a, view.now);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  return (
    <>
      <div className="scrim" onClick={close} />
      <div className="drawer" role="dialog" aria-label={`${a.amount} ${a.sym} approval`}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 28 }}>
          <span style={{ fontSize: 13, color: "var(--muted)" }}>{r.chainLabel}</span>
          <button onClick={close} aria-label="Close" style={{ fontSize: 20, lineHeight: 1, color: "var(--muted)", background: "transparent", border: 0, cursor: "pointer" }}>
            ×
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 8 }}>
          <TokenBadge sym={a.sym} hue={a.hue} size={48} font={12} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="display" style={{ fontSize: 30, lineHeight: 1.1, marginBottom: 4, textWrap: "balance" }}>
              {a.amount} {a.sym}
            </div>
            <div style={{ fontSize: 14, color: "var(--muted)" }}>
              to {a.spenderName} · <span className="mono" style={{ whiteSpace: "nowrap" }}>{a.addr}</span>
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: 18, borderRadius: "var(--rs)", background: r.toneSoft, margin: "24px 0 30px" }}>
          <span style={{ fontWeight: 500, color: r.tone }}>{r.statusLabel}</span>
          <span className="mono" style={{ fontSize: 18 }}>{r.remaining}</span>
        </div>
        <div className="eyebrow" style={{ marginBottom: 16 }}>Timeline</div>
        <div style={{ display: "flex", flexDirection: "column", paddingBottom: 8 }}>
          {timeline.map((t) => (
            <div key={t.title} style={{ display: "flex", gap: 14 }}>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                <div style={{ width: 12, height: 12, borderRadius: "50%", flexShrink: 0, marginTop: 5, background: t.dot, border: `2px solid ${t.ring}`, boxSizing: "border-box" }} />
                <div style={{ width: 1, flex: 1, background: "var(--line)", margin: "4px 0" }} />
              </div>
              <div style={{ paddingBottom: 20 }}>
                <div style={{ fontWeight: 500, color: t.fg }}>{t.title}</div>
                <div style={{ fontSize: 13, color: "var(--muted)" }}>{t.sub}</div>
              </div>
            </div>
          ))}
        </div>
        {(a.originTx || a.clearTx) && (
          <div className="mono" style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12, marginBottom: 8 }}>
            {a.originTx && (
              <a className="tag" href={txUrl(a.chain, a.originTx)} target="_blank" rel="noreferrer">approve {short(a.originTx)} ↗</a>
            )}
            {a.clearTx && (
              <a className="tag" href={txUrl(a.chain, a.clearTx)} target="_blank" rel="noreferrer">revoke {short(a.clearTx)} ↗</a>
            )}
          </div>
        )}
        {a.status === "active" && (
          <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
            <button className="btn btn-ink" style={{ flex: 1, padding: 13 }} disabled={!!busy} onClick={() => run("revoke", () => actions.revoke(a))}>
              {busy === "revoke" ? "Sending…" : "Revoke now"}
            </button>
            {a.ends && (
              <button className="btn btn-ghost" style={{ flex: 1, padding: 13 }} disabled={!!busy} onClick={() => run("extend", () => actions.extend(a))}>
                {busy === "extend" ? "Sending…" : "Extend 24h"}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export function Panic({ view, actions, close }: { view: LapseView; actions: Actions; close: () => void }) {
  const [stage, setStage] = useState<1 | 2 | 3>(1);
  const [sending, setSending] = useState(false);
  const counts = (["base", "uni"] as ChainKey[]).map((key) => ({
    key,
    n: view.approvals.filter((a) => a.chain === key && a.status !== "revoked").length,
  }));
  const remaining = counts.reduce((s, c) => s + c.n, 0);

  useEffect(() => {
    if (stage === 2 && remaining === 0) {
      const t = setTimeout(() => setStage(3), 600);
      return () => clearTimeout(t);
    }
  }, [stage, remaining]);

  const go = async () => {
    setSending(true);
    try {
      await actions.lapseAll();
      setStage(2);
    } catch {
      // the store showed why
    } finally {
      setSending(false);
    }
  };

  const title = ["", "Revoke everything?", "Revoking on every chain…", "Everything is revoked."][stage];
  const sub = [
    "",
    "One call on Reactive Network (lapseAll) revokes every approval Lapse tracks, on both chains at once.",
    "Callbacks are on their way. Each one is confirmed by the token itself.",
    "Your wallet has no live approvals left.",
  ][stage];

  return (
    <div className="modal-scrim" onClick={(e) => e.target === e.currentTarget && stage !== 2 && close()}>
      <div className="modal" role="dialog" aria-label={title}>
        <h2 className="display" style={{ fontSize: 34, lineHeight: 1.05, margin: "0 0 10px" }}>{title}</h2>
        <p style={{ color: "var(--muted)", margin: "0 0 24px" }}>{sub}</p>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 26 }}>
          {counts.map(({ key, n }) => {
            const label = stage === 1 ? `${n} active` : n ? "revoking…" : "all clear";
            const tone = stage === 1 ? "var(--muted)" : n ? "var(--danger)" : "var(--accent)";
            return (
              <div key={key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 16px", borderRadius: "var(--rs)", border: "1px solid var(--line)", background: "var(--raised)" }}>
                <span style={{ fontWeight: 500 }}>{DEST[key].name}</span>
                <span className="mono" style={{ fontSize: 13, color: tone }}>{label}</span>
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          {stage === 1 && (
            <>
              <button className="btn btn-ghost" style={{ flex: 1, padding: 13 }} onClick={close}>Cancel</button>
              <button className="btn" style={{ flex: 1, padding: 13, fontWeight: 600, background: "var(--danger)", color: "#fff", border: 0 }} disabled={sending} onClick={go}>
                {sending ? "Confirm in wallet…" : "Revoke all"}
              </button>
            </>
          )}
          {stage === 2 && view.live && (
            <button className="btn btn-ghost" style={{ flex: 1, padding: 13 }} onClick={close}>Hide</button>
          )}
          {stage === 3 && (
            <button className="btn btn-ink" style={{ flex: 1, padding: 13 }} onClick={close}>Done</button>
          )}
        </div>
      </div>
    </div>
  );
}
