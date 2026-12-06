import type { Product } from "./domain";

export type ProductListing = Product & { image?: string; unitPrice?: string };
export type AuchanVerification = { status: "auchan_code_required"; id: string; expiresAt: number; error?: string };
export type CatalogueResult =
  | { source: "demo"; products: ProductListing[] }
  | { source: "carrefour"; store: string; service: "LAD" | "DRIVE"; products: ProductListing[] }
  | { source: "auchan"; store: string; service: "LAD"; products: ProductListing[]; nextPage: number | null };

export const sampleProducts = [
  { id: "demo-1", name: "Lait demi-écrémé UHT", format: "Brique · 1 L", cents: 112, unitPrice: "1,12 €/L" },
  { id: "demo-2", name: "Lait demi-écrémé UHT", format: "Pack · 6 × 1 L", cents: 648, unitPrice: "1,08 €/L" },
  { id: "demo-3", name: "Lait demi-écrémé", format: "Bouteille · 50 cl", cents: 79, unitPrice: "1,58 €/L" },
  { id: "demo-4", name: "Pommes Gala", format: "Sachet · 1 kg", cents: 279, unitPrice: "2,79 €/kg" },
  { id: "demo-5", name: "Yaourts nature au lait entier", format: "Pack · 12 × 125 g", cents: 295, unitPrice: "1,97 €/kg" },
  { id: "demo-6", name: "Lessive liquide", format: "Bidon · 1,5 L", cents: 650, unitPrice: "4,33 €/L" },
].map((p, index) => ({ ...p, image: `/produits/${index + 1}.webp` }));
