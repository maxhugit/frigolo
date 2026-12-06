import { z } from "zod";
import { db } from "@/lib/database";
import { basketClosure, basketSchema, dateInParis, emptyBasket, mondayInParis, mondaySchema, recipeMoment, recipeSchema, shiftWeek, usesUnavailableCooking } from "@/lib/domain";
import { codexConnected, personalizeRecipe } from "@/lib/menu-generation";
import { enqueueRecipeImages, recipeImagesEnabled, recipeImageUrl } from "@/lib/recipe-images";
import { maxRecipeTurns, recipeQuestionSchema, recipeTurnSchema, sameRecipe } from "@/lib/recipe-personalization";
import { addCustomWeeklyMenus, readCustomWeeklyMenus, readWeeklyMenus } from "@/lib/weekly-menus";
import { cookingProgress } from "@/lib/cooking-planner";
import { carryCookingChecks, directCookingMeal, findCookingMeal, readCookingState, writeCookingState } from "@/lib/cooking-state";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const maxRequestBytes = 96000;
const requestBase = z.object({
  week: mondaySchema, original: recipeSchema,
  cooking: z.object({ purchaseId: z.uuid().optional(), mealId: z.uuid() }).optional(),
});
const conversation = z.object({
  question: recipeQuestionSchema,
  history: z.array(recipeTurnSchema).max(maxRecipeTurns),
  portions: z.number().int().min(1).max(20),
});
const questionSchema = z.union([
  conversation.extend({ direct: z.literal(true), current: recipeSchema.nullable() }),
  requestBase.extend({ ...conversation.shape, current: recipeSchema }),
]);
const directSaveSchema = z.object({ direct: z.literal(true), id: z.uuid(), recipe: recipeSchema, portions: conversation.shape.portions });
const saveSchema = z.union([directSaveSchema, requestBase.extend({ recipe: recipeSchema })]);
let running = false;

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status, headers });
}

async function body(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") return error("Requête de personnalisation invalide.");
  if (Number(request.headers.get("content-length")) > maxRequestBytes) return error("Requête trop longue.", 413);
  const raw = await request.text();
  if (raw.length > maxRequestBytes) return error("Requête trop longue.", 413);
  try { return JSON.parse(raw) as unknown; } catch { return error("Requête de personnalisation invalide."); }
}

function weekRecipes(week: string) {
  const row = db().prepare("SELECT content FROM baskets WHERE week = ?").get(week);
  const basket = row ? basketSchema.parse(JSON.parse(String(row.content))) : emptyBasket();
  const suggestions = [...readCustomWeeklyMenus(week), ...readWeeklyMenus(week).recipes];
  const meals = [...basket.meals, ...basket.purchases.flatMap(purchase => purchase.meals)].map(meal => meal.recipe);
  return { basket, suggestions, meals };
}

function recipeInProgress(week: string, { purchaseId, mealId }: NonNullable<z.infer<typeof requestBase>["cooking"]>) {
  const found = findCookingMeal(week, purchaseId, mealId);
  if (!found) return null;
  const { meal } = found;
  const progress = readCookingState(purchaseId, mealId, meal.done, dateInParis());
  return { meal, progress, recipe: progress.recipe ?? meal.recipe };
}

async function ask(context: Parameters<typeof personalizeRecipe>[0], signal: AbortSignal) {
  if (running) return error("Une personnalisation est déjà en cours. Réessaie dans un instant.", 429);
  running = true;
  try {
    if (!await codexConnected(signal)) return error("Reconnecte le compte ChatGPT de Frigolo pour continuer.", 503);
    const result = await personalizeRecipe(context, signal);
    if (result.recipe && usesUnavailableCooking(result.recipe)) {
      return error("La proposition utilise un mode de cuisson indisponible. Précise le matériel que tu souhaites utiliser.", 422);
    }
    return Response.json(result, { headers });
  } catch (reason) {
    if (signal.aborted) return error("Personnalisation interrompue.", 499);
    console.warn("Frigolo : personnalisation inaboutie", (reason as NodeJS.ErrnoException).code ?? (reason as Error).name);
    return error("Frigolo n’a pas pu obtenir une réponse. Réessaie dans un instant.", 502);
  } finally {
    running = false;
  }
}

