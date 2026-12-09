import { z } from "zod";
import { auchanConfig, AuchanSessionError, AuchanVerificationError, maxAuchanPage, searchAuchan } from "@/lib/auchan";
import { submitAuchanCode } from "@/lib/auchan-session";
import { carrefourConfig, searchCarrefour } from "@/lib/carrefour";
import { productSorts, type ProductSort } from "@/lib/catalogue";
import { catalogueEnseigne } from "@/lib/application-settings";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const keyword = (params.get("q") ?? "").trim();
  const sort = params.get("sort") ?? "relevance";
  if (keyword.length > 100) return Response.json({ error: "Recherche trop longue." }, { status: 400, headers });
  if (!Object.hasOwn(productSorts, sort)) return Response.json({ error: "Tri invalide." }, { status: 400, headers });
  let merchant = "Carrefour";
  try {
    const preferredCarrefour = catalogueEnseigne() === "carrefour" ? carrefourConfig() : null;
    if (!preferredCarrefour && process.env.AUCHAN_SELLER_ID) merchant = "Auchan";
    const auchan = preferredCarrefour ? null : auchanConfig();
    if (auchan) {
      const page = Number(params.get("page") ?? 1);
      if (!Number.isInteger(page) || page < 1 || page > maxAuchanPage) {
        return Response.json({ error: "Page de recherche invalide." }, { status: 400, headers });
      }
      const result = keyword.length >= 2 ? await searchAuchan(auchan, keyword, page, request.signal, sort as ProductSort)
        : { products: [], nextPage: null };
      return Response.json({
        source: "auchan", store: auchan.store, service: "LAD", ...result,
      }, { headers });
    }
    merchant = "Carrefour";
    const config = preferredCarrefour ?? carrefourConfig();
    if (!config) return Response.json({ source: "demo", products: [] }, { headers });
    return Response.json({
      source: "carrefour", store: config.storeName, service: config.serviceType,
      products: keyword.length >= 2 ? await searchCarrefour(config, keyword) : [],
    }, { headers });
  } catch (error) {
    if (error instanceof AuchanVerificationError) {
      return Response.json(error.verification, { status: 409, headers });
    }
    const message = error instanceof AuchanSessionError
      ? error.message || "Impossible de reconnecter Auchan. Vérifie les identifiants dans Administration › Enseignes."
      : `Le catalogue ${merchant} est indisponible.`;
    return Response.json({ error: message }, { status: 503, headers });
  }
}

const verification = z.object({ id: z.uuid(), code: z.string().regex(/^\d{6}$/) });

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Requête invalide." }, { status: 400, headers });
  }
  if (Number(request.headers.get("content-length")) > 256) return new Response(null, { status: 413, headers });
  const raw = await request.text();
  if (raw.length > 256) return new Response(null, { status: 413, headers });
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return Response.json({ error: "Code invalide." }, { status: 400, headers }); }
  const parsed = verification.safeParse(input);
  if (!parsed.success) return Response.json({ error: "Saisis un code à six chiffres." }, { status: 400, headers });
  const result = await submitAuchanCode(parsed.data.id, parsed.data.code);
  if (typeof result === "object") return Response.json(result, { status: 409, headers });
  if (result === "connected") return Response.json({ status: "connected" }, { headers });
  if (result === "checking") return Response.json({ error: "Vérification en cours." }, { status: 409, headers });
  const error = result === "expired" ? "La vérification a expiré. Relance la recherche pour te reconnecter."
    : result === "store_mismatch" ? "Auchan est connecté, mais la livraison depuis le magasin configuré n’a pas été confirmée."
    : "La connexion Auchan n’a pas abouti. Relance la recherche pour réessayer.";
  return Response.json({ error, status: "closed" }, { status: 410, headers });
}
