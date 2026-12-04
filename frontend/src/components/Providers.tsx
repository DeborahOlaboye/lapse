"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useDemo } from "../lib/demo";
import { LIVE } from "../lib/deployment";
import { useLive } from "../lib/live";
import type { Actions, Flash, LapseView } from "../lib/model";
import { ThemePill, type Theme } from "./ui";

// Chosen once per page load: live when the build knew a deployment (and ?demo is not set).
const useLapse = LIVE ? useLive : useDemo;

interface LapseContextValue {
  view: LapseView;
  actions: Actions;
  flash: Flash;
  theme: Theme;
  toggleTheme: () => void;
  /** False during the server render and the first client render: clock- and storage-dependent UI waits for it. */
  mounted: boolean;
}

const LapseContext = createContext<LapseContextValue | null>(null);

export function useLapseContext(): LapseContextValue {
  const ctx = useContext(LapseContext);
  if (!ctx) throw new Error("useLapseContext outside <Providers>");
  return ctx;
}

function persistTheme(value: Theme) {
  document.documentElement.dataset.theme = value;
  try {
    localStorage.setItem("lapse.theme", value);
  } catch {
    // private mode: the choice lasts for this page only
  }
}

export function Providers({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const [theme, setTheme] = useState<Theme>("light");

  // The inline script in the root layout already applied the saved theme to <html>.
  useEffect(() => {
    const d = document.documentElement.dataset;
    setTheme(d.theme === "dark" ? "dark" : "light");
    setMounted(true);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: Theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    persistTheme(next);
    setTheme(next);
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
    <LapseContext.Provider value={{ view, actions, flash, theme, toggleTheme, mounted }}>
      {children}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {mounted && <ThemePill theme={theme} toggleTheme={toggleTheme} />}
    </LapseContext.Provider>
  );
}
