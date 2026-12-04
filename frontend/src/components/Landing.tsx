"use client";

import Link from "next/link";
import { evidence } from "../lib/deployment";
import { ago, seconds, short } from "../lib/format";
import { rowView, type LapseView } from "../lib/model";
import { useLapseContext } from "./Providers";
import { Brand, Dot, TokenBadge } from "./ui";

export const REPO = "https://github.com/DeborahOlaboye/lapse";

export function LandingNav() {
  return (
    <nav className="nav">
      <Link href="/" className="plain-link" style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <Brand />
      </Link>
      <div className="nav-links">
        <a href="/#how" className="hide-sm">How it works</a>
        <a href="/#security" className="hide-sm">Security</a>
        <a href="/#limits" className="hide-sm">Limits</a>
        <Link href="/app" className="btn btn-ghost btn-sm" style={{ color: "var(--ink)", textDecoration: "none" }}>
          Open app
        </Link>
      </div>
    </nav>
  );
}

export function LandingFooter() {
  return (
    <footer className="footer">
      <span>
        <a href={REPO} target="_blank" rel="noreferrer">Lapse</a> · MIT · Reactive Omni Buildathon
      </span>
      <span className="mono">Set it and forget it</span>
    </footer>
  );
}

/** The deployed wallet, read from the chain: its open approvals, or else its latest revokes. */
function HeroCard({ view }: { view: LapseView }) {
  if (!view.ready) return <HeroPlaceholder />;
  const open = view.approvals.filter((a) => a.status !== "revoked").slice(0, 3);
  const revokes = view.activity.filter((e) => e.href && e.chain !== "Lasna").slice(0, 3);
  return (
    <div className="card" style={{ boxShadow: "var(--shadow)", padding: 22 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <span style={{ fontSize: 13, color: "var(--muted)" }}>{open.length ? "Open approvals, right now" : "Latest revokes"}</span>
        <span className="mono faint" style={{ fontSize: 12 }} title={view.wallet}>{short(view.wallet, 5, 4)}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {open.map((a) => {
          const r = rowView(a, view.now);
          return (
            <div key={a.id} className="hero-row">
              <TokenBadge sym={a.sym} hue={a.hue} size={36} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 500 }} className="ellipsis">{a.amount} {a.sym}</div>
                <div style={{ fontSize: 13, color: "var(--muted)" }} className="ellipsis">to {a.spenderName}</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div className="mono" style={{ fontSize: 13, color: r.tone }}>{r.remaining}</div>
                <div style={{ fontSize: 12, color: "var(--faint)" }}>{r.statusLabel}</div>
              </div>
            </div>
          );
        })}
        {!open.length &&
          revokes.map((e) => (
            <a key={e.id} className="hero-row plain-link" href={e.href} target="_blank" rel="noreferrer">
              <Dot color={e.tone} size={9} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 500 }} className="ellipsis">{e.title}</div>
                <div style={{ fontSize: 13, color: "var(--muted)" }} className="ellipsis">{e.chain} · {ago(view.now - e.t)}</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div className="mono" style={{ fontSize: 13, color: "var(--accent)" }}>{e.latency}</div>
                <div className="mono" style={{ fontSize: 12, color: "var(--faint)" }}>tx {e.hash} ↗</div>
              </div>
            </a>
          ))}
        {!open.length && !revokes.length && (
          <div className="hero-row" style={{ color: "var(--muted)", fontSize: 14 }}>No approvals yet. They show up here as the wallet signs them.</div>
        )}
      </div>
    </div>
  );
}

/** Same footprint as HeroCard, while the chain is read (and during the server render). */
function HeroPlaceholder() {
  return (
    <div className="card" style={{ boxShadow: "var(--shadow)", padding: 22 }}>
      <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 16 }}>Reading the chain…</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {[0, 1, 2].map((i) => (
          <div key={i} className="hero-row" style={{ height: 66, boxSizing: "border-box" }} />
        ))}
      </div>
    </div>
  );
}

