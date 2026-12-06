import { db } from "./database";
import { basketSchema, productSchema, productSearchText, type Basket, type Product, type ShoppingLine } from "./domain";
import { verifyShoppingOffers } from "./order-catalogue";
import { compatibleIngredient, fitHabitualPackage, makeShoppingPlan } from "./shopping-plan";

function preferenceKey(line: ShoppingLine) {
  if (!line.need) return null;
  const name = productSearchText(line.label).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return name ? JSON.stringify([name, line.need.unit]) : null;
}

function remember(week: string, line: ShoppingLine, source: string, date: string, chosen: boolean) {
  const key = preferenceKey(line);
  if (!key || line.skipped || !line.product?.id.startsWith("auchan-") || !line.product.auchanOffer) return;
  db().prepare(`INSERT INTO ingredient_preferences (ingredient_key, source_id, week, chosen, observed_at, content)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(ingredient_key, source_id) DO UPDATE SET
    observed_at = excluded.observed_at, content = excluded.content`)
    .run(key, source, week, Number(chosen), date, JSON.stringify(line.product));
}

export function rememberIngredientChoice(week: string, line: ShoppingLine) {
  remember(week, line, "choice:" + week, new Date().toISOString(), true);
}

export function rememberPurchasedIngredients(week: string, purchase: Basket["purchases"][number]) {
  if (purchase.channel !== "auchan") return;
  for (const line of purchase.shoppingPlan ?? makeShoppingPlan(purchase)) {
    if (line.product && compatibleIngredient(line.label, line.product.name)) {
      remember(week, line, "purchase:" + purchase.id, purchase.date, false);
    }
  }
}

export function importPurchasedPreferences() {
  const database = db();
  const version = () => Number(database.prepare("PRAGMA user_version").get()?.user_version ?? 0);
  if (version() >= 1) return;
  database.exec("BEGIN IMMEDIATE");
  try {
    if (version() === 0) {
      for (const row of database.prepare("SELECT week, content FROM baskets").iterate()) {
        const basket = basketSchema.safeParse(JSON.parse(String(row.content)));
        if (basket.success) for (const purchase of basket.data.purchases) rememberPurchasedIngredients(String(row.week), purchase);
      }
      database.exec("PRAGMA user_version = 1");
    }
    database.exec("COMMIT");
  } catch (reason) {
    database.exec("ROLLBACK");
    throw reason;
  }
}

function preferredProducts(line: ShoppingLine) {
  const key = preferenceKey(line);
  if (!key) return [];
  const rows = db().prepare(`SELECT week, chosen, observed_at, content FROM ingredient_preferences
    WHERE ingredient_key = ? ORDER BY observed_at DESC, chosen DESC`).all(key);
  const items = new Map<string, { product: Product; score: number; weeks: Set<string> }>();
  for (const row of rows) {
    const parsed = productSchema.safeParse(JSON.parse(String(row.content)));
    if (!parsed.success) continue;
    const product = parsed.data;
    const item = items.get(product.id) ?? { product, score: 0, weeks: new Set<string>() };
    const source = `${row.week}:${row.chosen}`;
    if (!item.weeks.has(source)) {
      item.score += row.chosen ? 2 : 1;
      item.weeks.add(source);
    }
    items.set(product.id, item);
  }
  return [...items.values()].sort((a, b) => b.score - a.score).map(item => item.product);
}

export async function suggestHabitualIngredient(line: ShoppingLine, sellerId: string, signal: AbortSignal) {
  const candidates = preferredProducts(line).filter(product => product.auchanOffer &&
    (product.auchanOffer.sellerType !== "GROCERY" || product.auchanOffer.sellerId === sellerId) &&
    fitHabitualPackage(line, product)).slice(0, 2);
  const matches = await verifyShoppingOffers(candidates.map(product => ({ ...line, product })), new Map(), signal);
  for (const [, check] of matches) {
    if (check.status !== "available" || !check.product) continue;
    const product = fitHabitualPackage(line, check.product);
    if (product) return { product, habitual: true };
  }
  return null;
}
