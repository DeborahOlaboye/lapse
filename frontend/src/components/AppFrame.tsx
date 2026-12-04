"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Approval } from "../lib/model";
import { AppShell, SCREEN_PATH, type Screen } from "./AppShell";
import { Drawer, Panic } from "./Overlays";
import { useLapseContext } from "./Providers";

const FrameContext = createContext<{ open: (a: Approval) => void }>({ open: () => undefined });
export const useAppFrame = () => useContext(FrameContext);

function screenOf(pathname: string): Screen {
  const p = pathname.replace(/\/+$/, "") || "/";
  const hit = (Object.entries(SCREEN_PATH) as [Screen, string][]).find(([, sp]) => sp === p);
  return hit ? hit[0] : "approvals";
}

/** The dashboard around every /app page: sidebar, header, approval drawer and the panic dialog. */
export function AppFrame({ children }: { children: ReactNode }) {
  const { view, actions, theme, toggleTheme, mounted } = useLapseContext();
  const pathname = usePathname();
  const [selId, setSelId] = useState<string | null>(null);
  const [panic, setPanic] = useState(false);
  const open = useCallback((a: Approval) => setSelId(a.id), []);
  const close = useCallback(() => setSelId(null), []);

  useEffect(() => setSelId(null), [pathname]);

  // Countdowns and wallet state depend on the visitor's clock and storage: draw after mount.
  if (!mounted) return <div className="shell" />;

  const sel = view.approvals.find((a) => a.id === selId) ?? null;
  return (
    <FrameContext.Provider value={{ open }}>
      <AppShell view={view} screen={screenOf(pathname)} theme={theme} toggleTheme={toggleTheme} openPanic={() => setPanic(true)}>
        {children}
      </AppShell>
      {sel && <Drawer a={sel} view={view} actions={actions} close={close} />}
      {panic && <Panic view={view} actions={actions} close={() => setPanic(false)} />}
    </FrameContext.Provider>
  );
}
