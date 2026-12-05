"use client";

import { useState } from "react";
import { useLapseContext } from "./Providers";
import { useBusy } from "./ui";
import { DEST, type ChainKey } from "../lib/chains";
import { ttlLabel } from "../lib/format";
import { TTL_OPTIONS } from "../lib/model";

export function TtlGrid({ value, onPick, compact = false, busy }: { value: number; onPick: (s: number) => void; compact?: boolean; busy?: boolean }) {
  const opts = [...TTL_OPTIONS];
  if (value && !opts.some(([s]) => s === value)) opts.push([value, ttlLabel(value), "current"]);
  return (
    <div className="ttl-grid" style={compact ? { gridTemplateColumns: `repeat(${opts.length},1fr)` } : undefined}>
      {opts.map(([sec, label, sub]) => (
        <button
          key={sec}
          className={`ttl${value === sec ? " on" : ""}`}
          style={compact ? { padding: "14px 8px" } : undefined}
          disabled={busy}
          onClick={() => value !== sec && onPick(sec)}
        >
          <div className="display" style={compact ? { fontSize: 24 } : undefined}>{label}</div>
          <div className="sub" style={compact ? { fontSize: 11, marginTop: 0 } : undefined}>{sub}</div>
        </button>
      ))}
    </div>
  );
}

const TRUST_TTLS: [number | null, string][] = [
  [60, "1m"],
  [86400, "24h"],
  [604800, "7d"],
  [2592000, "30d"],
  [null, "No deadline"],
];

export function Policy() {
  const { view, actions } = useLapseContext();
  const [busy, run] = useBusy();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", address: "", chain: "base" as ChainKey, ttl: "604800" });
  const [old, setOld] = useState({ token: "", spender: "", chain: "base" as ChainKey });

  const submit = () =>
    run("add", async () => {
      await actions.addTrusted({ name: form.name, address: form.address, chain: form.chain, ttlSeconds: form.ttl ? Number(form.ttl) : null });
      setForm({ name: "", address: "", chain: form.chain, ttl: form.ttl });
      setAdding(false);
    });

  return (
    <div className="up" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h1 className="display">Policy</h1>
        <p style={{ margin: 0, color: "var(--muted)" }}>Decide how long approvals live. Lapse handles the rest.</p>
      </div>

      <div className="card" style={{ padding: 24, display: "flex", justifyContent: "space-between", gap: 24, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ maxWidth: "32em" }}>
          <div style={{ fontWeight: 500, marginBottom: 4 }}>Revoke unlimited approvals to unknown spenders</div>
          <div style={{ fontSize: 14, color: "var(--muted)" }}>Within seconds. Catches Permit2-style maximums too.</div>
        </div>
        <button
          className="switch"
          role="switch"
          aria-checked={view.unlimitedOn}
          aria-label="Revoke unlimited approvals to unknown spenders"
          disabled={!!busy}
          onClick={() => run("unl", actions.toggleUnlimited)}
          style={{ background: view.unlimitedOn ? "var(--accent)" : "var(--line)", justifyContent: view.unlimitedOn ? "flex-end" : "flex-start", opacity: busy === "unl" ? 0.6 : 1 }}
        >
          <div />
        </button>
      </div>

      <div className="card" style={{ padding: 24 }}>
        <div style={{ fontWeight: 500, marginBottom: 4 }}>Every other approval expires after</div>
        <div style={{ fontSize: 14, color: "var(--muted)", marginBottom: 18 }}>Applies to new approvals. You can extend any single one.</div>
        <TtlGrid value={view.ttlSeconds} busy={!!busy} onPick={(s) => run("ttl", () => actions.setTtl(s))} />
      </div>

      <div className="card" style={{ overflow: "hidden" }}>
        <div style={{ padding: "22px 24px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, borderBottom: "1px solid var(--line)" }}>
          <div>
            <div style={{ fontWeight: 500 }}>Trusted spenders</div>
            <div style={{ fontSize: 14, color: "var(--muted)" }}>Trust is per chain — the same address elsewhere counts as unknown.</div>
          </div>
          <button className="btn btn-ink btn-sm" onClick={() => setAdding((x) => !x)}>
            {adding ? "Cancel" : "Add spender"}
          </button>
        </div>
        {adding && (
          <form
            className="add-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input className="field" placeholder="Name (e.g. CoW Settlement)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input className="field mono" placeholder="Spender address 0x…" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} required spellCheck={false} />
            <select className="field" value={form.chain} onChange={(e) => setForm({ ...form, chain: e.target.value as ChainKey })} aria-label="Chain">
              <option value="base">Base Sepolia</option>
              <option value="uni">Unichain Sepolia</option>
            </select>
            <select className="field" value={form.ttl} onChange={(e) => setForm({ ...form, ttl: e.target.value })} aria-label="Deadline">
              {TRUST_TTLS.map(([s, l]) => (
                <option key={l} value={s ?? ""}>{l}</option>
              ))}
            </select>
            <button className="btn btn-ink btn-sm" type="submit" disabled={!!busy}>
              {busy === "add" ? "Saving…" : "Trust"}
            </button>
          </form>
        )}
        {view.trusted.map((t) => (
          <div key={t.id} className="trow">
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 500 }} className="ellipsis">{t.name}</div>
              <div className="mono faint" style={{ fontSize: 12 }}>{t.addr}</div>
            </div>
            <div className="col-chain" style={{ fontSize: 14, color: "var(--muted)" }}>{DEST[t.chain].name}</div>
            <div className="col-ttl" style={{ fontSize: 14 }}>
              Deadline: <span className="mono">{t.ttl}</span>
            </div>
            <button className="btn-text" disabled={!!busy} onClick={() => run(`rm${t.id}`, () => actions.removeTrusted(t))}>
              {busy === `rm${t.id}` ? "Removing…" : "Remove"}
            </button>
          </div>
        ))}
        {view.trusted.length === 0 && !adding && <div className="empty">No trusted spenders. Every spender gets the default deadline.</div>}
      </div>

      <div className="card" style={{ padding: 24 }}>
        <div style={{ fontWeight: 500, marginBottom: 4 }}>Revoke an older approval</div>
        <div style={{ fontSize: 14, color: "var(--muted)", marginBottom: 16 }}>
          For approvals made before Lapse was installed. Reactive Network sends the same revoke, <span className="mono" style={{ color: "var(--ink)" }}>lapseNow</span>.
        </div>
        <form
          style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,200px),1fr))", gap: 10 }}
          onSubmit={(e) => {
            e.preventDefault();
            run("old", async () => {
              await actions.revokeAddress(old.chain, old.token, old.spender);
              setOld({ token: "", spender: "", chain: old.chain });
            });
          }}
        >
          <input className="field mono" placeholder="Token 0x…" value={old.token} onChange={(e) => setOld({ ...old, token: e.target.value })} spellCheck={false} />
          <input className="field mono" placeholder="Spender 0x…" value={old.spender} onChange={(e) => setOld({ ...old, spender: e.target.value })} spellCheck={false} />
          <select className="field" value={old.chain} onChange={(e) => setOld({ ...old, chain: e.target.value as ChainKey })} aria-label="Chain">
            <option value="base">Base Sepolia</option>
            <option value="uni">Unichain Sepolia</option>
          </select>
          <button className="btn btn-ghost btn-sm" type="submit" disabled={!!busy}>
            {busy === "old" ? "Sending…" : "Revoke"}
          </button>
        </form>
      </div>
    </div>
  );
}
