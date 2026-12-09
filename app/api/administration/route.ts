import { z } from "zod";
import { db } from "@/lib/database";
import { basketSchema, productIdentity, productSchema } from "@/lib/domain";
import { defaultMenuPortions, menuPortions, setDefaultMenuPortions, setHabitualProducts, useHabitualProducts } from "@/lib/application-settings";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const calendar = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/Paris" });
function isoDate(date: Date) {
  const parts = Object.fromEntries(calendar.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
const purge = z.object({ since: z.iso.date().nullable(), expected: z.number().int().min(1), confirmed: z.literal(true) });
const settings = z.union([z.strictObject({ habitualProducts: z.boolean() }), z.strictObject({ defaultPortions: menuPortions })]);

function preferences() {
  return { habitualProducts: useHabitualProducts(), defaultPortions: defaultMenuPortions() };
}

function knowledgeRows() {
  return db().prepare("SELECT rowid, ingredient_key, observed_at, content FROM ingredient_preferences ORDER BY observed_at DESC").all();
}

function knowledge() {
  const grouped = new Map<string, { ingredient: string; unit: string; product: string; purchases: number; lastDate: string }>();
  const dates: Record<string, number> = Object.create(null);
  for (const row of knowledgeRows()) {
    const date = isoDate(new Date(String(row.observed_at)));
    dates[date] = (dates[date] ?? 0) + 1;
    const product = productSchema.safeParse(JSON.parse(String(row.content)));
    if (!product.success) continue;
    const [ingredient, unit] = JSON.parse(String(row.ingredient_key)) as [string, string];
    const key = JSON.stringify([ingredient, unit, product.data.id]);
    const entry = grouped.get(key) ?? { ingredient, unit, product: product.data.name, purchases: 0, lastDate: date };
    entry.purchases++;
    grouped.set(key, entry);
  }
  return { entries: [...grouped.values()], dates };
}

function statistics(weeks: number | null) {
  const limit = weeks ? Date.now() - weeks * 7 * 86400000 : 0;
  const purchases = db().prepare("SELECT content FROM baskets WHERE json_array_length(content, '$.purchases') > 0").all()
    .flatMap(row => basketSchema.parse(JSON.parse(String(row.content))).purchases)
    .filter(purchase => Date.parse(purchase.date) >= limit);
  const items = new Map<string, { name: string; format: string; units: number; purchases: number }>();
  let totalPaid = 0;
  let pricedPurchases = 0;
  let meals = 0;
  for (const purchase of purchases) {
    meals += purchase.meals.length;
    if (typeof purchase.totalCents === "number") {
      totalPaid += purchase.totalCents;
      pricedPurchases++;
    }
    const counted = new Set<string>();
    for (const product of [...purchase.products, ...purchase.ingredientProducts.map(item => item.product)]) {
      const id = productIdentity(product);
      const item = items.get(id) ?? { name: product.name, format: product.format, units: 0, purchases: 0 };
      item.units += product.units;
      if (!counted.has(id)) item.purchases++;
      items.set(id, item);
      counted.add(id);
    }
  }
  return {
    purchases: purchases.length, meals, totalPaid, pricedPurchases,
    top: [...items.values()].sort((a, b) => b.purchases - a.purchases || b.units - a.units).slice(0, 12),
  };
}

export function GET(request: Request) {
  const period = new URL(request.url).searchParams.get("period");
  const weeks = period === "4" ? 4 : period === "all" ? null : 12;
  return Response.json({ knowledge: knowledge(), statistics: statistics(weeks), ...preferences() }, { headers });
}

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status, headers });
}

async function body(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") return null;
  if (Number(request.headers.get("content-length")) > 1024) return null;
  const raw = await request.text();
  if (raw.length > 1024) return null;
  try { return JSON.parse(raw) as unknown; } catch { return null; }
}

export async function PUT(request: Request) {
  const parsed = settings.safeParse(await body(request));
  if (!parsed.success) return error("Paramètre invalide.");
  if ("habitualProducts" in parsed.data) setHabitualProducts(parsed.data.habitualProducts);
  else setDefaultMenuPortions(parsed.data.defaultPortions);
  return Response.json(preferences(), { headers });
}

export async function DELETE(request: Request) {
  const parsed = purge.safeParse(await body(request));
  if (!parsed.success) return error("La confirmation et le nombre d’associations sont requis.");
  const { since, expected } = parsed.data;
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const matches = knowledgeRows().filter(row => since === null || isoDate(new Date(String(row.observed_at))) >= since);
    if (matches.length !== expected) {
      database.exec("ROLLBACK");
      return error("La base a changé depuis l’aperçu. Vérifie le nouveau nombre avant de confirmer.", 409);
    }
    const remove = database.prepare("DELETE FROM ingredient_preferences WHERE rowid = ?");
    for (const row of matches) remove.run(Number(row.rowid));
    database.exec("COMMIT");
    return Response.json({ removed: matches.length }, { headers });
  } catch (reason) {
    database.exec("ROLLBACK");
    throw reason;
  }
}
