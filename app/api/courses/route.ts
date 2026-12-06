import { z } from "zod";
import { db } from "@/lib/database";
import { basketSchema, productIdentity, productSchema, type OrderHistoryEntry, type Product, type ShoppingHistory } from "@/lib/domain";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const pageSize = 20;
const favoriteUpdate = z.object({ product: productSchema, favorite: z.boolean() });

function favorites() {
  const rows = db().prepare("SELECT content FROM favorite_products ORDER BY rowid").all();
  return rows.map(row => productSchema.parse(JSON.parse(String(row.content))));
}

export function GET(request: Request) {
  const offset = Number(new URL(request.url).searchParams.get("offset") ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) return Response.json({ error: "Page invalide." }, { status: 400, headers });
  const rows = db().prepare("SELECT week, content FROM baskets WHERE json_array_length(content, '$.purchases') > 0").all();
  const orders: OrderHistoryEntry[] = rows.flatMap(row =>
    basketSchema.parse(JSON.parse(String(row.content))).purchases.map(purchase => ({ ...purchase, week: String(row.week) })));
  orders.sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || b.id.localeCompare(a.id));
  const purchased = new Map<string, Product>();
  for (const order of orders) {
    for (const product of [...order.products, ...order.ingredientProducts.map(item => item.product)]) {
      const key = productIdentity(product);
      if (!purchased.has(key)) purchased.set(key, product);
    }
  }
  const next = offset + pageSize;
  const result: ShoppingHistory = {
    favorites: favorites(), purchased: [...purchased.values()], orders: orders.slice(offset, next),
    nextOffset: next < orders.length ? next : null,
  };
  return Response.json(result, { headers });
}

export async function PUT(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Requête invalide." }, { status: 400, headers });
  }
  if (Number(request.headers.get("content-length")) > 4096) return new Response(null, { status: 413, headers });
  const raw = await request.text();
  if (raw.length > 4096) return new Response(null, { status: 413, headers });
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return Response.json({ error: "Produit invalide." }, { status: 400, headers }); }
  const parsed = favoriteUpdate.safeParse(input);
  if (!parsed.success) return Response.json({ error: "Produit invalide." }, { status: 400, headers });
  const { product, favorite } = parsed.data;
  const key = productIdentity(product);
  if (favorite) {
    db().prepare("INSERT INTO favorite_products (key, content) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET content = excluded.content")
      .run(key, JSON.stringify({ ...product, units: 1 }));
  } else {
    db().prepare("DELETE FROM favorite_products WHERE key = ?").run(key);
  }
  return Response.json({ favorites: favorites() }, { headers });
}
