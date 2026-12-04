"use client";

import { ago } from "../lib/format";
import { useLapseContext } from "./Providers";

export function Activity() {
  const { view } = useLapseContext();
  return (
    <div className="up">
      <h1 className="display">Activity</h1>
      <p style={{ margin: "0 0 28px", color: "var(--muted)" }}>Every revoke, confirmed by the token's own event on chain.</p>
      {view.activity.length === 0 ? (
        <div className="card empty">{view.ready ? "Nothing yet. Revokes show up here as they land." : "Reading history from Reactive Lasna…"}</div>
      ) : (
        <div className="timeline">
          {view.activity.map((e) => (
            <div key={e.id} className="event">
              <div className="event-dot" style={{ border: `2px solid ${e.tone}` }} />
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div style={{ fontWeight: 500 }}>{e.title}</div>
                <div style={{ fontSize: 13, color: "var(--faint)" }}>{ago(view.now - e.t)}</div>
              </div>
              <div style={{ fontSize: 14, color: "var(--muted)", margin: "2px 0 10px" }}>{e.sub}</div>
              <div className="mono" style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
                <span className="tag">{e.chain}</span>
                {e.href ? (
                  <a className="tag" href={e.href} target="_blank" rel="noreferrer">
                    tx {e.hash} ↗
                  </a>
                ) : (
                  <span className="tag">tx {e.hash}</span>
                )}
                <span className="tag accent">{e.latency}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
