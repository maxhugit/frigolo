import type { Product } from "./domain";

export type ProductListing = Product & { image?: string; unitPrice?: string };
export type AuchanVerification = { status: "auchan_code_required"; id: string; expiresAt: number; error?: string };
export const productSorts = {
  relevance: "Pertinence",
  price_asc: "Prix croissant",
  price_desc: "Prix décroissant",
  unit_price: "Prix au kg ou au litre",
  delivery: "Délai de livraison",
} as const;
export type ProductSort = keyof typeof productSorts;
export type CatalogueResult =
  | { source: "demo"; products: ProductListing[] }
  | { source: "carrefour"; store: string; service: "LAD" | "DRIVE"; products: ProductListing[] }
  | { source: "auchan"; store: string; service: "LAD"; products: ProductListing[]; nextPage: number | null; sortScope?: "page" | "catalogue" };

function deliveryDelay(text: string | undefined) {
  const label = text?.toLocaleLowerCase("fr");
  if (!label) return null;
  if (/aujourd.hui/.test(label)) return 0;
  if (/après[- ]demain/.test(label)) return 2;
  if (/demain/.test(label)) return 1;
  const duration = label.match(/\b(\d+)(?:\s*[/–-]\s*\d+)?\s*(h(?:eures?)?|jours?|semaines?)\b/);
  if (!duration) return null;
  const unit = duration[2][0];
  return Number(duration[1]) * (unit === "s" ? 7 : unit === "h" ? 1 / 24 : 1);
}

export function productSortValue(product: ProductListing, sort: ProductSort): number | null {
  if (sort === "price_asc" || sort === "price_desc") return product.cents;
  if (sort === "delivery") return deliveryDelay(product.auchanShipping?.delivery);
  if (sort === "unit_price") {
    const amount = product.unitPrice?.match(/\d+[,.]\d{2}/)?.[0];
    return amount ? Number(amount.replace(",", ".")) : null;
  }
  return null;
}

export function compareProducts(a: ProductListing, b: ProductListing, sort: ProductSort) {
  const first = productSortValue(a, sort), second = productSortValue(b, sort);
  if (first === null) return second === null ? 0 : 1;
  if (second === null) return -1;
  return sort === "price_desc" ? second - first : first - second;
}

export const sampleProducts = [
  { id: "demo-1", name: "Lait demi-écrémé UHT", format: "Brique · 1 L", cents: 112, unitPrice: "1,12 €/L" },
  { id: "demo-2", name: "Lait demi-écrémé UHT", format: "Pack · 6 × 1 L", cents: 648, unitPrice: "1,08 €/L" },
  { id: "demo-3", name: "Lait demi-écrémé", format: "Bouteille · 50 cl", cents: 79, unitPrice: "1,58 €/L" },
  { id: "demo-4", name: "Pommes Gala", format: "Sachet · 1 kg", cents: 279, unitPrice: "2,79 €/kg" },
  { id: "demo-5", name: "Yaourts nature au lait entier", format: "Pack · 12 × 125 g", cents: 295, unitPrice: "1,97 €/kg" },
  { id: "demo-6", name: "Lessive liquide", format: "Bidon · 1,5 L", cents: 650, unitPrice: "4,33 €/L" },
].map((p, index) => ({ ...p, image: `/produits/${index + 1}.webp` }));
