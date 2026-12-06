import { codexConnected, criteriaSchema, generateRecipes } from "@/lib/menu-generation";
import { mondaySchema } from "@/lib/domain";
import { readWeeklyMenus } from "@/lib/weekly-menus";

export const runtime = "nodejs";
let running = false;

export function GET(request: Request) {
  const week = mondaySchema.safeParse(new URL(request.url).searchParams.get("week"));
  if (!week.success) return Response.json({ error: "Choisis le lundi de la semaine." }, { status: 400 });
  return Response.json({ recipes: readWeeklyMenus(week.data).recipes, enabled: process.env.FRIGOLO_WEEKLY_MENUS === "1" },
    { headers: { "Cache-Control": "no-store" } });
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
  const input = criteriaSchema.safeParse(decoded);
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
    const recipes = await generateRecipes(input.data, 3, [], request.signal);
    if (!recipes.length) return Response.json({ error: "Aucune suggestion n’a respecté les filtres. Essaie de les élargir." }, { status: 422 });
    return Response.json({ recipes }, { headers: { "Cache-Control": "no-store" } });
  } catch (reason) {
    console.warn("Frigolo : génération de menus inaboutie", (reason as NodeJS.ErrnoException).code ?? (reason as Error).name);
    return Response.json({ error: "Codex n’a pas pu générer les menus. Réessaie. Si le problème persiste, vérifie la connexion et les limites ChatGPT." }, { status: 502 });
  } finally {
    running = false;
  }
}
