import Link from "next/link";
import { LandingFooter, LandingNav } from "./Landing";

export function NotFound() {
  return (
    <div className="wrap" style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <LandingNav />
      <section className="up" style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "72px 0 96px", maxWidth: 640 }}>
        <div className="badge-live" style={{ alignSelf: "flex-start" }}>
          <span className="dot" style={{ width: 6, height: 6, background: "var(--faint)" }} />
          404 · nothing at this address
        </div>
        <h1 className="display" style={{ fontSize: "clamp(48px,6.4vw,84px)", lineHeight: 0.98, margin: "24px 0 22px", textWrap: "balance" }}>
          This page <em style={{ color: "var(--accent)" }}>has lapsed.</em>
        </h1>
        <p style={{ fontSize: 18, color: "var(--muted)", maxWidth: "30em", margin: "0 0 34px" }}>
          Whatever lived here expired, or never existed. Your approvals are where you left them.
        </p>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <Link href="/" className="btn btn-ink btn-lg" style={{ textDecoration: "none" }}>Back home</Link>
          <Link href="/app" className="btn btn-ghost btn-lg" style={{ textDecoration: "none" }}>Open the dashboard →</Link>
        </div>
      </section>
      <LandingFooter />
    </div>
  );
}
