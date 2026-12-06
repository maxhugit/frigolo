import { z } from "zod";
import { db } from "@/lib/database";
import { basketClosure, basketSchema, emptyBasket, mondayInParis, mondaySchema, recipeSchema, shiftWeek, usesUnavailableCooking } from "@/lib/domain";
import { codexConnected, personalizeRecipe } from "@/lib/menu-generation";
import { enqueueRecipeImages, recipeImagesEnabled, recipeImageUrl } from "@/lib/recipe-images";
import { maxRecipeTurns, recipeQuestionSchema, recipeTurnSchema, sameRecipe } from "@/lib/recipe-personalization";
import { addCustomWeeklyMenus, readCustomWeeklyMenus, readWeeklyMenus } from "@/lib/weekly-menus";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const maxRequestBytes = 96000;
const requestBase = z.object({ week: mondaySchema, original: recipeSchema });
const questionSchema = requestBase.extend({
  current: recipeSchema,
  question: recipeQuestionSchema,
  history: z.array(recipeTurnSchema).max(maxRecipeTurns),
  portions: z.number().int().min(1).max(20),
});
const saveSchema = requestBase.extend({ recipe: recipeSchema });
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

export async function POST(request: Request) {
  const raw = await body(request);
  if (raw instanceof Response) return raw;
  const parsed = questionSchema.safeParse(raw);
  if (!parsed.success) return error("La question ou la recette est invalide.");
  const { week, ...input } = parsed.data;
  const { suggestions, meals } = weekRecipes(week);
  if (![...suggestions, ...meals].some(recipe => sameRecipe(recipe, input.original))) {
    return error("Cette recette a changé. Recharge les menus pour reprendre la personnalisation.", 409);
  }
  if (running) return error("Une personnalisation est déjà en cours. Réessaie dans un instant.", 429);
  running = true;
  try {
    if (!await codexConnected(request.signal)) return error("Reconnecte le compte ChatGPT de Frigolo pour personnaliser une recette.", 503);
    const result = await personalizeRecipe(input, request.signal);
    if (result.recipe && usesUnavailableCooking(result.recipe)) {
      return error("La proposition utilise un mode de cuisson indisponible. Précise le matériel que tu souhaites utiliser.", 422);
    }
    return Response.json(result, { headers });
  } catch (reason) {
    if (request.signal.aborted) return error("Personnalisation interrompue.", 499);
    console.warn("Frigolo : personnalisation inaboutie", (reason as NodeJS.ErrnoException).code ?? (reason as Error).name);
    return error("Frigolo n’a pas pu obtenir une réponse. Réessaie dans un instant.", 502);
  } finally {
    running = false;
  }
}

export async function PUT(request: Request) {
  const raw = await body(request);
  if (raw instanceof Response) return raw;
  const parsed = saveSchema.safeParse(raw);
  if (!parsed.success) return error("La recette à enregistrer est invalide.");
  const { week, original, recipe } = parsed.data;
  if (sameRecipe(original, recipe) || usesUnavailableCooking(recipe)) return error("Aucune variante valide à enregistrer.", 422);

  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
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
