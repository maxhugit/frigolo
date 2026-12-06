import { ingredientKey, ingredientsFor, productSearchText, type Basket, type ShoppingLine } from "./domain";

export function makeShoppingPlan(basket: Pick<Basket, "meals" | "products" | "ingredientProducts">): ShoppingLine[] {
  const assigned = new Map(basket.ingredientProducts.map(item => [item.key, item.product]));
  const ingredients = ingredientsFor(basket.meals);
  return [
    ...ingredients.map(ingredient => {
      const key = ingredientKey(ingredient);
      return { key: "ingredient:" + key, label: ingredient.name,
        need: { quantity: ingredient.quantity, unit: ingredient.unit },
        product: assigned.get(key) ?? null, skipped: false };
    }),
    ...basket.products.map(product => ({ key: "produit:" + product.id, label: product.name, product, skipped: false })),
  ];
}

const massAndVolume: Record<string, { unit: "g" | "ml"; scale: number }> = {
  kg: { unit: "g", scale: 1000 }, g: { unit: "g", scale: 1 },
  l: { unit: "ml", scale: 1000 }, cl: { unit: "ml", scale: 10 }, ml: { unit: "ml", scale: 1 },
};

export function packageSize(format: string, unit: NonNullable<ShoppingLine["need"]>["unit"]) {
  const normalized = productSearchText(format).replaceAll(",", ".");
  if (unit === "pièce") {
    const pieces = normalized.match(/^(?:boite de |lot de |sachet de |x\s*)?(\d+)\s*(?:pieces?|oeufs?|œufs?|unites?)$/);
    return pieces ? Number(pieces[1]) || null : null;
  }
  const weights = [...normalized.matchAll(/(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kg|cl|ml|g|l)\b/g)];
  if (weights.length !== 1) return null;
  const [, count, amount, code] = weights[0];
  const measure = massAndVolume[code];
  return measure.unit === unit ? Number(count ?? 1) * Number(amount) * measure.scale || null : null;
}

export function remaining(line: ShoppingLine) {
  return Math.max(0, (line.need?.quantity ?? 0) - (line.stock ?? 0));
}

export function packageCount(amount: number, size: number) {
  return Math.ceil(amount / size - 1e-10);
}

function comparableWords(text: string) {
  return productSearchText(text).replace(/œ/g, "oe").match(/[a-z0-9]+/g)?.filter(word => word.length > 1 && !["de", "du", "des", "en", "le", "la", "les"].includes(word)) ?? [];
}

export function selectPackage(line: ShoppingLine, products: Basket["products"]) {
  if (!line.need || !remaining(line)) return null;
  const unit = line.need.unit;
  const words = comparableWords(line.label);
  if (words.length === 0) return null;
  const candidates = products.flatMap(product => {
    if (!product.auchanOffer || product.auchanOffer.sellerType !== "GROCERY" || product.cents === null || product.cents <= 0) return [];
    const size = packageSize(product.format, unit);
    const name = comparableWords(product.name);
    if (!size || !words.every(word => name.includes(word) || name.includes(word + "s") || word.endsWith("s") && name.includes(word.slice(0, -1)))) return [];
    if (!words.includes("sans") && /\bsans (?:lactose|gluten|sucre)\b/.test(productSearchText(product.name))) return [];
    if (name.some(word => ["caille", "cailles", "puree", "veloute", "soupe", "chips"].includes(word) &&
      !words.includes(word) && !words.includes(word.replace(/s$/, "")))) return [];
    const units = packageCount(remaining(line), size);
    if (units < 1 || units > 99) return [];
    return [{ product: { ...product, units }, cost: product.cents * units, amount: size * units }];
  });
  candidates.sort((a, b) => a.cost - b.cost || a.amount - b.amount || a.product.units - b.product.units);
  const [best, alternative] = candidates;
  return best ? { product: best.product, saving: alternative && alternative.cost > best.cost ? alternative.cost - best.cost : undefined } : null;
}

export function updateShoppingPlan(previous: Basket, basket: Basket) {
  if (!previous.shoppingPlan || !basket.meals.length && !basket.products.length) return undefined;
  const entries = makeShoppingPlan({ ...basket, ingredientProducts: [] });
  if (entries.length > 480) return undefined;
  const saved = new Map(previous.shoppingPlan.map(line => [line.key, line]));
  const extras = new Map(previous.products.map(product => [product.id, product.units]));
  return entries.map(line => {
    const old = saved.get(line.key);
    if (!old) return line;
    if (!line.need && line.product) return extras.get(line.product.id) === line.product.units ? old : line;
    if (line.need?.quantity === old.need?.quantity) return old;
    if (!line.need) return line;
    const stock = Math.min(line.need.quantity, old.stock ?? 0);
    const product = old.product;
    const size = product && packageSize(product.format, line.need.unit);
    const packs = size ? packageCount(remaining({ ...line, stock }), size) : 0;
    return { ...line, stock, skipped: remaining({ ...line, stock }) === 0,
      product: product && packs >= 1 && packs <= 99 ? { ...product, units: packs } : null };
  });
}
