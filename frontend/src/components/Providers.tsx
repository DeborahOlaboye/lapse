"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useDemo } from "../lib/demo";
import { LIVE } from "../lib/deployment";
import { useLive } from "../lib/live";
import type { Actions, Flash, LapseView } from "../lib/model";
import { DirPill, type Dir, type Theme } from "./ui";

// Chosen once per page load: live when the build knew a deployment (and ?demo is not set).
const useLapse = LIVE ? useLive : useDemo;

interface LapseContextValue {
  view: LapseView;
  actions: Actions;
  flash: Flash;
  theme: Theme;
  toggleTheme: () => void;
  dir: Dir;
  setDir: (d: Dir) => void;
  /** False during the server render and the first client render: clock- and storage-dependent UI waits for it. */
  mounted: boolean;
}

const LapseContext = createContext<LapseContextValue | null>(null);

export function useLapseContext(): LapseContextValue {
  const ctx = useContext(LapseContext);
  if (!ctx) throw new Error("useLapseContext outside <Providers>");
  return ctx;
}

function persist(key: "theme" | "dir", value: string) {
  document.documentElement.dataset[key] = value;
  try {
    localStorage.setItem(`lapse.${key}`, value);
  } catch {
    // private mode: the choice lasts for this page only
  }
}

export function Providers({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const [theme, setTheme] = useState<Theme>("light");
  const [dir, setDirState] = useState<Dir>("Calm");

  // The inline script in the root layout already applied the saved choice to <html>.
  useEffect(() => {
    const d = document.documentElement.dataset;
    setTheme(d.theme === "dark" ? "dark" : "light");
    setDirState(d.dir === "Signal" ? "Signal" : "Calm");
    setMounted(true);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: Theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    persist("theme", next);
    setTheme(next);
  }, []);
  const setDir = useCallback((d: Dir) => {
    persist("dir", d);
    setDirState(d);
  }, []);

  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const flash = useCallback((message: string) => {
    window.clearTimeout(timer.current);
    setToast(message);
    timer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const { view, actions } = useLapse(flash);

  return (
    <LapseContext.Provider value={{ view, actions, flash, theme, toggleTheme, dir, setDir, mounted }}>
      {children}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {mounted && <DirPill dir={dir} setDir={setDir} theme={theme} toggleTheme={toggleTheme} />}
    </LapseContext.Provider>
  );
}
