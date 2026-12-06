import { carrefourConfig, searchCarrefour } from "@/lib/carrefour";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const keyword = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (keyword.length > 100) return Response.json({ error: "Recherche trop longue." }, { status: 400, headers });
  try {
    const config = carrefourConfig();
    if (!config) return Response.json({ source: "demo", products: [] }, { headers });
    return Response.json({
      source: "carrefour", store: config.storeName, service: config.serviceType,
      products: keyword.length >= 2 ? await searchCarrefour(config, keyword) : [],
    }, { headers });
  } catch {
    return Response.json({ error: "Le catalogue Carrefour est indisponible." }, { status: 503, headers });
  }
}
