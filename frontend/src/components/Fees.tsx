"use client";

import { useLapseContext } from "./Providers";
import { useBusy } from "./ui";

export function Fees() {
  const { view, actions } = useLapseContext();
  const [busy, run] = useBusy();
  const pick = (mode: "cap" | "prepay") => view.feeMode !== mode && run(mode, () => actions.setFeeMode(mode));

  return (
    <div className="up" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h1 className="display">Fees</h1>
        <p style={{ margin: 0, color: "var(--muted)" }}>
          Each revoke costs about <span className="mono" style={{ color: "var(--ink)" }}>0.0000005 ETH</span> on Base Sepolia.
        </p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,300px),1fr))", gap: 14 }}>
        <button className={`fee${view.feeMode === "cap" ? " on" : ""}`} onClick={() => pick("cap")} disabled={!!busy}>
          <div style={{ fontWeight: 500, marginBottom: 6 }}>Pay from wallet, capped</div>
          <div style={{ fontSize: 14, color: "var(--muted)", marginBottom: 18 }}>Fees come out of your balance, never more than the cap per revoke.</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {view.feeCap.map((r) => (
              <div key={r.label} className="kv">
                <span style={{ fontSize: 13, color: "var(--muted)" }}>{r.label}</span>
                <span className="mono">{r.value}</span>
              </div>
            ))}
          </div>
        </button>
        <button className={`fee${view.feeMode === "prepay" ? " on" : ""}`} onClick={() => pick("prepay")} disabled={!!busy}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
            <span style={{ fontWeight: 500 }}>Prepay a reserve</span>
            <span className="chip">Safest</span>
          </div>
          <div style={{ fontSize: 14, color: "var(--muted)", marginBottom: 18 }}>feeCap is set to 0. Your wallet balance is never touched.</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {view.reserve.map((r) => (
              <div key={r.label} className="kv">
                <span style={{ fontSize: 13, color: "var(--muted)" }}>{r.label}</span>
                <span className="mono">{r.value}</span>
              </div>
            ))}
          </div>
          {view.reserveNote && <div style={{ fontSize: 12, color: "var(--faint)", marginTop: 10 }}>{view.reserveNote} in total</div>}
        </button>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
        <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run("top", actions.topUp)}>
          {busy === "top" ? "Sending…" : "Add 0.002 ETH to the reserve"}
        </button>
        <span style={{ fontSize: 13, color: "var(--faint)" }}>
          {busy === "cap" || busy === "prepay" ? "Waiting for the wallet to sign on both chains…" : "Anyone can top up a reserve with depositTo on the callback proxy."}
        </span>
      </div>
      <div style={{ fontSize: 13, color: "var(--faint)" }}>
        If the network's callback proxy were ever compromised, it could take at most feeCap per call. A low cap — or zero — keeps that risk small.
      </div>
    </div>
  );
}
