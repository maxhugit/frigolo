import { cookingMealKey, type CookingMeal } from "./cooking-planner";

type Step = { item: CookingMeal; index: number; text: string };
type CookingDuration = { index: number; seconds: number };
export type BatchSuggestion =
  | { kind: "start"; step: Step; cooking?: CookingDuration }
  | { kind: "parallel"; step: Step; timing: CookingMeal; seconds?: number }
  | { kind: "check" | "wait"; timing: CookingMeal };

const cookingAction = /\b(?:enfourn\w*|au four|cuire|cuis|cuisez|mijot\w*|rotir|rotis\w*|grill\w*|saisir|saisis\w*|blanchir|blanchis\w*|frire|poel\w*|revenir|bouillir|chauff\w*|fremir)\b/;
const preparationAction = /\b(?:epluch\w*|pel(?:e|ez|er)|lav\w*|rinc\w*|coup\w*|eminc\w*|hach\w*|rap\w*|taill\w*|pes\w*|mesur\w*|melang\w*|fouett\w*|assembl\w*|prepar\w*)\b/;

function normalized(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

function durations(text: string) {
  const amounts = /(?<![\w.,])(\d+(?:[.,]\d+)?)(?:\s*(?:a|[-–])\s*(\d+(?:[.,]\d+)?))?\s*(?:(h(?:eures?)?)\b(?:\s*(\d{1,2})(?:\s*min(?:utes?)?\b|(?=\s*(?:[.,;!?]|$))))?|(min(?:utes?)?|s(?:econdes?)?)\b)/g;
  return [...text.matchAll(amounts)].map(match => {
    const value = Number((match[2] ?? match[1]).replace(",", "."));
    if (match[3]) return value * 3600 + Number(match[4] ?? 0) * 60;
    return value * (match[5].startsWith("min") ? 60 : 1);
  });
}

export function nextCookingStep(item: CookingMeal) {
  return item.meal.recipe.steps?.findIndex((_, index) => !item.progress.checked.includes(index)) ?? -1;
}

function longestCooking(step: Step) {
  let longest: CookingDuration | undefined;
  for (const [index, text] of (step.item.meal.recipe.steps ?? []).entries()) {
    if (index < step.index || step.item.progress.checked.includes(index)) continue;
    for (const clause of normalized(text).split(/(?<!\d)[.]|[!?;]|\bpuis\b|\bensuite\b/)) {
      if (!cookingAction.test(clause)) continue;
      const [seconds, extra] = durations(clause);
      if (seconds > 0 && extra === undefined && (!longest || seconds > longest.seconds)) longest = { index, seconds };
    }
  }
  return longest;
}

export function suggestBatchStep(items: CookingMeal[], timers: Record<string, number>, now: number): BatchSuggestion | undefined {
  const todo = items.filter(item => item.progress.status === "todo");
  const timing = todo.filter(item => timers[cookingMealKey(item)] !== undefined)
    .map(item => ({ item, deadline: timers[cookingMealKey(item)] }))
    .sort((a, b) => a.deadline - b.deadline)[0];
  if (timing && timing.deadline <= now) return { kind: "check", timing: timing.item };

  const ready: Step[] = todo.flatMap(item => {
    if (timers[cookingMealKey(item)] !== undefined) return [];
    const index = nextCookingStep(item);
    const text = item.meal.recipe.steps?.[index];
    return text ? [{ item, index, text }] : [];
  });

  if (timing) {
    const remaining = (timing.deadline - now) / 1000;
    const prep = ready.flatMap(step => {
      const text = normalized(step.text);
      if (cookingAction.test(text) || !preparationAction.test(text)) return [];
      const [seconds, extra] = durations(text);
      if (extra !== undefined || (seconds ?? 60) > remaining) return [];
      return [{ step, seconds }];
    }).sort((a, b) => (a.seconds ?? Number.MAX_SAFE_INTEGER) - (b.seconds ?? Number.MAX_SAFE_INTEGER))[0];
    return prep ? { kind: "parallel", ...prep, timing: timing.item } : { kind: "wait", timing: timing.item };
  }

  const first = ready.map(step => ({ step, cooking: longestCooking(step) }))
    .sort((a, b) => (b.cooking?.seconds ?? 0) - (a.cooking?.seconds ?? 0) ||
      b.step.item.meal.recipe.minutes - a.step.item.meal.recipe.minutes)[0];
  return first && { kind: "start", ...first };
}