export function Landing() {
  const { view, mounted } = useLapseContext();
  // The median of the live loops the bench recorded on testnet.
  const toast = evidence ? `Unlimited USDC approval revoked in ${seconds(evidence.p50Ms)}` : null;

  return (
    <div className="wrap">
      <LandingNav />

      <section className="hero">
        <div style={{ animation: "lpUp .6s ease both" }}>
          <div className="badge-live">
            <Dot color="var(--accent)" anim="lpPulse 2s infinite" />
            Live on Reactive Lasna · Base &amp; Unichain Sepolia
          </div>
          <h1 className="display">
            Approvals that expire <em>by themselves.</em>
          </h1>
          <p style={{ fontSize: 18, color: "var(--muted)", maxWidth: "30em", margin: "0 0 34px", textWrap: "pretty" }}>
            Lapse watches every token approval your wallet signs and takes it back once it has done its job. No vault, no deposit — your funds never leave your wallet.
          </p>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <Link href="/app/install" className="btn btn-ink btn-lg" style={{ textDecoration: "none" }}>
              Protect my wallet
            </Link>
            <Link href="/app" className="btn btn-ghost btn-lg" style={{ textDecoration: "none" }}>
              See the dashboard →
            </Link>
          </div>
        </div>

        <div style={{ position: "relative", animation: "lpUp .8s .1s ease both" }}>
          {mounted ? <HeroCard view={view} /> : <HeroPlaceholder />}
          {toast && (
            <div className="hero-toast">
              <Dot color="var(--accent)" size={8} />
              {toast}
            </div>
          )}
        </div>
      </section>

      <section style={{ borderTop: "1px solid var(--line)", padding: "72px 0" }}>
        <div className="eyebrow">Why it matters</div>
        <h2 className="display" style={{ fontSize: "clamp(32px,4vw,48px)", lineHeight: 1.05, margin: "0 0 40px", maxWidth: "18em", textWrap: "balance" }}>
          An approval stays valid until you change it. Almost nobody does.
        </h2>
        <div className="stats">
          <div>
            <div className="display big">$11.6M</div>
            <p>LI.FI, July 2024 — drained through approvals users had already granted.</p>
          </div>
          <div>
            <div className="display big">$3.3M</div>
            <p>Socket / Bungee, January 2024 — taken from wallets with infinite approvals.</p>
          </div>
          <div>
            <div className="display big">$494M</div>
            <p>Wallet-drainer phishing in 2024, running on approvals and signatures.</p>
          </div>
        </div>
      </section>

      <section id="how" style={{ padding: "24px 0 72px", scrollMarginTop: 24 }}>
        <div className="eyebrow">How it works</div>
        <div className="steps3">
          <div>
            <div className="mono" style={{ fontSize: 13, color: "var(--accent)" }}>01</div>
            <h3 className="display">Install once</h3>
            <p>One transaction lets your wallet use a tiny helper contract. Same wallet, same key.</p>
          </div>
          <div>
            <div className="mono" style={{ fontSize: 13, color: "var(--accent)" }}>02</div>
            <h3 className="display">Approve as usual</h3>
            <p>Every approval on every token is noticed — even tokens Lapse has never seen.</p>
          </div>
          <div>
            <div className="mono" style={{ fontSize: 13, color: "var(--accent)" }}>03</div>
            <h3 className="display">It lapses</h3>
            <p>Unlimited approvals to strangers are revoked in seconds. Everything else expires on your deadline.</p>
          </div>
        </div>
      </section>

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,420px),1fr))", gap: 20, paddingBottom: 96 }}>
        <div id="security" style={{ padding: 36, borderRadius: "var(--r)", background: "var(--ink)", color: "var(--bg)", scrollMarginTop: 24 }}>
          <div className="eyebrow" style={{ color: "inherit", opacity: 0.6 }}>Security</div>
          <h3 className="display" style={{ fontSize: 34, lineHeight: 1.05, margin: "0 0 18px" }}>It can do exactly one thing.</h3>
          <div className="mono" style={{ fontSize: 15, padding: "14px 16px", borderRadius: "var(--rs)", background: "rgba(127,127,127,.16)", marginBottom: 18 }}>
            approve(spender, 0)
          </div>
          <p style={{ margin: 0, opacity: 0.75, fontSize: 14 }}>
            Lapse can't move tokens or ETH. The worst a bad request can do is revoke an approval you wanted. Undelegate any time and it's gone.
          </p>
        </div>
        <div id="limits" className="card" style={{ padding: 36, scrollMarginTop: 24 }}>
          <div className="eyebrow">Honest limits</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 14, fontSize: 14, color: "var(--muted)" }}>
            {[
              "Not a defence against drains that happen in the same transaction as a signature.",
              "ERC-20 approvals only for now; Permit2 internals and NFT approvals are next.",
              "Approvals made before installing can be revoked manually from the dashboard.",
              "Up to 64 tracked approvals per wallet.",
            ].map((t) => (
              <div key={t} style={{ display: "flex", gap: 12 }}>
                <span style={{ color: "var(--ink)" }}>—</span>
                {t}
              </div>
            ))}
          </div>
        </div>
      </section>
      <LandingFooter />
    </div>
  );
}
