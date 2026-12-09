import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { ProductListing } from "./catalogue";
import { readCarrefourSettings } from "./retailer-settings";

const articleSchema = z.object({
  gtin: z.string().regex(/^\d{8,14}$/),
  label: z.string().trim().min(1),
  packaging: z.string().nullish(),
  format: z.string().nullish(),
  price: z.number().nonnegative().finite().nullish(),
  discounted_price: z.number().nonnegative().finite().nullish(),
  image: z.string().nullish(),
});
const replySchema = z.object({
  structuredContent: z.object({ products: z.array(z.unknown()) }),
  _meta: z.object({ products: z.array(z.unknown()).optional() }).optional(),
});
const pictureSchema = z.object({
  gtin: z.string(),
  image: z.string().nullish(),
  pictures: z.array(z.union([z.string(), z.object({ url: z.string() })])).optional(),
});
const protocol = "2025-03-26";

export function carrefourConfig() {
  const { CARREFOUR_MCP_URL, CARREFOUR_FACILITY_SERVICE_ID, CARREFOUR_SERVICE_TYPE, CARREFOUR_STORE_NAME, CARREFOUR_MCP_TOKEN_FILE } = process.env;
  const saved = readCarrefourSettings();
  if (saved && "disabled" in saved) return null;
  if (saved) {
    const installedUrl = CARREFOUR_MCP_URL ? URL.parse(CARREFOUR_MCP_URL)?.href : undefined;
    return { ...saved, url: new URL(saved.url),
      tokenFile: saved.url === installedUrl ? CARREFOUR_MCP_TOKEN_FILE : undefined };
  }
  if (!CARREFOUR_MCP_URL && !CARREFOUR_FACILITY_SERVICE_ID) return null;
  try {
    const url = new URL(CARREFOUR_MCP_URL ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        !(url.hostname === "carrefour.fr" || url.hostname.endsWith(".carrefour.fr")) ||
        !CARREFOUR_FACILITY_SERVICE_ID || !/^[a-z0-9-]{1,60}$/i.test(CARREFOUR_FACILITY_SERVICE_ID) ||
        (CARREFOUR_SERVICE_TYPE !== "LAD" && CARREFOUR_SERVICE_TYPE !== "DRIVE") || !CARREFOUR_STORE_NAME?.trim()) {
      throw Error();
    }
    return {
      url, facilityId: CARREFOUR_FACILITY_SERVICE_ID, serviceType: CARREFOUR_SERVICE_TYPE,
      storeName: CARREFOUR_STORE_NAME.trim(), tokenFile: CARREFOUR_MCP_TOKEN_FILE, token: undefined,
    };
  } catch {
    throw Error("Configuration Carrefour incomplète.");
  }
}

function pictureUrl(source?: string | null) {
  if (!source) return undefined;
  try {
    const url = new URL(source);
    if (url.protocol === "https:" && !url.username && !url.password &&
        (url.hostname === "carrefour.fr" || url.hostname.endsWith(".carrefour.fr"))) return url.href;
  } catch {}
}

export function parseCarrefourProducts(response: unknown): ProductListing[] {
  const result = replySchema.parse(response);
  const pictures = new Map<string, string>();
  for (const raw of result._meta?.products ?? []) {
    const item = pictureSchema.safeParse(raw);
    if (!item.success) continue;
    const { gtin, image, pictures: files } = item.data;
    const file = files?.[0];
    const url = pictureUrl(image) ?? pictureUrl(typeof file === "string" ? file : file?.url);
    if (url) pictures.set(gtin, url);
  }

  const products = new Map<string, ProductListing>();
  for (const raw of result.structuredContent.products) {
    const item = articleSchema.safeParse(raw);
    if (!item.success) continue;
    const { gtin, label, packaging, format, price, discounted_price, image } = item.data;
    const amount = discounted_price ?? price;
    const cents = amount == null ? null : Math.round(amount * 100);
    const id = "carrefour-" + gtin;
    products.set(id, {
      id, units: 1, name: label.slice(0, 120), format: (packaging?.trim() || format?.trim() || "Format non renseigné").slice(0, 60),
      cents: cents != null && cents <= 100_000 ? cents : null, image: pictureUrl(image) ?? pictures.get(gtin),
    });
  }
  if (!products.size && result.structuredContent.products.length) throw Error("Réponse Carrefour non reconnue.");
  return [...products.values()];
}

export async function searchCarrefour(config: NonNullable<ReturnType<typeof carrefourConfig>>, keyword: string) {
  const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json, text/event-stream" });
  if (config.token) headers.set("Authorization", "Bearer " + config.token);
  else if (config.tokenFile) {
    const token = (await readFile(config.tokenFile, "utf8")).trim();
    if (!token) throw Error("Identifiant Carrefour manquant.");
    headers.set("Authorization", "Bearer " + token);
  }
  const signal = AbortSignal.timeout(10000);
  async function send(method: string, params: unknown, id?: number) {
    const response = await fetch(config.url, {
      method: "POST", headers, signal, redirect: "error", cache: "no-store",
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    if (!response.ok) throw Error("Accès Carrefour indisponible.");
    const session = response.headers.get("mcp-session-id");
    if (session) headers.set("Mcp-Session-Id", session);
    if (id === undefined) { await response.body?.cancel(); return undefined; }
    const raw = await response.text();
    const messages = response.headers.get("content-type")?.includes("text/event-stream")
      ? raw.split(/\r?\n\r?\n/).map(event => event.split(/\r?\n/).filter(line => line.startsWith("data:"))
        .map(line => line.slice(5).trimStart()).join("\n")).filter(Boolean)
      : [raw];
    for (const message of messages) {
      const rpc = z.object({ id: z.number().optional(), result: z.unknown().optional(), error: z.unknown().optional() })
        .safeParse(JSON.parse(message));
      if (!rpc.success || rpc.data.id !== id) continue;
      if (rpc.data.error || rpc.data.result === undefined) break;
      return rpc.data.result;
    }
    throw Error("Réponse Carrefour non reconnue.");
  }
  const init = z.object({ protocolVersion: z.string() }).parse(await send("initialize", {
    protocolVersion: protocol, clientInfo: { name: "Frigolo", version: "0.1.0" }, capabilities: {},
  }, 1));
  headers.set("MCP-Protocol-Version", init.protocolVersion);
  await send("notifications/initialized", {}, undefined);
  const result = await send("tools/call", {
    name: "search_products", arguments: {
      keyword, limit: 10, facility_service_id: config.facilityId, service_type: config.serviceType,
    },
  }, 2);
  return parseCarrefourProducts(result);
}
