import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { join } from "node:path";
import { load } from "cheerio";
import type { ProductListing } from "./catalogue";

const origin = "https://www.auchan.fr";
export const maxAuchanPage = 1000;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const runFile = promisify(execFile);

export function auchanConfig() {
  const { AUCHAN_SELLER_ID: sellerId, AUCHAN_SESSION_DIR: sessionDir, AUCHAN_SEED_COOKIE_FILE: seedFile,
    AUCHAN_CREDENTIALS_FILE: credentialsFile, AUCHAN_STORE_NAME: store } = process.env;
  if (!sellerId) return null;
  if (!uuid.test(sellerId) || !sessionDir) throw Error("Configuration Auchan incomplète.");
  return { sellerId, sessionDir, seedFile, credentialsFile, store: store?.trim() || "Auchan Épagny" };
}

type Config = NonNullable<ReturnType<typeof auchanConfig>>;
export class AuchanSessionError extends Error {}

function productImage(source?: string) {
  if (!source) return undefined;
  try {
    const url = new URL(source);
    if (url.origin !== "https://cdn.auchan.fr" || url.username || url.password || !url.pathname.startsWith("/media/")) return;
    url.search = new URLSearchParams({ width: "340", height: "340", fit: "pad", format: "webp" }).toString();
    return url.href;
  } catch {}
}

export function parseAuchanPage(html: string, sellerId: string) {
  const $ = load(html);
  const products = new Map<string, ProductListing>();
  $("article.product-thumbnail").each((_, card) => {
    const article = $(card);
    const offer = article.find(".quantity-selector[data-product-id]").first();
    if (offer.attr("data-delivery-channel") !== "SHIPPING" || offer.attr("data-disable-button") === "true" ||
      offer.hasClass("disabled")) return;
    const online = offer.attr("data-seller-type") === "ONLINE";
    const local = offer.attr("data-seller-type") === "GROCERY" && offer.attr("data-seller-id") === sellerId;
    if (!local && !online) return;
    const productId = offer.attr("data-product-id");
    const offerId = offer.attr("data-offer-id");
    const name = article.find(".product-thumbnail__description").first().text().replace(/\s+/g, " ").trim();
    if (!productId || !uuid.test(productId) || !name) return;
    const delivery = article.find(".delivery-promise").first().text().replace(/\s+/g, " ").trim();
    if (online && (!offerId || !uuid.test(offerId) || /indisponible|non livr/i.test(delivery))) return;
    const seller = article.find(".product-thumbnail__marketplace-label-link, .product-thumbnail__seller-label .bolder")
      .first().text().replace(/\s+/g, " ").trim();
    const price = article.find(".product-price").first().text().replace(/\s/g, "").match(/^(\d+)[,.](\d{2})€/);
    const cents = price ? Number(price[1]) * 100 + Number(price[2]) : null;
    const format = article.find(".product-attribute").first().text().replace(/\s+/g, " ").trim();
    const unitPrice = article.find(".product-thumbnail__price").text().match(/\d+[,.]\d{2}\s*€\s*\/\s*(?:kg|l)\b/i)?.[0];
    const id = online && offerId ? "auchan-online-" + offerId.toLowerCase() : "auchan-" + productId.toLowerCase();
    products.set(id, { id, name: name.slice(0, 100), format: (format || "Format non renseigné").slice(0, 60), units: 1,
      cents: cents != null && cents <= 100_000 ? cents : null,
      unitPrice: unitPrice?.replace(/\s+/g, " "),
      image: productImage(article.find(".product-thumbnail__picture img[data-src]").first().attr("data-src")),
      ...(online ? { auchanShipping: { seller: seller.slice(0, 100) || undefined, delivery: delivery.slice(0, 100) || undefined } } : {}),
    });
  });
  return {
    products: [...products.values()],
    hasNextPage: $('nav.pagination-main__container[data-last-page="false"]').length > 0,
  };
}

async function cookieFrom(path: string | undefined) {
  if (!path) return;
  let cookie;
  try { cookie = (await readFile(path, "utf8")).trim().replace(/^cookie:\s*/i, ""); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (cookie.length > 32768 || !cookie.includes("=") || /[\r\n\x00]/.test(cookie)) throw new AuchanSessionError();
  return cookie;
}

let confirmed: { cookie: string; until: number } | undefined;
let renewal: Promise<string> | undefined;
let nextRenewal = 0;

async function get(url: URL, cookie: string, accept: string, signal = AbortSignal.timeout(8000)) {
  return fetch(url, { headers: { Cookie: cookie, Accept: accept, "X-Requested-With": "XMLHttpRequest" },
    redirect: "manual", cache: "no-store", signal });
}

async function authenticated(cookie: string) {
  if (confirmed?.cookie === cookie && Date.now() < confirmed.until) return true;
  const response = await get(new URL("/client/accueil", origin), cookie, "text/html");
  if (response.status === 403 || response.status === 429) throw Error("Accès Auchan indisponible.");
  const ok = response.ok && /class="[^"]*\bicon-account\b[^"]*\bisLogged\b/.test(await response.text());
  if (!response.ok) await response.body?.cancel();
  if (ok) confirmed = { cookie, until: Date.now() + 5 * 60_000 };
  return ok;
}

async function renew(config: Config) {
  if (!config.credentialsFile) throw new AuchanSessionError();
  if (renewal) return renewal;
  if (Date.now() < nextRenewal) throw new AuchanSessionError();
  nextRenewal = Date.now() + 15 * 60_000;
  renewal = (async () => {
    try {
      await runFile(process.execPath, [join(process.cwd(), "scripts/auchan-login.mjs")], {
        timeout: 43_000, maxBuffer: 1024,
      });
    } catch { throw new AuchanSessionError(); }
    const cookie = await cookieFrom(join(config.sessionDir, "session.cookie"));
    if (!cookie || !await authenticated(cookie)) throw new AuchanSessionError();
    return cookie;
  })().finally(() => { renewal = undefined; });
  return renewal;
}

export async function searchAuchan(config: Config, keyword: string, firstPage: number, signal: AbortSignal) {
  const saved = await cookieFrom(join(config.sessionDir, "session.cookie")) ?? await cookieFrom(config.seedFile);
  const cookie = saved && await authenticated(saved) ? saved : await renew(config);
  const url = new URL("/recherche", origin);
  url.searchParams.set("text", keyword);
  const searchSignal = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  const products = new Map<string, ProductListing>();
  const lastPage = Math.min(firstPage + 3, maxAuchanPage);
  for (let page = firstPage; page <= lastPage; page++) {
    if (page > 1) url.searchParams.set("page", String(page));
    try {
      const response = await get(url, cookie, "text/html", searchSignal);
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) {
        await response.body?.cancel();
        throw Error("Recherche Auchan indisponible.");
      }
      const result = parseAuchanPage(await response.text(), config.sellerId);
      for (const product of result.products) products.set(product.id, product);
      if (!result.hasNextPage || page === maxAuchanPage) return { products: [...products.values()], nextPage: null };
      if (products.size >= 24) return { products: [...products.values()], nextPage: page + 1 };
    } catch (error) {
      if (page === firstPage) throw error;
      return { products: [...products.values()], nextPage: page };
    }
  }
  return { products: [...products.values()], nextPage: lastPage + 1 };
}
