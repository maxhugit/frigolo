import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/database";
import { basketSchema, emptyBasket, ingredientKey, ingredientsFor, mondayInParis, mondaySchema, productSchema, type Order, type Basket } from "@/lib/domain";
import { AuchanVerificationError } from "@/lib/auchan";
import { transmitAuchan } from "@/lib/auchan-cart";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const selection = z.object({ key: z.string().min(1).max(240), product: productSchema.nullable() });
const requestSchema = z.object({
  week: mondaySchema, revision: z.number().int().positive(),
  action: z.enum(["validate", "purchase", "send", "ingredient"]),
  channel: z.enum(["auchan", "store"]).optional(),
  totalCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
  selection: selection.optional(),
});
let transferring = false;

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status, headers });
}

function eligible(basket: Basket) {
  const keys = new Set(ingredientsFor(basket.meals).map(ingredientKey));
  return basket.ingredientProducts.filter(item => keys.has(item.key));
}

export function GET() {
  const today = mondayInParis();
  const rows = db().prepare("SELECT week, content, revision FROM baskets ORDER BY week DESC").all();
  const active: Order[] = [], past: Order[] = [];
  for (const row of rows) {
    const week = String(row.week);
    const basket = basketSchema.parse(JSON.parse(String(row.content)));
    if (basket.meals.length || basket.products.length) {
      const order: Order = { id: "semaine-" + week, week, meals: basket.meals, products: basket.products,
        ingredientProducts: eligible(basket), revision: Number(row.revision),
        validated: basket.validated, auchanSentAt: basket.auchanSentAt };
      (week >= today ? active : past).push(order);
    }
    for (const purchase of basket.purchases) past.push({
      id: purchase.id, week, meals: purchase.meals, products: purchase.products, ingredientProducts: purchase.ingredientProducts,
      purchase: { date: purchase.date, channel: purchase.channel, totalCents: purchase.totalCents },
    });
  }
  past.sort((a, b) => (b.purchase?.date ?? b.week).localeCompare(a.purchase?.date ?? a.week) || b.id.localeCompare(a.id));
  return Response.json({ orders: [...active, ...past.slice(0, 7)] }, { headers });
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") return error("Requête invalide.");
  if (Number(request.headers.get("content-length")) > 8192) return error("Requête trop longue.", 413);
  const raw = await request.text();
  if (raw.length > 8192) return error("Requête trop longue.", 413);
  let input;
  try { input = JSON.parse(raw); } catch { return error("Requête invalide."); }
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return error("Commande invalide.");
  const { week, revision, action, channel, totalCents, selection } = parsed.data;
  const row = db().prepare("SELECT content, revision FROM baskets WHERE week = ?").get(week);
  if (!row || Number(row.revision) !== revision) return error("La commande a changé. Elle va être actualisée.", 409);
  const basket = basketSchema.parse(JSON.parse(String(row.content)));
  if (!basket.meals.length && !basket.products.length) return error("Cette commande est vide.");
  let next: Basket;
  if (action === "validate") {
    next = { ...basket, validated: true };
  } else if (action === "ingredient") {
    if (!selection || !ingredientsFor(basket.meals).some(ingredient => ingredientKey(ingredient) === selection.key) ||
      selection.product && !selection.product.auchanOffer) return error("Ingrédient ou article invalide.");
    const ingredientProducts = eligible(basket).filter(item => item.key !== selection.key);
    if (selection.product) ingredientProducts.push({ key: selection.key, product: selection.product });
    next = { ...basket, ingredientProducts, validated: false, auchanSentAt: undefined };
  } else if (action === "purchase") {
    if (!channel || transferring) return error("L’envoi est en cours ou le lieu de l’achat manque.", 409);
    if (basket.purchases.length >= 30) return error("Cette semaine contient déjà 30 achats confirmés.");
    const purchase = { id: randomUUID(), date: new Date().toISOString(), channel, totalCents,
      meals: basket.meals.map(meal => ({ ...meal, done: false })), products: basket.products, ingredientProducts: eligible(basket) };
    next = { ...emptyBasket(), purchases: [...basket.purchases, purchase] };
  } else {
    if (!basket.validated) return error("Valide d’abord la commande.");
    if (transferring) return error("Un envoi vers Auchan est déjà en cours.", 409);
    transferring = true;
    try {
      await transmitAuchan([...basket.products, ...eligible(basket).map(item => item.product)]);
    } catch (reason) {
      if (reason instanceof AuchanVerificationError) return Response.json(reason.verification, { status: 409, headers });
      return error(reason instanceof Error && !(reason instanceof z.ZodError) && reason.message
        ? reason.message : "Auchan n’a pas confirmé la transmission.", 503);
    } finally { transferring = false; }
    next = { ...basket, auchanSentAt: new Date().toISOString() };
  }
  const content = JSON.stringify(next);
  if (content.length > 130000 || !basketSchema.safeParse(next).success) return error("Cette commande contient trop d’articles.");
  const write = db().prepare("UPDATE baskets SET revision = revision + 1, content = ? WHERE week = ? AND revision = ?")
    .run(content, week, revision);
  if (!write.changes) return error("La commande a été modifiée pendant l’opération. Vérifie les articles avant de réessayer.", 409);
  return Response.json({ week, basket: next, revision: revision + 1 }, { headers });
}
