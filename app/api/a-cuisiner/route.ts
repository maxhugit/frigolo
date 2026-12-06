import { z } from "zod";
import { db } from "@/lib/database";
import { basketSchema, dateInParis, mondaySchema, shiftWeek } from "@/lib/domain";
import { readyMealImages } from "@/lib/recipe-images";
import { completeCookingMeal, cookingChange, cookingMealMoment, cookingProgress, cookingWindow, expireCookingSlot, type CookingMeal, type CookingProgress } from "@/lib/cooking-planner";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const inputSchema = z.object({ week: mondaySchema, purchaseId: z.uuid(), mealId: z.uuid(), change: cookingChange });

function json(data: unknown, status = 200) {
  return Response.json(data, { headers, status });
}
function readProgress(purchaseId: string, mealId: string, done: boolean, today: string): CookingProgress {
  const row = db().prepare("SELECT content FROM cooking_progress WHERE purchase_id=? AND meal_id=?").get(purchaseId, mealId);
  const progress = row ? cookingProgress.parse(JSON.parse(String(row.content))) : { checked: [], slot: null, status: "todo" as const };
  return done ? { ...progress, status: "done" } : expireCookingSlot(progress, today);
}

export function GET() {
  const today = dateInParis();
  const meals: CookingMeal[] = [];
  for (const row of db().prepare("SELECT week, content FROM baskets WHERE json_array_length(content, '$.purchases') > 0 ORDER BY week DESC").all()) {
    const week = String(row.week);
    for (const purchase of basketSchema.parse(JSON.parse(String(row.content))).purchases) {
      const entries = purchase.meals.map(meal => ({ meal, progress: readProgress(purchase.id, meal.id, meal.done, today) }))
        .filter(({ progress }) => progress.status === "todo" || progress.status === "done" && progress.slot);
      const images = readyMealImages(week, entries.map(entry => entry.meal));
      for (const { meal, progress } of entries) meals.push({ week, purchaseId: purchase.id, meal, progress, photo: images?.[meal.id] });
    }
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
    const row = database.prepare("SELECT content FROM baskets WHERE week=?").get(week);
    const basket = row && basketSchema.parse(JSON.parse(String(row.content)));
    const meal = basket?.purchases.find(purchase => purchase.id === purchaseId)?.meals.find(candidate => candidate.id === mealId);
    if (!meal) return json({ error: "Repas acheté introuvable." }, 404);
    let progress = readProgress(purchaseId, mealId, meal.done, today);
    if (progress.status !== "todo") {
      return (change.action === "done" && progress.status === "done" || change.action === "cancel" && progress.status === "cancelled")
        ? json({ progress }) : json({ error: "Ce repas est déjà réalisé ou annulé." }, 409);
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
        if (change.index >= (meal.recipe.steps?.length ?? 0)) return json({ error: "Étape introuvable." }, 400);
        const checked = new Set(progress.checked);
        if (change.checked) checked.add(change.index);
        else checked.delete(change.index);
        progress = { ...progress, checked: [...checked] };
        break;
      }
      case "done":
        progress = completeCookingMeal(progress, today, cookingMealMoment(meal));
        meal.done = true;
        database.prepare("UPDATE baskets SET revision=revision+1, content=? WHERE week=?").run(JSON.stringify(basket), week);
        break;
      case "cancel":
        progress = { ...progress, status: "cancelled" };
        break;
    }
    database.prepare(`INSERT INTO cooking_progress (purchase_id,meal_id,content) VALUES (?,?,?)
      ON CONFLICT(purchase_id,meal_id) DO UPDATE SET content=excluded.content`).run(purchaseId, mealId, JSON.stringify(progress));
    database.exec("COMMIT");
    return json({ progress });
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}
