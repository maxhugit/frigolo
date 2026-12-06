import { codexConnected, criteriaSchema, generateRecipes } from "@/lib/menu-generation";
import { mondayInParis, mondaySchema, shiftWeek, usesUnavailableCooking } from "@/lib/domain";
import { readWeeklyMenus, weeklyMenusPending } from "@/lib/weekly-menus";
import { enqueueRecipeImages, recipeImagesEnabled, recipeImageStatus, recipeImageUrl } from "@/lib/recipe-images";

export const runtime = "nodejs";
let running = false;
const requestSchema = criteriaSchema.extend({ week: mondaySchema.optional() });

export function GET(request: Request) {
  const week = mondaySchema.safeParse(new URL(request.url).searchParams.get("week"));
  if (!week.success) return Response.json({ error: "Choisis le lundi de la semaine." }, { status: 400 });
  const enabled = process.env.FRIGOLO_WEEKLY_MENUS === "1";
  const imagesEnabled = recipeImagesEnabled();
  const recipes = readWeeklyMenus(week.data).recipes.filter(recipe => !usesUnavailableCooking(recipe)).map(recipe =>
    imagesEnabled ? { ...recipe, image: recipeImageUrl(week.data, recipe) } : recipe);
  return Response.json({
    recipes, enabled, imagesEnabled, menusPending: enabled && weeklyMenusPending(week.data), ...recipeImageStatus(week.data),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Requête de génération invalide." }, { status: 400 });
  }
  if (Number(request.headers.get("content-length")) > 2048) return new Response(null, { status: 413 });
  const raw = await request.text();
  if (raw.length > 2048) return new Response(null, { status: 413 });
  let decoded: unknown;
  try { decoded = JSON.parse(raw); } catch { return Response.json({ error: "Critères invalides." }, { status: 400 }); }
  const input = requestSchema.safeParse(decoded);
  if (!input.success) return Response.json({ error: "Critères invalides." }, { status: 400 });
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
    const { week, ...criteria } = input.data;
    const recipes = await generateRecipes(criteria, 3, [], request.signal);
    if (!recipes.length) return Response.json({ error: "Aucune suggestion n’a respecté les filtres. Essaie de les élargir." }, { status: 422 });
    const current = mondayInParis();
    if (recipeImagesEnabled() && week && week >= current && week <= shiftWeek(current, 28)) {
      enqueueRecipeImages(week, recipes);
      return Response.json({ recipes: recipes.map(recipe => ({ ...recipe, image: recipeImageUrl(week, recipe) })) },
        { headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({ recipes }, { headers: { "Cache-Control": "no-store" } });
  } catch (reason) {
    console.warn("Frigolo : génération de menus inaboutie", (reason as NodeJS.ErrnoException).code ?? (reason as Error).name);
    return Response.json({ error: "Codex n’a pas pu générer les menus. Réessaie. Si le problème persiste, vérifie la connexion et les limites ChatGPT." }, { status: 502 });
  } finally {
    running = false;
  }
}
