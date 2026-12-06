import { z } from "zod";
import { db } from "@/lib/database";
import { basketSchema, dateInParis, mealSchema, mondaySchema, shiftWeek, type Meal } from "@/lib/domain";
import { readyMealImages } from "@/lib/recipe-images";
import { completeCookingMeal, cookingChange, cookingMealMoment, cookingProgress, cookingWindow, type CookingMeal } from "@/lib/cooking-planner";
import { findCookingMeal, mealForCooking, readCookingState, writeCookingState } from "@/lib/cooking-state";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const inputSchema = z.object({ week: mondaySchema, purchaseId: z.uuid().optional(), mealId: z.uuid(), change: cookingChange });

function json(data: unknown, status = 200) {
  return Response.json(data, { headers, status });
}
export function GET() {
  const today = dateInParis();
  const meals: CookingMeal[] = [];
  function append(week: string, originals: (Meal & { done?: boolean })[], purchaseId?: string) {
    const entries = originals.map(original => {
      const state = readCookingState(purchaseId, original.id, Boolean(original.done), today);
      return { original, meal: mealForCooking(week, original, state), state };
    }).filter(({ state }) => state.status === "todo" || state.status === "done" && state.slot);
    const images = readyMealImages(week, entries.map(entry => entry.meal));
    const originalImages = readyMealImages(week, entries.filter(({ state }) => state.recipe).map(({ original }) => original));
    for (const { meal, state } of entries) meals.push({ week, purchaseId, meal,
      progress: cookingProgress.parse(state), photo: images?.[meal.id] ?? originalImages?.[meal.id] });
  }

  for (const row of db().prepare("SELECT week, content FROM baskets WHERE json_array_length(content, '$.purchases') > 0 ORDER BY week DESC").all()) {
    const week = String(row.week);
    for (const purchase of basketSchema.parse(JSON.parse(String(row.content))).purchases) {
      append(week, purchase.meals, purchase.id);
    }
  }
  for (const row of db().prepare("SELECT week, content FROM direct_cooking_meals ORDER BY rowid DESC").all()) {
    append(String(row.week), [mealSchema.parse(JSON.parse(String(row.content)))]);
  }
  return json({ today, meals });
}

export async function PATCH(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site" || !request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ error: "Requête invalide." }, 400);
  }
  if (Number(request.headers.get("content-length")) > 2048) return json({ error: "Requête trop longue." }, 413);
  const raw = await request.text();
  if (raw.length > 2048) return json({ error: "Requête trop longue." }, 413);
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return json({ error: "Requête invalide." }, 400); }
  const input = inputSchema.safeParse(value);
  if (!input.success) return json({ error: "Modification invalide." }, 400);
  const { week, purchaseId, mealId, change } = input.data;
  const today = dateInParis();
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const found = findCookingMeal(week, purchaseId, mealId);
    if (!found) return json({ error: "Repas introuvable." }, 404);
    const { meal, basket } = found;
    let progress = readCookingState(purchaseId, mealId, meal.done, today);
    if (progress.status !== "todo") {
      return (change.action === "done" && progress.status === "done" || change.action === "cancel" && progress.status === "cancelled")
        ? json({ progress: cookingProgress.parse(progress) }) : json({ error: "Ce repas est déjà réalisé ou annulé." }, 409);
    }
    switch (change.action) {
      case "plan":
        if (change.date < today || change.date >= shiftWeek(today, cookingWindow)) return json({ error: "Choisis une date dans les dix prochains jours." }, 400);
        progress = { ...progress, slot: { date: change.date, moment: change.moment }, overdue: undefined };
        break;
      case "unplan":
        progress = { ...progress, slot: null, overdue: undefined };
        break;
      case "step": {
        const step = (progress.recipe ?? meal.recipe).steps?.[change.index];
        if (change.text !== undefined && change.text !== step) return json({ error: "La recette a changé. Vérifie les nouvelles étapes." }, 409);
        if (step === undefined) return json({ error: "Étape introuvable." }, 400);
        const checked = new Set(progress.checked);
        if (change.checked) checked.add(change.index);
        else checked.delete(change.index);
        progress = { ...progress, checked: [...checked] };
        break;
      }
      case "done":
        progress = { ...progress, ...completeCookingMeal(progress, today, cookingMealMoment(meal)) };
        if (basket) {
          meal.done = true;
          database.prepare("UPDATE baskets SET revision=revision+1, content=? WHERE week=?").run(JSON.stringify(basket), week);
        }
        break;
      case "cancel":
        progress = { ...progress, status: "cancelled" };
        break;
    }
    writeCookingState(purchaseId, mealId, progress);
    database.exec("COMMIT");
    return json({ progress: cookingProgress.parse(progress) });
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}
