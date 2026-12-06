import { auchanConfig, AuchanSessionError, maxAuchanPage, searchAuchan } from "@/lib/auchan";
import { carrefourConfig, searchCarrefour } from "@/lib/carrefour";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const keyword = (params.get("q") ?? "").trim();
  if (keyword.length > 100) return Response.json({ error: "Recherche trop longue." }, { status: 400, headers });
  let merchant = "Carrefour";
  try {
    if (process.env.AUCHAN_SELLER_ID) merchant = "Auchan";
    const auchan = auchanConfig();
    if (auchan) {
      const page = Number(params.get("page") ?? 1);
      if (!Number.isInteger(page) || page < 1 || page > maxAuchanPage) {
        return Response.json({ error: "Page de recherche invalide." }, { status: 400, headers });
      }
      const result = keyword.length >= 2 ? await searchAuchan(auchan, keyword, page, request.signal)
        : { products: [], nextPage: null };
      return Response.json({
        source: "auchan", store: auchan.store, service: "LAD", ...result,
      }, { headers });
    }
    const config = carrefourConfig();
    if (!config) return Response.json({ source: "demo", products: [] }, { headers });
    return Response.json({
      source: "carrefour", store: config.storeName, service: config.serviceType,
      products: keyword.length >= 2 ? await searchCarrefour(config, keyword) : [],
    }, { headers });
  } catch (error) {
    const message = error instanceof AuchanSessionError
      ? "La session Auchan doit être reconnectée sur Unraid."
      : `Le catalogue ${merchant} est indisponible.`;
    return Response.json({ error: message }, { status: 503, headers });
  }
}
