import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { load } from "cheerio";
import { compareProducts, productSortValue, type AuchanVerification, type ProductListing, type ProductSort } from "./catalogue";
import { startAuchanLogin } from "./auchan-session";
import { auchanProductPath, type Product } from "./domain";
import { readPackContents } from "./pack-contents";
import { auchanCredentialsFile, readAuchanSettings } from "./retailer-settings";

const origin = "https://www.auchan.fr";
export const maxAuchanPage = 1000;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function auchanConfig() {
  const { AUCHAN_SELLER_ID: sellerId, AUCHAN_SESSION_DIR: sessionDir, AUCHAN_SEED_COOKIE_FILE: seedFile,
    AUCHAN_CREDENTIALS_FILE: credentialsFile, AUCHAN_STORE_NAME: store } = process.env;
  if (!sellerId) return null;
  if (!uuid.test(sellerId) || !sessionDir) throw Error("Configuration Auchan incomplète.");
  const saved = readAuchanSettings();
  if (saved && "disabled" in saved) return null;
  if (saved) return { sellerId, sessionDir: managedAuchanSessionDir(sessionDir), seedFile: undefined,
    credentialsFile: auchanCredentialsFile(), store: store?.trim() || "Auchan Épagny" };
  return { sellerId, sessionDir, seedFile, credentialsFile, store: store?.trim() || "Auchan Épagny" };
}

export function managedAuchanSessionDir(sessionDir: string) {
  return join(sessionDir, "administration");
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

function unitPriceFromFormat(cents: number | null, format: string) {
  const parsed = format.match(/^(?:(\d+)\s*[x×]\s*)?(\d+(?:[,.]\d+)?)\s*(kg|g|l|cl|ml)$/i);
  if (cents === null || !parsed) return;
  const quantity = Number(parsed[1] ?? 1) * Number(parsed[2].replace(",", "."));
  if (quantity <= 0) return;
  const unit = parsed[3].toLowerCase();
  const scale = unit === "cl" ? 100 : unit === "g" || unit === "ml" ? 1000 : 1;
  const amount = (cents * scale / (100 * quantity)).toFixed(2).replace(".", ",");
  return `${amount} €/${unit === "kg" || unit === "g" ? "kg" : "L"}`;
}

function priceCents(display: string, amount?: string, currency?: string) {
  const parsed = display.replace(/\s/g, "").match(/^(\d+)[,.](\d{2})€/);
  const cents = parsed ? Number(parsed[1]) * 100 + Number(parsed[2])
    : currency === "EUR" && amount && /^\d+(?:\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : null;
  return cents != null && cents <= 100_000 ? cents : null;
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
    const cents = priceCents(price.find(".product-price").first().text(),
      price.find('meta[itemprop="price"]').attr("content"), price.find('meta[itemprop="priceCurrency"]').attr("content"));
    const attributes = article.find(".product-attribute")
      .toArray().map(element => $(element).text().replace(/\s+/g, " ").trim()).filter(Boolean);
    const format = attributes[0] ?? "";
    const packContents = readPackContents(...attributes, name);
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
    const path = article.find("a[href]").toArray().map(link => $(link).attr("href"))
      .find(href => href && href.length <= 250 && auchanProductPath.test(href));
    const auchanOffer = offerId && uuid.test(offerId) && offerSeller && uuid.test(offerSeller)
      ? { productId, offerId, sellerId: offerSeller, sellerType: online ? "ONLINE" as const : "GROCERY" as const, path }
      : undefined;
    products.set(id, { id, name: name.slice(0, 100), format: (format || "Format non renseigné").slice(0, 60), units: 1,
      cents,
      unitPrice: unitPrice?.replace(/\s+/g, " ") ?? unitPriceFromFormat(cents, format),
      image,
      packContents,
      auchanOffer,
      ...(online ? { auchanShipping: { seller: seller.slice(0, 100) || undefined, delivery: delivery.slice(0, 100) || undefined } } : {}),
    });
  });
  return {
    products: [...products.values()],
    hasNextPage: $('nav.pagination-main__container[data-last-page="false"]').length > 0,
  };
}

