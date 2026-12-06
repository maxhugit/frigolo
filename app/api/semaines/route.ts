import { z } from "zod";
import { db } from "@/lib/database";
import { basketClosure, basketSchema, emptyBasket, mondayInParis, mondaySchema, type Versioned } from "@/lib/domain";
import { readyMealImages } from "@/lib/recipe-images";
import { shoppingAssignmentKey, shoppingIngredientKey, shoppingIngredientsFor } from "@/lib/shopping-ingredients";
import { pendingTransfer, transferIsActive } from "@/lib/order-transfer-state";

export const runtime = "nodejs";

const updateSchema = z.object({ week: mondaySchema, revision: z.number().int().min(0), basket: basketSchema });
function withMealImages(week: string, value: Versioned): Versioned {
  const { meals, purchases } = value.basket;
  return { ...value, mealImages: readyMealImages(week, [...meals, ...purchases.flatMap(purchase => purchase.meals)]) };
}

function read(week: string): Versioned {
  const row = db().prepare("SELECT content, revision FROM baskets WHERE week = ?").get(week);
  return row ? { basket: basketSchema.parse(JSON.parse(String(row.content))), revision: Number(row.revision) }
    : { basket: emptyBasket(), revision: 0 };
}

export function GET(request: Request) {
  const week = mondaySchema.safeParse(new URL(request.url).searchParams.get("week"));
  if (!week.success) return Response.json({ error: "Choisis le lundi de la semaine." }, { status: 400 });
  return Response.json(withMealImages(week.data, read(week.data)), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  if (Number(request.headers.get("content-length")) > 130000) return new Response(null, { status: 413 });
  const raw = await request.text();
  if (raw.length > 130000) return new Response(null, { status: 413 });
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return Response.json({ error: "Panier invalide." }, { status: 400 }); }
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return Response.json({ error: "Panier invalide." }, { status: 400 });
  const { week, revision, basket } = parsed.data;
  const previous = read(week);
  if (previous.revision !== revision) return Response.json(withMealImages(week, previous), { status: 409 });
  if (basket.validated && !basket.meals.length && !basket.products.length) {
    return Response.json({ error: "Le panier est vide." }, { status: 400 });
  }
  const previousQuantities = new Map(shoppingIngredientsFor(previous.basket.meals).map(item => [shoppingIngredientKey(item), item.quantity]));
  const kept = new Set(shoppingIngredientsFor(basket.meals).filter(item => previousQuantities.get(shoppingIngredientKey(item)) === item.quantity)
    .map(shoppingIngredientKey));
  const unchanged = JSON.stringify(previous.basket.meals) === JSON.stringify(basket.meals) &&
    JSON.stringify(previous.basket.products) === JSON.stringify(basket.products);
  const closure = basketClosure(week, mondayInParis(), previous.basket.purchases.length > 0);
  if (!unchanged && closure) return Response.json({ error: closure }, { status: 423 });
  if (!unchanged && (previous.basket.shoppingPlan || previous.basket.auchanSentAt || transferIsActive(week) || pendingTransfer(week))) {
    return Response.json({ error: "Reviens à l’étape Commande pour modifier le panier de la semaine." }, { status: 423 });
  }
  const requestedPurchases = new Map(basket.purchases.map(purchase => [purchase.id, purchase]));
  const purchases = previous.basket.purchases.map(purchase => {
    const realized = new Set(requestedPurchases.get(purchase.id)?.meals.filter(meal => meal.done).map(meal => meal.id));
    return { ...purchase, meals: purchase.meals.map(meal => realized.has(meal.id) ? { ...meal, done: true } : meal) };
  });
  const next = {
    ...basket,
    purchases,
    ingredientProducts: previous.basket.ingredientProducts.filter(item => kept.has(shoppingAssignmentKey(item.key))),
    shoppingPlan: previous.basket.shoppingPlan,
    auchanSentAt: previous.basket.auchanSentAt,
    auchanReopened: previous.basket.auchanReopened,
  };
  const content = JSON.stringify(next);
  const result = revision === 0
    ? db().prepare("INSERT OR IGNORE INTO baskets VALUES (?, 1, ?)").run(week, content)
    : db().prepare("UPDATE baskets SET revision = revision + 1, content = ? WHERE week = ? AND revision = ?").run(content, week, revision);
  if (!result.changes) return Response.json(withMealImages(week, read(week)), { status: 409 });
  return Response.json(withMealImages(week, { basket: next, revision: revision + 1 }));
}
