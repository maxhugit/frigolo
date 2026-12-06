import { savedAuchanStatus } from "@/lib/auchan";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    return Response.json({ status: await savedAuchanStatus() }, { headers });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers });
  }
}
