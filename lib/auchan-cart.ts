import { z } from "zod";
import { createHash } from "node:crypto";
import { auchanConfig, auchanSession, searchAuchan } from "./auchan";
import type { Product } from "./domain";

const shop = "https://www.auchan.fr";
const cartSchema = z.object({
  cart: z.object({ cart: z.object({
    id: z.string().min(1),
    items: z.array(z.object({
      id: z.string().min(1),
      productId: z.string(),
      offerId: z.string(),
      desiredQuantity: z.number().nonnegative(),
      desiredType: z.string().optional(),
      offering: z.object({
        context: z.object({
          deliveryChannel: z.string().optional(),
          seller: z.object({ id: z.string(), type: z.string() }).optional(),
        }).optional(),
      }).optional(),
    })),
  }) }),
});
type Cart = z.infer<typeof cartSchema>["cart"]["cart"];
type Offer = NonNullable<Product["auchanOffer"]>;
type Item = { offer: Offer; quantity: number };
export type AuchanTransfer = { cartId: string; targets: Item[] };

const key = (productId: string, offerId: string, sellerId: string) => JSON.stringify([productId, offerId, sellerId]);
const offerKey = (offer: Offer) => key(offer.productId, offer.offerId, offer.sellerId);
function findLine(cart: Cart, offer: Offer) {
  const match = cart.items.filter(line => line.desiredQuantity > 0 &&
    key(line.productId, line.offerId, line.offering?.context?.seller?.id ?? "") === offerKey(offer));
  if (match.length > 1 || match.some(line => line.offering?.context?.deliveryChannel !== "SHIPPING" ||
    line.offering.context.seller?.type !== offer.sellerType || line.desiredType && line.desiredType !== "DEFAULT")) {
    throw Error("Auchan propose un autre mode de livraison pour un article. Vérifie ton panier sur Auchan.");
  }
  return match[0];
}

function validOffer(product: Product, offer: Offer | undefined, sellerId: string): offer is Offer {
  if (!offer) return false;
  return offer.sellerType === "GROCERY"
    ? offer.sellerId === sellerId && product.id === "auchan-" + offer.productId.toLowerCase()
    : Boolean(product.auchanShipping) && product.id === "auchan-online-" + offer.offerId.toLowerCase();
}

function snapshot(cart: Cart) {
  const lines = cart.items.filter(line => line.desiredQuantity > 0);
  return {
    count: lines.length,
    fingerprint: createHash("sha256").update(JSON.stringify([
      cart.id, lines.map(line => JSON.stringify([line.id, line.productId, line.offerId, line.desiredQuantity,
        line.desiredType, line.offering?.context?.deliveryChannel, line.offering?.context?.seller?.id])).sort(),
    ])).digest("hex"),
  };
}

function cartConnection(cookie: string) {
  const headers = { Cookie: cookie, "X-Requested-With": "XMLHttpRequest", Accept: "application/json" };
  const options = { headers, redirect: "manual", cache: "no-store" } as const;

  async function cart() {
    const response = await fetch(shop + "/cart", { ...options, signal: AbortSignal.timeout(8000) });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
      throw Error("Impossible de lire le panier Auchan.");
    }
    return cartSchema.parse(await response.json()).cart.cart;
  }

  async function update(cartId: string, items: { id?: string; productId: string; offerId: string; desiredQuantity: number }[]) {
    try {
      const response = await fetch(shop + "/cart/update", {
        ...options, headers: { ...headers, "Content-Type": "application/json" }, signal: AbortSignal.timeout(15000),
        method: "POST", body: JSON.stringify({
          cartId, items, reservationId: null, mbaAvailabilityNeeded: true,
          consentId: cookie.match(/(?:^|;\s*)lark-consentId=([^;]+)/)?.[1] ?? "",
        }),
      });
      await response.body?.cancel();
    } catch {
      // The cart is read again even if Auchan does not respond to the update.
    }
  }

  return { cart, update, options };
}

