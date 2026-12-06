import { productSearchText, type Product } from "./domain";

type Contents = NonNullable<Product["packContents"]>;
const labels = {
  tranche: "tranches", filet: "filets", pièce: "pièces", unité: "unités", sachet: "sachets",
  bouteille: "bouteilles", dosette: "dosettes", capsule: "capsules", rouleau: "rouleaux", œuf: "œufs",
} satisfies Record<Contents["unit"], string>;
const units = new Map(Object.entries(labels).flatMap(([unit, plural]) => [unit, plural]
  .map(label => [productSearchText(label).replace(/œ/g, "oe"), unit as Contents["unit"]] as const)));

export function readPackContents(...attributes: (string | undefined)[]): Contents | undefined {
  for (const attribute of attributes) {
    if (!attribute) continue;
    const value = productSearchText(attribute).replace(/œ/g, "oe");
    const match = value.match(/(?<![\d.,])\b(?:(\d{1,3})\s*[x×]\s*)?(\d{1,4})\s*(tranches?|filets?|pieces?|unites?|sachets?|bouteilles?|dosettes?|capsules?|rouleaux?|oeufs?)\b/);
    if (!match) continue;
    const count = Number(match[1] ?? 1) * Number(match[2]);
    const unit = units.get(match[3]);
    if (unit && count >= 1 && count <= 9999) return { count, unit };
  }
  return undefined;
}

export function packContentsLabel(contents?: Contents, packs = 1) {
  if (!contents) return "";
  const count = contents.count * packs;
  return count + " " + (count === 1 ? contents.unit : labels[contents.unit]);
}

export function packFormat(product: Pick<Product, "format" | "packContents">) {
  const contents = product.packContents ?? readPackContents(product.format);
  if (!contents) return product.format;
  const label = packContentsLabel(contents);
  const declared = readPackContents(product.format);
  if (declared?.count === contents.count && declared.unit === contents.unit) return product.format;
  return product.format === "Format non renseigné" ? label : `${label} · ${product.format}`;
}

export function withOfferPresentation(product: Product, checked?: Product | null): Product {
  if (!checked || checked.id !== product.id ||
      product.auchanOffer && checked.auchanOffer?.offerId !== product.auchanOffer.offerId) return product;
  return {
    ...product,
    image: checked.image ?? product.image,
    packContents: checked.packContents ?? product.packContents,
  };
}