export async function offerOnProductPage(product: Product, cookie: string, signal: AbortSignal) {
  const offer = product.auchanOffer;
  if (!offer?.path || !auchanProductPath.test(offer.path)) return null;
  const response = await get(new URL(offer.path, origin), cookie, "text/html", signal, false);
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel();
    return { available: false };
  }
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) {
    await response.body?.cancel();
    return null;
  }
  const $ = load(await response.text());
  const candidates = $(".quantity-selector[data-product-id]").filter((_, element) => {
    const item = $(element);
    return item.attr("data-product-id") === offer.productId && item.attr("data-offer-id") === offer.offerId &&
      item.attr("data-seller-id") === offer.sellerId && item.attr("data-seller-type") === offer.sellerType;
  });
  if (candidates.length === 0) return null;
  const available = candidates.toArray().some(element => {
    const item = $(element);
    return item.attr("data-delivery-channel") === "SHIPPING" && item.attr("data-disable-button") !== "true" && !item.hasClass("disabled");
  });
  const image = [product.image, $('meta[property="og:image"]').attr("content"),
    $('meta[itemprop="image"]').attr("content")].map(productImage).find(Boolean);
  const activeOffer = $('.offer-selector[data-current-offer-id]').filter((_, element) => $(element).attr("data-current-offer-id") === offer.offerId);
  const attributes = activeOffer.find(".offer-selector__attributes .product-attribute")
    .toArray().map(element => $(element).text());
  const packContents = activeOffer.length
    ? readPackContents(...attributes, $('meta[property="og:title"]').attr("content")) ?? product.packContents : product.packContents;
  const price = activeOffer.find(".offer-selector__price-container").first();
  const cents = priceCents(price.find(".product-price").first().text(),
    price.find('meta[itemprop="price"]').attr("content"), price.find('meta[itemprop="priceCurrency"]').attr("content"));
  return { available, image, packContents, cents };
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
  const sort = url.searchParams.get("sort");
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
    if (sort) next.searchParams.set("sort", sort);
    destination = next;
  }
  throw Error("Recherche Auchan indisponible.");
}

async function authenticated(cookie: string, verifyNow = false) {
  if (!verifyNow && confirmed?.cookie === cookie && Date.now() < confirmed.until) return true;
  const response = await get(new URL("/client/accueil", origin), cookie, "text/html");
  if (response.status === 403 || response.status === 429 || response.status >= 500) {
    await response.body?.cancel();
    throw Error("Accès Auchan indisponible.");
  }
  const ok = response.ok && /class="[^"]*\bicon-account\b[^"]*\bisLogged\b/.test(await response.text());
  if (!response.ok) await response.body?.cancel();
  if (ok) confirmed = { cookie, until: Date.now() + 5 * 60_000 };
  else if (confirmed?.cookie === cookie) confirmed = undefined;
  return ok;
}

async function renew(config: Config) {
  if (!config.credentialsFile) throw new AuchanSessionError();
  const result = await startAuchanLogin(config);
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

export async function savedAuchanStatus() {
  const config = auchanConfig();
  if (!config) return "unconfigured";
  try {
    const cookie = await cookieFrom(join(config.sessionDir, "session.cookie")) ?? await cookieFrom(config.seedFile);
    return cookie && await authenticated(cookie, true) ? "connected" : "expired";
  } catch (error) {
    if (error instanceof AuchanSessionError) return "expired";
    throw error;
  }
}

const merchantSort = { price_asc: "asc_price_pos", price_desc: "desc_price_pos", unit_price: "asc_unitprice_pos" } as const;
export async function searchAuchan(config: Config, keyword: string, firstPage: number, signal: AbortSignal, sort?: ProductSort) {
  const cookie = await auchanSession(config);
  const url = new URL("/recherche", origin);
  url.searchParams.set("text", keyword);
  const nativeSort = sort === "price_asc" || sort === "price_desc" || sort === "unit_price" ? merchantSort[sort] : null;
  if (nativeSort) url.searchParams.set("sort", nativeSort);
  const searchSignal = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  const products = new Map<string, ProductListing>();
  const lastPage = Math.min(firstPage + (sort ? 0 : 3), maxAuchanPage);
  let sortScope: "page" | "catalogue" = sort === "delivery" ? "page" : "catalogue";
  function result(nextPage: number | null) {
    const items = [...products.values()];
    if (sort && sort !== "relevance") items.sort((a, b) => compareProducts(a, b, sort));
    return { products: items, nextPage, sortScope };
  }
  for (let page = firstPage; page <= lastPage; page++) {
    if (page > 1) url.searchParams.set("page", String(page));
    try {
      const html = await searchPage(url, cookie, searchSignal);
      const listing = parseAuchanPage(html, config.sellerId);
      if (sort && nativeSort) {
        const comparable = listing.products.filter(item => productSortValue(item, sort) !== null);
        if (comparable.some((item, index) => index > 0 && compareProducts(comparable[index - 1], item, sort) > 0)) {
          sortScope = "page";
        }
      }
      for (const product of listing.products) products.set(product.id, product);
      if (!listing.hasNextPage || page === maxAuchanPage) return result(null);
    } catch (error) {
      if (page === firstPage) throw error;
      return result(page);
    }
  }
  return result(lastPage + 1);
}