export async function clearAuchanCart(confirmation: string) {
  const config = auchanConfig();
  if (!config) throw Error("Le catalogue Auchan n’est pas configuré.");
  const { cart, update } = cartConnection(await auchanSession(config));
  const initial = await cart();
  const before = snapshot(initial);
  if (!before.count) return null;
  if (before.fingerprint !== confirmation) return { ...before, reason: "changed" };
  const items = initial.items.filter(line => line.desiredQuantity > 0).map(({ id, productId, offerId }) => ({
    id, productId, offerId, desiredQuantity: 0,
  }));
  await update(initial.id, items);
  const latest = snapshot(await cart());
  return latest.count ? { ...latest, reason: "incomplete" } : null;
}

export async function transmitAuchan(products: Product[], confirmation: string | undefined, previous: AuchanTransfer | null,
  record: (transfer: AuchanTransfer) => void) {
  const config = auchanConfig();
  if (!config) throw Error("Le catalogue Auchan n’est pas configuré.");
  if (!products.length) throw Error("Ajoute au moins un article du catalogue Auchan à cette commande.");
  const { cart, update, options } = cartConnection(await auchanSession(config));
  const delivery = await fetch(shop + "/recherche?text=lait", {
    ...options, headers: { ...options.headers, Accept: "text/html" }, signal: AbortSignal.timeout(8000),
  });
  const html = delivery.ok ? await delivery.text() : "";
  const selectors = html.match(/<div\b[^>]*\bdata-seller-id="[^"]+"[^>]*>/g) ?? [];
  if (!selectors.some(tag => tag.includes('data-seller-id="' + config.sellerId + '"') &&
    tag.includes('data-seller-type="GROCERY"') && tag.includes('data-delivery-channel="SHIPPING"'))) {
    throw Error("La livraison depuis le magasin configuré n’est pas confirmée dans cette session Auchan.");
  }

  const verify = (current: Cart, transfer: AuchanTransfer) => {
    if (current.id !== transfer.cartId || transfer.targets.some(({ offer, quantity }) =>
      (findLine(current, offer)?.desiredQuantity ?? 0) < quantity)) {
      throw Error("Auchan n’a pas confirmé toutes les quantités. Ouvre le panier Auchan pour vérifier et terminer l’ajout.");
    }
  };
  const observed = await cart();
  if (previous) { verify(observed, previous); return; }
  const before = snapshot(observed);
  if (before.count && confirmation !== before.fingerprint) return before;

  const items = new Map<string, Item>();
  for (const product of products) {
    let offer = product.auchanOffer;
    if (!validOffer(product, offer, config.sellerId) && product.id.startsWith("auchan-")) {
      const match = await searchAuchan(config, product.name, 1, AbortSignal.timeout(10000));
      offer = match.products.find(item => item.id === product.id)?.auchanOffer;
    }
    if (!validOffer(product, offer, config.sellerId)) {
      throw Error(`Offre Auchan introuvable pour « ${product.name} ». Sélectionne à nouveau l’article dans le catalogue.`);
    }
    const identity = offerKey(offer);
    const quantity = (items.get(identity)?.quantity ?? 0) + product.units;
    if (quantity > 99) throw Error(`La quantité demandée pour « ${product.name} » dépasse 99 unités.`);
    items.set(identity, { offer, quantity });
  }
  const initial = await cart();
  const latest = snapshot(initial);
  if (latest.count && latest.fingerprint !== confirmation) return latest;
  const targets: Item[] = [];
  const updates = [...items.values()].map(({ offer, quantity }) => {
    const existing = findLine(initial, offer);
    const desiredQuantity = (existing?.desiredQuantity ?? 0) + quantity;
    if (desiredQuantity > 99) throw Error("Le panier et la liste dépassent ensemble 99 unités pour un article Auchan.");
    targets.push({ offer, quantity: desiredQuantity });
    return { ...offer, id: existing?.id, desiredQuantity, desiredType: "DEFAULT" };
  });
  const transfer = { cartId: initial.id, targets };
  record(transfer);

  await update(initial.id, updates);
  verify(await cart(), transfer);
}
