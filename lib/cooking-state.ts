import { z } from "zod";
import { db } from "./database";
import { basketSchema, mealSchema, recipeSchema, type Meal, type Recipe } from "./domain";
import { cookingProgress, expireCookingSlot } from "./cooking-planner";

const cookingState = cookingProgress.extend({ recipe: recipeSchema.optional() });
type CookingState = z.infer<typeof cookingState>;

export function directCookingMeal(id: string) {
  const row = db().prepare("SELECT week, content FROM direct_cooking_meals WHERE id=?").get(id);
  return row ? { week: String(row.week), meal: { ...mealSchema.parse(JSON.parse(String(row.content))), done: false } } : null;
}

export function findCookingMeal(week: string, purchaseId: string | undefined, mealId: string) {
  if (!purchaseId) {
    const direct = directCookingMeal(mealId);
    return direct?.week === week ? { meal: direct.meal, basket: null } : null;
  }
  const row = db().prepare("SELECT content FROM baskets WHERE week=?").get(week);
  if (!row) return null;
  const basket = basketSchema.parse(JSON.parse(String(row.content)));
  const meal = basket.purchases.find(purchase => purchase.id === purchaseId)?.meals.find(candidate => candidate.id === mealId);
  return meal ? { meal, basket } : null;
}

export function readCookingState(purchaseId: string | undefined, mealId: string, done: boolean, today: string): CookingState {
  const row = db().prepare("SELECT content FROM cooking_progress WHERE purchase_id=? AND meal_id=?").get(purchaseId ?? mealId, mealId);
  const state = row ? cookingState.parse(JSON.parse(String(row.content))) : { checked: [], slot: null, status: "todo" as const };
  return done ? { ...state, status: "done" } : { ...state, ...expireCookingSlot(state, today) };
}

export function writeCookingState(purchaseId: string | undefined, mealId: string, state: CookingState) {
  db().prepare(`INSERT INTO cooking_progress (purchase_id,meal_id,content) VALUES (?,?,?)
    ON CONFLICT(purchase_id,meal_id) DO UPDATE SET content=excluded.content`).run(purchaseId ?? mealId, mealId, JSON.stringify(state));
}

export function mealForCooking(week: string, meal: Meal, state: CookingState) {
  return state.recipe ? { ...meal, recipe: state.recipe, imageWeek: week } : meal;
}

export function carryCookingChecks(previous: Recipe, recipe: Recipe, checked: number[]) {
  const finished = new Map<string, number>();
  for (const index of checked) {
    const text = previous.steps?.[index];
    if (text) finished.set(text, (finished.get(text) ?? 0) + 1);
  }
  return (recipe.steps ?? []).flatMap((step, index) => {
    const count = finished.get(step) ?? 0;
    if (!count) return [];
    finished.set(step, count - 1);
    return [index];
  });
}
