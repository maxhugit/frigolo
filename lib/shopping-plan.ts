import { ingredientKey, ingredientsFor, productSearchText, type Basket, type OrderOfferCheck, type OrderOfferProposal, type Product, type ShoppingLine } from "./domain";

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

function compatibleIngredient(label: string, name: string) {
  const wanted = comparableWords(label);
  const supplied = comparableWords(name);
  if (!wanted.length || !wanted.every(word => supplied.includes(word) || supplied.includes(word + "s") ||
    word.endsWith("s") && supplied.includes(word.slice(0, -1)))) return false;
  const normalized = productSearchText(name);
  if (!wanted.includes("sans") && /\bsans (?:lactose|gluten|sucre)\b/.test(normalized)) return false;
  if (supplied.some(word => ["caille", "cailles", "puree", "veloute", "soupe", "chips"].includes(word) &&
      !wanted.includes(word) && !wanted.includes(word.replace(/s$/, "")))) return false;
  return !normalized.includes("au fromage blanc") || productSearchText(label).includes("au fromage blanc");
}

function measuredSize(product: Product, unit: NonNullable<ShoppingLine["need"]>["unit"]) {
  return unit === "pièce" && product.packContents ? product.packContents.count : packageSize(product.format, unit);
}

function matchingPackages(line: ShoppingLine, products: Product[], need: NonNullable<ShoppingLine["need"]>) {
  return products.flatMap(product => {
    if (!product.auchanOffer || product.auchanOffer.sellerType !== "GROCERY" || product.cents === null || product.cents <= 0) return [];
    const size = measuredSize(product, need.unit);
    const comparable = line.need ? compatibleIngredient(line.label, product.name) :
      comparableWords(line.label).join(" ") === comparableWords(product.name).join(" ");
    if (!size || !comparable) return [];
    const units = packageCount(need.quantity, size);
    if (units < 1 || units > 99) return [];
    return [{ product: { ...product, units }, cost: product.cents * units, amount: size * units }];
  }).sort((a, b) => a.cost - b.cost || a.amount - b.amount || a.product.units - b.product.units);
}

export function selectPackage(line: ShoppingLine, products: Basket["products"]) {
  if (!line.need || !remaining(line)) return null;
  const candidates = matchingPackages(line, products, { ...line.need, quantity: remaining(line) });
  const [best, alternative] = candidates;
  return best ? { product: best.product, saving: alternative && alternative.cost > best.cost ? alternative.cost - best.cost : undefined } : null;
}

export function compareShoppingOffer(line: ShoppingLine, check: OrderOfferCheck, products: Product[]): OrderOfferProposal | undefined {
  const previous = line.product;
  const current = check.status === "available" ? check.product : undefined;
  const previousTotal = previous?.cents != null ? previous.cents * previous.units : undefined;
  const currentTotal = current?.cents != null && previous ? current.cents * previous.units : undefined;
  let need = line.need ? { unit: line.need.unit, quantity: remaining(line) } : undefined;
  if (!need && previous) {
    for (const unit of ["g", "ml", "pièce"] as const) {
      const size = measuredSize(previous, unit);
      if (size) { need = { unit, quantity: size * previous.units }; break; }
    }
  }
  if (need && need.quantity > 0) {
    const oldSize = previous ? measuredSize(current ?? previous, need.unit) : null;
    const previousAmount = oldSize && previous ? oldSize * previous.units : undefined;
    const candidates = matchingPackages(line, products.filter(item => item.id !== previous?.id), need);
    const [best] = candidates;
    if (best && check.status !== "available") return {
      reason: "replacement", product: best.product, previousTotal, previousAmount, proposedAmount: best.amount,
    };
    if (best && currentTotal !== undefined && best.cost < currentTotal) return {
      reason: "saving", product: best.product, previousTotal, currentTotal, previousAmount, proposedAmount: best.amount,
    };
    if (currentTotal !== undefined && previousAmount !== undefined) {
      const closer = candidates.filter(option => option.amount <= previousAmount - Math.max(1, need.quantity * .1)
        && option.cost <= currentTotal + Math.min(100, Math.floor(currentTotal * .1)))
        .sort((a, b) => a.amount - b.amount || a.cost - b.cost)[0];
      if (closer) return {
        reason: "closer", product: closer.product, previousTotal, currentTotal, previousAmount, proposedAmount: closer.amount,
      };
    }
  }
  if (current && previous && currentTotal !== undefined && previousTotal !== currentTotal) {
    return { reason: "price", product: { ...current, units: previous.units }, previousTotal, currentTotal };
  }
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
