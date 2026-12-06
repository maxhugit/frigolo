import type { Metadata, Viewport } from "next";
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

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fr">
      <head><link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" /></head>
      <body>{children}</body>
    </html>
  );
}