export async function POST(request: Request) {
  const raw = await body(request);
  if (raw instanceof Response) return raw;
  const parsed = questionSchema.safeParse(raw);
  if (!parsed.success) return error("La question ou la recette est invalide.");
  if ("direct" in parsed.data) {
    const input = parsed.data;
    const localTime = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format();
    return ask({ ...input, original: null, localTime }, request.signal);
  }
  const { week, cooking, ...input } = parsed.data;
  if (cooking) {
    const active = recipeInProgress(week, cooking);
    if (!active) return error("Repas introuvable.", 404);
    if (active.progress.status !== "todo") return error("Ce repas est déjà réalisé ou annulé.", 409);
    if (!sameRecipe(active.recipe, input.original)) return error("La recette a changé. Rouvre la fiche du repas.", 409);
    const completedSteps = active.progress.checked.map(index => active.recipe.steps?.[index])
      .filter((step): step is string => step !== undefined);
    return ask({ ...input, original: active.meal.recipe, portions: active.meal.portions, completedSteps }, request.signal);
  }
  const { suggestions, meals } = weekRecipes(week);
  if (![...suggestions, ...meals].some(recipe => sameRecipe(recipe, input.original))) {
    return error("Cette recette a changé. Recharge les menus pour reprendre la personnalisation.", 409);
  }
  return ask(input, request.signal);
}

function saveDirect({ id, recipe, portions }: z.infer<typeof directSaveSchema>) {
  if (usesUnavailableCooking(recipe)) return error("Ce mode de cuisson est indisponible.", 422);
  const database = db();
  const now = new Date();
  const today = dateInParis(now);
  const week = mondayInParis(now);
  database.exec("BEGIN IMMEDIATE");
  try {
    const existing = directCookingMeal(id);
    if (existing) {
      if (existing.meal.portions !== portions || !sameRecipe(existing.meal.recipe, recipe)) {
        return error("Cette recette a déjà été ajoutée au planning.", 409);
      }
      const progress = cookingProgress.parse(readCookingState(undefined, id, false, today));
      return Response.json({ ...existing, progress }, { headers });
    }
    const meal = { id, recipe, portions, moment: recipeMoment(recipe) };
    const progress = { checked: [], status: "todo" as const, slot: { date: today, moment: meal.moment } };
    database.prepare("INSERT INTO direct_cooking_meals (id, week, content) VALUES (?,?,?)").run(id, week, JSON.stringify(meal));
    writeCookingState(undefined, id, progress);
    if (recipeImagesEnabled()) enqueueRecipeImages(week, [recipe]);
    database.exec("COMMIT");
    return Response.json({ week, meal, progress }, { headers });
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}

export async function PUT(request: Request) {
  const raw = await body(request);
  if (raw instanceof Response) return raw;
  const parsed = saveSchema.safeParse(raw);
  if (!parsed.success) return error("La recette à enregistrer est invalide.");
  if ("direct" in parsed.data) return saveDirect(parsed.data);
  const { week, original, recipe, cooking } = parsed.data;
  if (sameRecipe(original, recipe) || usesUnavailableCooking(recipe)) return error("Aucune variante valide à enregistrer.", 422);

  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    if (cooking) {
      const active = recipeInProgress(week, cooking);
      if (!active) return error("Repas introuvable.", 404);
      if (active.progress.status !== "todo") return error("Ce repas est déjà réalisé ou annulé.", 409);
      if (!sameRecipe(active.recipe, original)) return error("La recette a changé. Rouvre la fiche du repas.", 409);
      const updated = {
        ...active.progress,
        recipe: sameRecipe(active.meal.recipe, recipe) ? undefined : recipe,
        checked: carryCookingChecks(active.recipe, recipe, active.progress.checked),
      };
      writeCookingState(cooking.purchaseId, cooking.mealId, updated);
      if (updated.recipe && recipeImagesEnabled()) enqueueRecipeImages(week, [recipe]);
      database.exec("COMMIT");
      return Response.json({ recipe, progress: cookingProgress.parse(updated) }, { headers });
    }

    const { basket, suggestions, meals } = weekRecipes(week);
    const current = mondayInParis();
    const closure = basketClosure(week, current, basket.purchases.length > 0);
    if (closure) return error(closure, 409);
    if (week > shiftWeek(current, 28)) return error("Choisis une semaine dans les quatre prochaines semaines.");
    if (![...suggestions, ...meals].some(item => sameRecipe(item, original))) {
      return error("La recette d’origine a changé. Recharge les menus pour reprendre.", 409);
    }

    const existing = suggestions.find(item => sameRecipe(item, recipe));
    const saved = existing ?? { ...recipe, personalized: true };
    const images = recipeImagesEnabled();
    if (!existing) addCustomWeeklyMenus(week, [{ ...saved, personalized: true }]);
    if (images) enqueueRecipeImages(week, [recipe]);
    database.exec("COMMIT");
    return Response.json({ recipe: images ? { ...saved, image: recipeImageUrl(week, recipe) } : saved }, { headers });
  } finally {
    if (database.isTransaction) database.exec("ROLLBACK");
  }
}
