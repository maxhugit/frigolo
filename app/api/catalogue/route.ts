import { auchanConfig, AuchanSessionError, searchAuchan } from "@/lib/auchan";
import { carrefourConfig, searchCarrefour } from "@/lib/carrefour";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const keyword = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (keyword.length > 100) return Response.json({ error: "Recherche trop longue." }, { status: 400, headers });
  let merchant = "Carrefour";
  try {
    if (process.env.AUCHAN_SELLER_ID) merchant = "Auchan";
    const auchan = auchanConfig();
    if (auchan) {
      return Response.json({
        source: "auchan", store: auchan.store, service: "LAD",
        products: keyword.length >= 2 ? await searchAuchan(auchan, keyword) : [],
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
