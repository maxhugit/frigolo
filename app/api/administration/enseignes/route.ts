import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { catalogueEnseigne, catalogueEnseignes, setCatalogueEnseigne } from "@/lib/application-settings";
import { managedAuchanSessionDir } from "@/lib/auchan";
import { auchanLoginInProgress, resetAuchanLoginDelay } from "@/lib/auchan-session";
import { carrefourConfig } from "@/lib/carrefour";
import { auchanCredentials, carrefourCredentials, readAuchanSettings, saveAuchanSettings, saveCarrefourSettings } from "@/lib/retailer-settings";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const change = z.discriminatedUnion("enseigne", [
  z.strictObject({ enseigne: z.literal("auchan"), credentials: auchanCredentials.nullable() }),
  z.strictObject({ enseigne: z.literal("carrefour"), credentials: carrefourCredentials.nullable() }),
  z.strictObject({ enseigne: z.literal("catalogue"), choice: catalogueEnseignes }),
]);

function currentCarrefour() {
  try { return carrefourConfig(); } catch { return null; }
}

function state() {
  const savedAuchan = readAuchanSettings();
  const managedAuchan = savedAuchan && !("disabled" in savedAuchan) ? savedAuchan : null;
  const { AUCHAN_CREDENTIALS_FILE, AUCHAN_SEED_COOKIE_FILE, AUCHAN_SESSION_DIR, AUCHAN_SELLER_ID, AUCHAN_STORE_NAME } = process.env;
  const auchanStore = AUCHAN_SELLER_ID && AUCHAN_SESSION_DIR ? AUCHAN_STORE_NAME?.trim() || "Auchan Épagny" : null;
  const legacyAuchan = !savedAuchan && [AUCHAN_CREDENTIALS_FILE, AUCHAN_SEED_COOKIE_FILE,
    AUCHAN_SESSION_DIR && join(AUCHAN_SESSION_DIR, "session.cookie")]
    .some(path => Boolean(path && existsSync(path)));
  const carrefour = currentCarrefour();
  return {
    auchan: { store: auchanStore, saved: Boolean(managedAuchan || legacyAuchan), email: managedAuchan?.email ?? "" },
    carrefour: carrefour ? {
      url: carrefour.url.href, facilityId: carrefour.facilityId, serviceType: carrefour.serviceType,
      storeName: carrefour.storeName, hasToken: Boolean(carrefour.token || carrefour.tokenFile),
    } : null,
    catalogue: catalogueEnseigne() ?? "auchan",
  };
}

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status, headers });
}

export function GET() {
  try { return Response.json(state(), { headers }); }
  catch { return error("Impossible de lire la configuration des enseignes.", 500); }
}

export async function PUT(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      site === "cross-site" || site === "same-site") return error("Requête invalide.");
  if (Number(request.headers.get("content-length")) > 8192) return error("Identifiants trop longs.", 413);
  const raw = await request.text();
  if (raw.length > 8192) return error("Identifiants trop longs.", 413);
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return error("Requête invalide."); }
  const parsed = change.safeParse(input);
  if (!parsed.success) return error("Vérifie les champs renseignés.");
  const { data } = parsed;
  try {
    if (data.enseigne === "auchan") {
      if (auchanLoginInProgress()) return error("La connexion Auchan est en cours. Termine-la avant de modifier les identifiants.", 409);
      const directory = process.env.AUCHAN_SESSION_DIR;
      if (directory) {
        const session = managedAuchanSessionDir(directory);
        rmSync(join(session, "session.cookie"), { force: true });
        rmSync(join(session, "browser.json"), { force: true });
      }
      saveAuchanSettings(data.credentials);
      resetAuchanLoginDelay();
    } else if (data.enseigne === "carrefour") {
      const credentials = data.credentials;
      if (credentials) {
        const url = new URL(credentials.url).href;
        const previous = currentCarrefour();
        const token = credentials.token ?? (previous?.url.href === url ? previous.token : undefined);
        saveCarrefourSettings({ ...credentials, url, token });
      } else saveCarrefourSettings(null);
    } else setCatalogueEnseigne(data.choice);
    return Response.json(state(), { headers });
  } catch { return error("Impossible d’enregistrer la configuration de cette enseigne.", 500); }
}
