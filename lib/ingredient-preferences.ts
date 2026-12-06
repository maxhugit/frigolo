import { useHabitualProducts } from "./application-settings";
import { db } from "./database";
import { productSchema, productSearchText, type Basket, type Product, type ShoppingLine } from "./domain";
import { verifyShoppingOffers } from "./order-catalogue";
import { shoppingIngredientName, shoppingIngredientNames } from "./shopping-ingredients";
import { compatibleIngredient, fitHabitualPackage, makeShoppingPlan } from "./shopping-plan";

function preferenceKey(line: ShoppingLine, label = shoppingIngredientName(line.label)) {
  if (!line.need) return null;
  const name = productSearchText(label).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return name ? JSON.stringify([name, line.need.unit]) : null;
}

export function rememberPurchasedIngredients(week: string, purchase: Basket["purchases"][number]) {
  const write = db().prepare(`INSERT OR IGNORE INTO ingredient_preferences
    (ingredient_key, source_id, week, chosen, observed_at, content) VALUES (?, ?, ?, 0, ?, ?)`);
  for (const line of purchase.shoppingPlan ?? makeShoppingPlan(purchase)) {
    const key = preferenceKey(line);
    if (!key || line.skipped || !line.product?.id.startsWith("auchan-") || !line.product.auchanOffer) continue;
    write.run(key, "purchase:" + purchase.id, week, purchase.date, JSON.stringify(line.product));
  }
}

function preferredProducts(line: ShoppingLine) {
  const key = preferenceKey(line);
  if (!key) return [];
  const keys = [...new Set([key, ...shoppingIngredientNames(line.label).flatMap(name =>
    [preferenceKey(line, name), preferenceKey(line, name.replace(/œ/gi, "oe"))])])].filter(value => value !== null);
  const rows = db().prepare(`SELECT ingredient_key, week, content FROM ingredient_preferences
    WHERE ingredient_key IN (${keys.map(() => "?").join(",")}) ORDER BY observed_at DESC`).all(...keys);
  const items = new Map<string, { product: Product; score: number; weeks: Set<string> }>();
  for (const row of rows) {
    const parsed = productSchema.safeParse(JSON.parse(String(row.content)));
    if (!parsed.success) continue;
    const product = parsed.data;
    if (row.ingredient_key !== key && !compatibleIngredient(shoppingIngredientName(line.label), product.name)) continue;
    const item = items.get(product.id) ?? { product, score: 0, weeks: new Set<string>() };
    const week = String(row.week);
    if (!item.weeks.has(week)) {
      item.score++;
      item.weeks.add(week);
    }
    items.set(product.id, item);
  }
  return [...items.values()].sort((a, b) => b.score - a.score).map(item => item.product);
}

export async function suggestHabitualIngredient(line: ShoppingLine, sellerId: string, signal: AbortSignal) {
  if (!useHabitualProducts()) return null;
  const candidates = preferredProducts(line).filter(product => product.auchanOffer &&
    (product.auchanOffer.sellerType !== "GROCERY" || product.auchanOffer.sellerId === sellerId) &&
    fitHabitualPackage(line, product)).slice(0, 2);
  if (!candidates.length) return null;
  const matches = await verifyShoppingOffers(candidates.map(product => ({ ...line, product })), new Map(), signal);
  for (const [, check] of matches) {
    if (check.status !== "available" || !check.product) continue;
    const product = fitHabitualPackage(line, check.product);
    if (product) return { product, habitual: true };
  }
  return null;
}
