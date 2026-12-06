import { z } from "zod";
import { mealSchema, moments, mondaySchema, recipeMoment, type Meal, type Moment } from "./domain";

export const cookingWindow = 10;
const slot = z.object({ date: z.iso.date(), moment: z.enum(moments) });
export const cookingProgress = z.object({
  slot: slot.nullable(),
  checked: z.array(z.number().int().min(0).max(14)).max(15),
  status: z.enum(["todo", "done", "cancelled"]),
  overdue: z.iso.date().optional(),
  completedOn: z.iso.date().optional(),
});
export const cookingChange = z.discriminatedUnion("action", [
  slot.extend({ action: z.literal("plan") }),
  z.object({ action: z.literal("unplan") }),
  z.object({ action: z.literal("step"), index: z.number().int().min(0).max(14), checked: z.boolean(), text: z.string().max(500).optional() }),
  z.object({ action: z.literal("done") }),
  z.object({ action: z.literal("cancel") }),
]);
export type CookingChange = z.infer<typeof cookingChange>;
export type CookingProgress = z.infer<typeof cookingProgress>;
export const cookingMealSchema = z.object({
  week: mondaySchema, purchaseId: z.uuid().optional(), meal: mealSchema, photo: z.string().optional(), progress: cookingProgress,
});
export type CookingMeal = z.infer<typeof cookingMealSchema>;
export const cookingMealKey = (item: Pick<CookingMeal, "purchaseId" | "meal">) => (item.purchaseId ?? "direct") + ":" + item.meal.id;

export function cookingMealMoment(meal: Meal): Moment {
  return meal.moment === meal.recipe.moment ? recipeMoment(meal.recipe) : meal.moment;
}

export const cookingDayName = new Intl.DateTimeFormat("fr-FR", { weekday: "long", timeZone: "UTC" });
export const cookingDateLabel = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });

export function expireCookingSlot(progress: CookingProgress, today: string): CookingProgress {
  const cutoff = new Date(today + "T00:00:00Z");
  cutoff.setUTCDate(cutoff.getUTCDate() - 1);
  if (progress.status !== "todo" || !progress.slot || progress.slot.date >= cutoff.toISOString().slice(0, 10)) return progress;
  return { ...progress, overdue: progress.slot.date, slot: null };
}

export function completeCookingMeal(progress: CookingProgress, today: string, moment: Moment): CookingProgress {
  return { ...progress, status: "done", slot: progress.slot ?? { date: today, moment }, overdue: undefined, completedOn: today };
}
