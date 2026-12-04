import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "../components/Providers";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Lapse · Approvals that expire by themselves", template: "%s · Lapse" },
  description:
    "Lapse watches every token approval your wallet signs and takes it back once it has done its job. EIP-7702 and Reactive Network, no vault, no deposit.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Applies the saved theme before first paint, so a dark-mode visitor never sees a light flash.
const themeScript = `try{var s=localStorage,h=document.documentElement;h.dataset.theme=s.getItem("lapse.theme")==="dark"?"dark":"light";h.dataset.dir=s.getItem("lapse.dir")==="Signal"?"Signal":"Calm"}catch(e){}`;

const FONTS =
  "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&family=Space+Grotesk:wght@500;600&family=JetBrains+Mono:wght@400;500&display=swap";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="light" data-dir="Calm" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href={FONTS} />
      </head>
      <body className="lp">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
