import { z } from "zod";
import { db } from "@/lib/database";
import { codexConnected, criteriaSchema, generateRecipes } from "@/lib/menu-generation";
import { automaticMenuWeeks, maxCustomMenusPerRequest, mondayInParis, mondaySchema, productSearchText, shiftWeek, usesUnavailableCooking, type Recipe } from "@/lib/domain";
import { addCustomWeeklyMenus, readCustomWeeklyMenus, readWeeklyMenus, weeklyMenusPending } from "@/lib/weekly-menus";
import { enqueueRecipeImages, recipeImagesEnabled, recipeImageStatus, recipeImageUrl } from "@/lib/recipe-images";

export const runtime = "nodejs";
let running = false;
const requestSchema = criteriaSchema.extend({
  week: mondaySchema,
  count: z.number().int().min(1).max(maxCustomMenusPerRequest).default(3),
});
const maxRequestBytes = 8192;

function suggestionsFor(week: string, recipes: Recipe[]) {
  return recipes.filter(recipe => !usesUnavailableCooking(recipe)).map(recipe =>
    recipeImagesEnabled() ? { ...recipe, image: recipeImageUrl(week, recipe) } : recipe);
}

export function GET(request: Request) {
  const week = mondaySchema.safeParse(new URL(request.url).searchParams.get("week"));
  if (!week.success) return Response.json({ error: "Choisis le lundi de la semaine." }, { status: 400 });
  const enabled = process.env.FRIGOLO_WEEKLY_MENUS === "1";
  const imagesEnabled = recipeImagesEnabled();
  return Response.json({
    recipes: suggestionsFor(week.data, readWeeklyMenus(week.data).recipes),
    customRecipes: suggestionsFor(week.data, readCustomWeeklyMenus(week.data)),
    enabled, imagesEnabled, menusPending: enabled && automaticMenuWeeks(mondayInParis()).includes(week.data) && weeklyMenusPending(week.data),
    ...recipeImageStatus(week.data),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Requête de génération invalide." }, { status: 400 });
  }
  if (Number(request.headers.get("content-length")) > maxRequestBytes) return new Response(null, { status: 413 });
  const raw = await request.text();
  if (raw.length > maxRequestBytes) return new Response(null, { status: 413 });
  let decoded: unknown;
  try { decoded = JSON.parse(raw); } catch { return Response.json({ error: "Critères invalides." }, { status: 400 }); }
  const input = requestSchema.safeParse(decoded);
  if (!input.success) return Response.json({ error: "Critères invalides." }, { status: 400 });
  const { week, count, ...criteria } = input.data;
  const current = mondayInParis();
  if (week < current || week > shiftWeek(current, 28)) {
    return Response.json({ error: "Choisis une semaine entre cette semaine et les quatre suivantes." }, { status: 400 });
  }
  if (running) return Response.json({ error: "Une génération est déjà en cours. Réessaie dans un instant." }, { status: 429 });
  running = true;
  try {
    try {
      if (!await codexConnected(request.signal)) throw Error("ChatGPT required");
    } catch (reason) {
      const notInstalled = (reason as NodeJS.ErrnoException).code === "ENOENT";
      return Response.json({ error: notInstalled ? "Codex CLI n’est pas installé sur ce serveur."
        : "Connecte le compte ChatGPT de Frigolo sur Unraid pour activer la génération." }, { status: 503 });
    }
    const previous = [...readCustomWeeklyMenus(week).slice(0, 40), ...readWeeklyMenus(week).recipes].map(recipe => recipe.title);
    const recipes = await generateRecipes(criteria, count, previous, week, request.signal);
    const distinct = new Set(previous.map(productSearchText));
    const unique = recipes.every(recipe => {
      const title = productSearchText(recipe.title);
      if (distinct.has(title)) return false;
      distinct.add(title);
      return true;
    });
    if (recipes.length !== count || !unique) {
      return Response.json({ error: "Codex n’a pas proposé assez de recettes différentes qui respectent tes critères. Réessaie ou précise ta demande." }, { status: 422 });
    }
    const database = db();
    database.exec("BEGIN IMMEDIATE");
    try {
      addCustomWeeklyMenus(week, recipes);
      if (recipeImagesEnabled()) enqueueRecipeImages(week, recipes);
      database.exec("COMMIT");
    } catch (reason) {
      database.exec("ROLLBACK");
      throw reason;
    }
    return Response.json({ recipes: suggestionsFor(week, recipes) }, { headers: { "Cache-Control": "no-store" } });
  } catch (reason) {
    console.warn("Frigolo : génération de menus inaboutie", (reason as NodeJS.ErrnoException).code ?? (reason as Error).name);
    return Response.json({ error: "Codex n’a pas pu générer les menus. Réessaie. Si le problème persiste, vérifie la connexion et les limites ChatGPT." }, { status: 502 });
  } finally {
    running = false;
  }
}
