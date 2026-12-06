import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { basketSchema, emptyBasket, type Versioned } from "@/lib/domain";

export const runtime = "nodejs";

const monday = z.iso.date().refine(week => new Date(week + "T00:00:00Z").getUTCDay() === 1);
const updateSchema = z.object({ week: monday, revision: z.number().int().min(0), basket: basketSchema });
let database: DatabaseSync | undefined;

function db() {
  if (!database) {
    const dir = resolve(/* turbopackIgnore: true */ process.env.FRIGOLO_DATA_DIR || "data");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    database = new DatabaseSync(resolve(dir, "frigolo.sqlite"));
    database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS baskets (
        week TEXT PRIMARY KEY, revision INTEGER NOT NULL, content TEXT NOT NULL
      );
    `);
  }
  return database;
}

function read(week: string): Versioned {
  const row = db().prepare("SELECT content, revision FROM baskets WHERE week = ?").get(week);
  return row ? { basket: basketSchema.parse(JSON.parse(String(row.content))), revision: Number(row.revision) }
    : { basket: emptyBasket(), revision: 0 };
}

export function GET(request: Request) {
  const week = monday.safeParse(new URL(request.url).searchParams.get("week"));
  if (!week.success) return Response.json({ error: "Choisis le lundi de la semaine." }, { status: 400 });
  return Response.json(read(week.data), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  if (Number(request.headers.get("content-length")) > 130000) return new Response(null, { status: 413 });
  const raw = await request.text();
  if (raw.length > 130000) return new Response(null, { status: 413 });
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return Response.json({ error: "Panier invalide." }, { status: 400 }); }
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return Response.json({ error: "Panier invalide." }, { status: 400 });
  const { week, revision, basket } = parsed.data;
  if (basket.validated && !basket.meals.length && !basket.products.length) {
    return Response.json({ error: "Le panier est vide." }, { status: 400 });
  }
  const content = JSON.stringify(basket);
  const result = revision === 0
    ? db().prepare("INSERT OR IGNORE INTO baskets VALUES (?, 1, ?)").run(week, content)
    : db().prepare("UPDATE baskets SET revision = revision + 1, content = ? WHERE week = ? AND revision = ?").run(content, week, revision);
  if (!result.changes) return Response.json(read(week), { status: 409 });
  return Response.json({ basket, revision: revision + 1 });
}
