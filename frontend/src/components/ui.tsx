"use client";

import { useCallback, useState } from "react";
import { tokenColors } from "../lib/format";

export function Mark({ size = 26 }: { size?: number }) {
  const inner = Math.round(size * 0.38);
  return (
    <div className="mark" style={{ width: size, height: size, boxSizing: "border-box" }} aria-hidden>
      <div style={{ width: inner, height: inner }} />
    </div>
  );
}

export function Brand({ size = 26, font = 24 }: { size?: number; font?: number }) {
  return (
    <>
      <Mark size={size} />
      <span className="display" style={{ fontSize: font }}>
        Lapse
      </span>
    </>
  );
}

export function TokenBadge({ sym, hue, size = 38, font = 11 }: { sym: string; hue: number; size?: number; font?: number }) {
  return (
    <div className="token" style={{ width: size, height: size, fontSize: font, ...tokenColors(hue) }}>
      {sym.slice(0, 4)}
    </div>
  );
}

export function Dot({ color, size = 6, anim }: { color: string; size?: number; anim?: string }) {
  return <span className="dot" style={{ width: size, height: size, background: color, animation: anim }} />;
}

/** Runs one async action at a time; errors were already shown as a toast by the store. */
export function useBusy() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async (id: string, fn: () => Promise<unknown>) => {
      if (busy) return;
      setBusy(id);
      try {
        await fn();
      } catch {
        // surfaced by the store
      } finally {
        setBusy(null);
      }
    },
    [busy],
  );
  return [busy, run] as const;
}

export type Theme = "light" | "dark";

export function ThemePill({ theme, toggleTheme }: { theme: Theme; toggleTheme: () => void }) {
  return (
    <div className="theme-pill">
      <button onClick={toggleTheme}>{theme === "light" ? "Dark mode" : "Light mode"}</button>
    </div>
  );
}
