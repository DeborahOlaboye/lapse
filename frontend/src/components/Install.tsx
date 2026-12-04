"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { short } from "../lib/format";
import { useLapseContext } from "./Providers";
import { TtlGrid } from "./Policy";

const STEPS = ["Connect", "Policy", "Sign", "Done"];

export function Install() {
  const { view, actions, flash } = useLapseContext();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [picked, setTtl] = useState<number | null>(null);
  const ttl = picked ?? (view.ttlSeconds || 86400);
  const [signing, setSigning] = useState(false);
  const installed = view.install.every((c) => c.installed);
  const manual = view.live && !installed;

  const next = async () => {
    if (signing) return;
    if (step === 3) return router.push("/app");
    if (step < 2) return setStep(step + 1);
    setSigning(true);
    try {
      const result = await actions.install(ttl);
      if (result === "done") setStep(3);
      else if (view.installCommand) {
        await navigator.clipboard.writeText(view.installCommand).catch(() => undefined);
        flash("Install command copied. Run it from contracts/, then press again.");
      }
    } catch {
      // the store showed why
    } finally {
      setSigning(false);
    }
  };

  const cta = ["Continue", "Continue", signing ? "Waiting for signature…" : manual ? "Copy install command" : "Sign & install", "Go to dashboard"][step];
  const wallet = view.live ? short(view.wallet) : view.wallet;
  const statusLabel = !view.live ? "Connected" : installed ? "Installed" : view.install.some((c) => c.installed === null) ? "Checking…" : "Not installed";

  return (
    <div className="up" style={{ maxWidth: 560, margin: "0 auto" }}>
      <div className="progress">
        {STEPS.map((label, i) => (
          <div key={label}>
            <div className="bar-step" style={{ background: i <= step ? "var(--accent)" : "var(--line)" }} />
            <div style={{ fontSize: 12, marginTop: 8, color: i <= step ? "var(--ink)" : "var(--faint)" }}>{label}</div>
          </div>
        ))}
      </div>
      <div className="card" style={{ padding: 36, boxShadow: "var(--shadow)" }}>
        {step === 0 && (
          <>
            <h2 className="display" style={{ fontSize: 36, lineHeight: 1.05, margin: "0 0 10px" }}>Keep your wallet. Add a safety net.</h2>
            <p style={{ color: "var(--muted)", margin: "0 0 26px" }}>Lapse works on the wallet you already have. Nothing is deposited, nothing is moved.</p>
            <div style={{ padding: 16, borderRadius: "var(--rs)", border: "1px solid var(--line)", background: "var(--raised)", marginBottom: 26 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <div className="avatar" style={{ width: 36, height: 36, boxSizing: "border-box" }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 500 }}>{wallet}</div>
                  <div style={{ fontSize: 13, color: "var(--muted)" }}>Base Sepolia · Unichain Sepolia</div>
                </div>
                <span style={{ fontSize: 13, color: installed || !view.live ? "var(--accent)" : "var(--warn)" }}>{statusLabel}</span>
              </div>
              {view.live && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 14, fontSize: 13 }}>
                  {view.install.map((c) => (
                    <div key={c.key} style={{ display: "flex", gap: 10 }}>
                      <span style={{ color: c.installed ? "var(--accent)" : "var(--faint)" }}>{c.installed ? "✓" : "·"}</span>
                      <span style={{ color: "var(--ink)" }}>{c.name}</span>
                      <span className="muted">{c.detail}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
        {step === 1 && (
          <>
            <h2 className="display" style={{ fontSize: 36, lineHeight: 1.05, margin: "0 0 10px" }}>How long should approvals last?</h2>
            <p style={{ color: "var(--muted)", margin: "0 0 22px" }}>Unlimited approvals to strangers are always revoked right away.</p>
            <div style={{ marginBottom: 26 }}>
              <TtlGrid value={ttl} onPick={setTtl} compact />
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <h2 className="display" style={{ fontSize: 36, lineHeight: 1.05, margin: "0 0 10px" }}>One signature, per chain.</h2>
            <p style={{ color: "var(--muted)", margin: "0 0 22px" }}>
              This lets your wallet run LapseAccount — a contract whose only token call is <span className="mono" style={{ color: "var(--ink)" }}>approve(spender, 0)</span>.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 26, fontSize: 14 }}>
              {["Can't move your tokens or ETH", "Only your wallet can change its settings", "Remove it any time by undelegating"].map((t) => (
                <div key={t} style={{ display: "flex", gap: 10 }}>
                  <span style={{ color: "var(--accent)" }}>✓</span>
                  {t}
                </div>
              ))}
            </div>
            {manual && view.installCommand && (
              <>
                <p style={{ fontSize: 13, color: "var(--muted)", margin: "0 0 10px" }}>
                  Browser wallets don't sign EIP-7702 delegations to third-party contracts yet, so the signature is one command per chain. It delegates and configures in the same transaction.
                </p>
                <pre className="code">{view.installCommand}</pre>
              </>
            )}
          </>
        )}
        {step === 3 && (
          <>
            <div style={{ width: 56, height: 56, borderRadius: "50%", background: "var(--accentSoft)", display: "grid", placeItems: "center", marginBottom: 20 }}>
              <div style={{ width: 18, height: 18, borderRadius: "50%", background: "var(--accent)" }} />
            </div>
            <h2 className="display" style={{ fontSize: 36, lineHeight: 1.05, margin: "0 0 10px" }}>You're protected.</h2>
            <p style={{ color: "var(--muted)", margin: "0 0 26px" }}>From now on, approvals clean up after themselves. You don't need to do anything else.</p>
          </>
        )}
        <button className="btn btn-ink" onClick={next} style={{ width: "100%", padding: 15, display: "flex", alignItems: "center", justifyContent: "center", gap: 10 }}>
          {signing && <span className="spinner" />}
          {cta}
        </button>
      </div>
    </div>
  );
}
