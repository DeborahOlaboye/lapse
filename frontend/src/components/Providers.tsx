"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Address } from "viem";
import { useLive } from "../lib/live";
import { explain } from "../lib/wallet";
import type { Actions, Flash, LapseView } from "../lib/model";
import { ThemePill, type Theme } from "./ui";

interface LapseContextValue {
  view: LapseView;
  actions: Actions;
  flash: Flash;
  theme: Theme;
  toggleTheme: () => void;
  /** False during the server render and the first client render: clock- and storage-dependent UI waits for it. */
  mounted: boolean;
  /** The browser wallet's connected account, if any. */
  account: Address | null;
  connect: () => Promise<void>;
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

  const { view, actions } = useLive(flash);

  // The browser wallet: read the account it already shares (no prompt), and follow changes.
  const [account, setAccount] = useState<Address | null>(null);
  useEffect(() => {
    const eth = window.ethereum;
    if (!eth) return;
    const onAccounts = (accounts: readonly string[]) => setAccount((accounts[0] as Address) ?? null);
    eth.request({ method: "eth_accounts" }).then(onAccounts).catch(() => undefined);
    eth.on("accountsChanged", onAccounts);
    return () => eth.removeListener("accountsChanged", onAccounts);
  }, []);
  const connect = useCallback(async () => {
    const eth = window.ethereum;
    if (!eth) {
      flash("No browser wallet found. Install one, such as MetaMask or Rabby.");
      return;
    }
    try {
      const accounts = await eth.request({ method: "eth_requestAccounts" });
      setAccount((accounts[0] as Address) ?? null);
    } catch (e) {
      flash(explain(e));
    }
  }, [flash]);

  return (
    <LapseContext.Provider value={{ view, actions, flash, theme, toggleTheme, mounted, account, connect }}>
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
