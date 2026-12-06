import type { Metadata, Viewport } from "next";
import { themeStorageKey } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "Frigolo — Menus et courses",
  description: "Compose tes menus et ton panier de la semaine.",
  applicationName: "Frigolo",
  icons: {
    icon: { url: "/icon-32.png", sizes: "32x32", type: "image/png" },
    apple: { url: "/apple-icon.png?v=2", sizes: "180x180", type: "image/png" },
  },
  appleWebApp: { capable: true, title: "Frigolo", statusBarStyle: "default" },
};
export const viewport: Viewport = { themeColor: "#244d92" };
const restoreTheme = `(() => {
  let saved;
  try { saved = localStorage.getItem(${JSON.stringify(themeStorageKey)}); } catch {}
  document.documentElement.dataset.theme = saved === "light" || saved === "dark"
    ? saved : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
})();`;

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fr" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: restoreTheme }} />
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
      </head>
      <body>{children}</body>
    </html>
  );
}
