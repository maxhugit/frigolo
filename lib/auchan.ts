import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { load } from "cheerio";
import type { AuchanVerification, ProductListing } from "./catalogue";
import { startAuchanLogin } from "./auchan-session";

const origin = "https://www.auchan.fr";
export const maxAuchanPage = 1000;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function auchanConfig() {
  const { AUCHAN_SELLER_ID: sellerId, AUCHAN_SESSION_DIR: sessionDir, AUCHAN_SEED_COOKIE_FILE: seedFile,
    AUCHAN_CREDENTIALS_FILE: credentialsFile, AUCHAN_STORE_NAME: store } = process.env;
  if (!sellerId) return null;
  if (!uuid.test(sellerId) || !sessionDir) throw Error("Configuration Auchan incomplète.");
  return { sellerId, sessionDir, seedFile, credentialsFile, store: store?.trim() || "Auchan Épagny" };
}

type Config = NonNullable<ReturnType<typeof auchanConfig>>;
export class AuchanSessionError extends Error {}
export class AuchanVerificationError extends Error {
  constructor(public readonly verification: AuchanVerification) { super(); }
}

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
    const offerSeller = offer.attr("data-seller-id");
    const name = article.find(".product-thumbnail__description").first().text().replace(/\s+/g, " ").trim();
    if (!productId || !uuid.test(productId) || !name) return;
    const delivery = article.find(".delivery-promise").first().text().replace(/\s+/g, " ").trim();
    if (online && (!offerId || !uuid.test(offerId) || /indisponible|non livr/i.test(delivery))) return;
    const seller = article.find(".product-thumbnail__marketplace-label-link, .product-thumbnail__seller-label .bolder")
      .first().text().replace(/\s+/g, " ").trim();
    const price = article.find(".product-thumbnail__price").first();
    const displayedPrice = price.find(".product-price").first().text().replace(/\s/g, "").match(/^(\d+)[,.](\d{2})€/);
    const amount = price.find('meta[itemprop="price"]').attr("content");
    const currency = price.find('meta[itemprop="priceCurrency"]').attr("content");
    const cents = displayedPrice ? Number(displayedPrice[1]) * 100 + Number(displayedPrice[2])
      : currency === "EUR" && amount && /^\d+(?:\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : null;
    const format = article.find(".product-attribute").first().text().replace(/\s+/g, " ").trim();
    const unitPrice = article.find(".product-thumbnail__price").text().match(/\d+[,.]\d{2}\s*€\s*\/\s*(?:kg|l)\b/i)?.[0];
    const picture = article.find(".product-thumbnail__picture").first();
    const imageElement = picture.find("img").first();
    const responsiveImage = picture.find("source").first();
    const image = [
      picture.find('meta[itemprop="image"]').attr("content"),
      imageElement.attr("data-src"), imageElement.attr("src"),
      ...[imageElement, responsiveImage].flatMap(element => ["data-srcset", "srcset"]
        .map(attribute => element.attr(attribute)?.trim().split(/[\s,]/, 1)[0])),
    ].map(productImage).find(Boolean);
    const id = online && offerId ? "auchan-online-" + offerId.toLowerCase() : "auchan-" + productId.toLowerCase();
    const auchanOffer = offerId && uuid.test(offerId) && offerSeller && uuid.test(offerSeller)
      ? { productId, offerId, sellerId: offerSeller, sellerType: online ? "ONLINE" as const : "GROCERY" as const }
      : undefined;
    products.set(id, { id, name: name.slice(0, 100), format: (format || "Format non renseigné").slice(0, 60), units: 1,
      cents: cents != null && cents <= 100_000 ? cents : null,
      unitPrice: unitPrice?.replace(/\s+/g, " "),
      image,
      auchanOffer,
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

async function get(url: URL, cookie: string, accept: string, signal = AbortSignal.timeout(8000), ajax = true) {
  return fetch(url, { headers: { Cookie: cookie, Accept: accept, ...(ajax ? { "X-Requested-With": "XMLHttpRequest" } : {}) },
    redirect: "manual", cache: "no-store", signal });
}

async function searchPage(url: URL, cookie: string, signal: AbortSignal) {
  const redirectStatus = [301, 302, 307, 308];
  const ajax = await get(url, cookie, "text/html", signal);
  if (!redirectStatus.includes(ajax.status)) {
    if (!ajax.ok || !ajax.headers.get("content-type")?.includes("text/html")) {
      await ajax.body?.cancel();
      throw Error("Recherche Auchan indisponible.");
    }
    const html = await ajax.text();
    if (html.trim()) return html;
  } else {
    await ajax.body?.cancel();
  }

  // Some keywords lead to a category and the partial response has an empty body.
  const page = url.searchParams.get("page");
  let destination = url;
  for (let redirects = 0; redirects < 4; redirects++) {
    const response = await get(destination, cookie, "text/html", signal, false);
    if (response.ok && response.headers.get("content-type")?.includes("text/html")) return response.text();
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!redirectStatus.includes(response.status) || !location) break;
    const next = new URL(location, destination);
    if (next.origin !== origin || next.username || next.password || !/^\/(?:[\w%-]+\/)*ca-n\d+\/?$/i.test(next.pathname)) break;
    if (page) next.searchParams.set("page", page);
    destination = next;
  }
  throw Error("Recherche Auchan indisponible.");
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
  const result = await startAuchanLogin();
  if (typeof result === "object") throw new AuchanVerificationError(result);
  if (result === "store_mismatch") throw new AuchanSessionError("Auchan est connecté, mais la livraison depuis le magasin configuré n’a pas été confirmée.");
  if (result !== "connected") throw new AuchanSessionError();
  const cookie = await cookieFrom(join(config.sessionDir, "session.cookie"));
  if (!cookie || !await authenticated(cookie)) throw new AuchanSessionError();
  return cookie;
}

export async function auchanSession(config: Config) {
  const saved = await cookieFrom(join(config.sessionDir, "session.cookie")) ?? await cookieFrom(config.seedFile);
  return saved && await authenticated(saved) ? saved : await renew(config);
}

export async function searchAuchan(config: Config, keyword: string, firstPage: number, signal: AbortSignal) {
  const cookie = await auchanSession(config);
  const url = new URL("/recherche", origin);
  url.searchParams.set("text", keyword);
  const searchSignal = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  const products = new Map<string, ProductListing>();
  const lastPage = Math.min(firstPage + 3, maxAuchanPage);
  for (let page = firstPage; page <= lastPage; page++) {
    if (page > 1) url.searchParams.set("page", String(page));
    try {
      const result = parseAuchanPage(await searchPage(url, cookie, searchSignal), config.sellerId);
      for (const product of result.products) products.set(product.id, product);
      if (!result.hasNextPage || page === maxAuchanPage) return { products: [...products.values()], nextPage: null };
    } catch (error) {
      if (page === firstPage) throw error;
      return { products: [...products.values()], nextPage: page };
    }
  }
  return { products: [...products.values()], nextPage: lastPage + 1 };
}
