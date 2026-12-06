import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/", start_url: "/", scope: "/",
    name: "Frigolo · Menus et courses", short_name: "Frigolo",
    description: "Les menus et les courses de la semaine.",
    lang: "fr", display: "standalone",
    background_color: "#f3f6fb", theme_color: "#244d92",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
