import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/database";
import { basketSchema, emptyBasket, mondayInParis, mondaySchema, shoppingEditsSchema, type Order, type Basket, type ShoppingLine } from "@/lib/domain";
import { auchanConfig, AuchanVerificationError, searchAuchan } from "@/lib/auchan";
import { clearAuchanCart, transmitAuchan } from "@/lib/auchan-cart";
import { beginTransfer, endTransfer, pendingTransfer, recordTransfer, transferIsActive } from "@/lib/order-transfer-state";
import { consolidateShoppingPlan, makeShoppingPlan, selectPackage } from "@/lib/shopping-plan";
import { shoppingAssignmentKey, shoppingIngredientKey, shoppingIngredientsFor } from "@/lib/shopping-ingredients";
import { offerCheckLifetime, readOfferChecks, recordOfferChecks, reviewShoppingOffers, verifyShoppingOffers } from "@/lib/order-catalogue";
import { withOfferPresentation } from "@/lib/pack-contents";
import { rememberPurchasedIngredients, suggestHabitualIngredient } from "@/lib/ingredient-preferences";

import { menuPriceEstimator } from "@/lib/menu-estimate";
import { archiveOrder, archivedOrders } from "@/lib/order-archive";
import { readyMealImages } from "@/lib/recipe-images";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const lineKey = z.string().min(1).max(240);
const requestSchema = z.object({
  week: mondaySchema, revision: z.number().int().positive(),
  action: z.enum(["prepare", "suggest", "verify", "review", "apply_review", "reopen", "edit", "purchase", "send", "clear_cart", "cancel", "postpone"]),
  channel: z.enum(["auchan", "store"]).optional(),
  totalCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
  keys: z.array(lineKey).min(1).max(3).optional(),
  approved: z.array(lineKey).min(1).max(480).optional(),
  step: z.enum(["order", "shopping"]).optional(),
  archiveId: z.uuid().optional(),
  targetWeek: mondaySchema.optional(),
  selection: shoppingEditsSchema.extend({ key: lineKey }).optional(),
  confirmation: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status, headers });
}

function eligible(basket: Basket) {
  const keys = new Set(shoppingIngredientsFor(basket.meals).map(shoppingIngredientKey));
  return basket.ingredientProducts.filter(item => keys.has(shoppingAssignmentKey(item.key)));
}

function compareOrderWeeks(a: Order, b: Order) {
  return b.week.localeCompare(a.week) ||
    Number(Boolean(a.purchase || a.archive)) - Number(Boolean(b.purchase || b.archive)) ||
    (b.purchase?.date ?? b.archive?.at ?? "").localeCompare(a.purchase?.date ?? a.archive?.at ?? "") ||
    b.id.localeCompare(a.id);
}

export function GET() {
  const today = mondayInParis();
  const rows = db().prepare("SELECT week, content, revision FROM baskets ORDER BY week DESC").all();
  const active: Order[] = [], past: Order[] = [];
  for (const row of rows) {
    const week = String(row.week);
    const basket = basketSchema.parse(JSON.parse(String(row.content)));
    const orders = week >= today ? active : past;
    if (basket.meals.length || basket.products.length) {
      const revision = Number(row.revision);
      const verified = basket.shoppingPlan ? readOfferChecks(week) : null;
      const plan = basket.shoppingPlan?.map(line => line.product
        ? { ...line, product: withOfferPresentation(line.product, verified?.get(line.key)?.product) } : line);
      const order: Order = { id: "semaine-" + week, week, meals: basket.meals, products: basket.products,
        ingredientProducts: eligible(basket), shoppingPlan: plan, revision,
        offerChecks: Object.fromEntries([...(verified ?? [])].filter(([, check]) => check.revision === revision).map(([key, check]) => [key, check.status])),
        validated: basket.validated, auchanSentAt: basket.auchanSentAt, auchanReopened: basket.auchanReopened,
        transferPending: Boolean(pendingTransfer(week)) };
      orders.push(order);
    }
    for (const purchase of basket.purchases) orders.push({
      id: purchase.id, week, meals: purchase.meals, products: purchase.products, ingredientProducts: purchase.ingredientProducts,
      shoppingPlan: purchase.shoppingPlan, purchase: { date: purchase.date, channel: purchase.channel, totalCents: purchase.totalCents },
    });
  }
  for (const order of archivedOrders()) (order.week >= today ? active : past).push(order);
  const recentPurchases = [...active, ...past].filter(order => order.purchase)
    .sort((a, b) => (b.purchase?.date ?? "").localeCompare(a.purchase?.date ?? "")).slice(0, 20);
  active.sort(compareOrderWeeks);
  past.sort(compareOrderWeeks);
  const recentPast = past.slice(0, 7);
  const estimateMenus = menuPriceEstimator([...recentPurchases, ...active, ...recentPast]);
  const orders = [...active, ...recentPast].map(order => ({
    ...order, mealImages: readyMealImages(order.week, order.meals),
    menuEstimate: !order.purchase && !order.shoppingPlan && !order.auchanSentAt && !order.transferPending ? estimateMenus(order) : undefined,
  }));
  return Response.json({ orders }, { headers });
}

function write(week: string, revision: number, next: Basket, { clearTransfer = false, remember }: {
  clearTransfer?: boolean; remember?: () => void;
} = {}) {
  const content = JSON.stringify(next);
  if (content.length > 130000 || !basketSchema.safeParse(next).success) return error("Cette commande contient trop d’articles.");
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    const updated = database.prepare("UPDATE baskets SET revision = revision + 1, content = ? WHERE week = ? AND revision = ?")
      .run(content, week, revision);
    if (!updated.changes) {
      database.exec("ROLLBACK");
      return error("La commande a changé. Elle va être actualisée.", 409);
    }
    if (clearTransfer) database.prepare("DELETE FROM auchan_transfers WHERE week = ?").run(week);
    remember?.();
    database.exec("COMMIT");
  } catch (reason) {
    database.exec("ROLLBACK");
    throw reason;
  }
  return Response.json({ week, basket: next, revision: revision + 1 }, { headers });
}

function locked(basket: Basket, week: string) {
  return basket.auchanSentAt || transferIsActive(week) || pendingTransfer(week);
}

function activeLines(plan: ShoppingLine[]) {
  return plan.filter(line => !line.skipped);
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") return error("Requête invalide.");
  if (Number(request.headers.get("content-length")) > 130000) return error("Requête trop longue.", 413);
  const raw = await request.text();
  if (raw.length > 130000) return error("Requête trop longue.", 413);
  let input;
  try { input = JSON.parse(raw); } catch { return error("Requête invalide."); }
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return error("Commande invalide.");
  const { week, revision, action, channel, totalCents, selection, keys, approved, confirmation, step, archiveId, targetWeek } = parsed.data;
  if (action !== "apply_review" && raw.length > 8192) return error("Requête trop longue.", 413);
  if (action === "cancel" || action === "postpone") {
    if (action === "postpone" && !targetWeek) return error("Choisis une semaine pour le report.");
    const result = archiveOrder({ week, revision, archiveId, target: action === "postpone" ? targetWeek : undefined });
    return "error" in result ? error(result.error!, 409) : Response.json(result, { headers });
  }
  const row = db().prepare("SELECT content, revision FROM baskets WHERE week = ?").get(week);
  if (!row || Number(row.revision) !== revision) return error("La commande a changé. Elle va être actualisée.", 409);
  const basket = basketSchema.parse(JSON.parse(String(row.content)));
  if (!basket.meals.length && !basket.products.length) return error("Cette commande est vide.");
  if (action !== "send" && action !== "purchase" && action !== "reopen" && locked(basket, week)) {
    return error("Vérifie le panier Auchan avant de modifier cette commande.", 409);
  }
  try {
    if (action === "clear_cart") {
      if (!confirmation || !basket.shoppingPlan) return error("Confirme le vidage du panier Auchan.");
      if (!beginTransfer(week)) return error("Une opération sur le panier Auchan est déjà en cours.", 409);
      try {
        const guard = await clearAuchanCart(confirmation);
        return guard ? Response.json({ status: "auchan_cart_not_empty", ...guard }, { status: 409, headers })
          : Response.json({ status: "auchan_cart_empty" }, { headers });
      } finally { endTransfer(); }
    }
    if (action === "reopen") {
      if (!step) return error("Choisis l’étape à reprendre.");
      if (transferIsActive(week)) return error("Attends la fin du transfert avant de revenir en arrière.", 409);
      const transferred = Boolean(basket.auchanSentAt || pendingTransfer(week));
      if (step === "shopping" && !transferred) return error("La liste de courses est déjà éditable.");
      if (step === "order" && !transferred && !basket.shoppingPlan) return error("La commande est déjà à la première étape.");
      const restart = step === "order";
      return write(week, revision, {
        ...basket,
        validated: !restart,
        ingredientProducts: restart ? [] : basket.ingredientProducts,
        shoppingPlan: restart ? undefined : basket.shoppingPlan ?? makeShoppingPlan(basket),
        auchanSentAt: undefined,
        auchanReopened: basket.auchanReopened || transferred || undefined,
      }, { clearTransfer: transferred });
    }
    if (action === "prepare") {
      const plan = basket.shoppingPlan;
      const shoppingPlan = plan ? consolidateShoppingPlan(plan) : makeShoppingPlan(basket);
      if (shoppingPlan === plan && basket.validated) return Response.json({ week, basket, revision }, { headers });
      return write(week, revision, { ...basket, validated: true, shoppingPlan });
    }
    if (action === "purchase") {
      if (!channel || transferIsActive(week)) return error("L’envoi est en cours ou le lieu de l’achat manque.", 409);
      if (basket.purchases.length >= 30) return error("Cette semaine contient déjà 30 achats confirmés.");
      if (channel === "auchan" && !basket.auchanSentAt && !pendingTransfer(week)) return error("Transfère d’abord la liste vers Auchan.");
      if (!basket.shoppingPlan && !basket.auchanSentAt) return error("Prépare d’abord la liste de courses.");
      const verified = basket.shoppingPlan ? readOfferChecks(week) : null;
      const list = basket.shoppingPlan ? activeLines(basket.shoppingPlan).map(line => line.product
        ? { ...line, product: withOfferPresentation(line.product, verified?.get(line.key)?.product) } : line) : null;
      const purchase = { id: randomUUID(), date: new Date().toISOString(), channel, totalCents,
        meals: basket.meals.map(meal => ({ ...meal, done: false })),
        products: list ? list.flatMap(line => !line.need && line.product ? [line.product] : []) : basket.products,
        ingredientProducts: list ? list.flatMap(line => line.need && line.product ? [{ key: line.key, product: line.product }] : []) : eligible(basket),
        shoppingPlan: list ?? undefined };
      return write(week, revision, { ...emptyBasket(), purchases: [...basket.purchases, purchase] }, {
        clearTransfer: true, remember: () => rememberPurchasedIngredients(week, purchase),
      });
    }
    const plan = basket.shoppingPlan;
    if (!plan) return error("Prépare d’abord la liste de courses.");
    if (action === "edit") {
      const line = plan.find(item => item.key === selection?.key);
      if (!selection || !line || (selection.stock ?? 0) > (line.need?.quantity ?? 0) ||
          selection.product && !selection.product.auchanOffer && selection.product.id !== line.product?.id ||
          !line.need && !selection.product && !selection.skipped) return error("Article ou quantité invalide.");
      const { key: _, ...changes } = selection;
      const habitual = selection.product?.id === line.product?.id ? line.habitual : undefined;
      const edited = { ...line, ...changes, saving: undefined, habitual };
      return write(week, revision, { ...basket, shoppingPlan: plan.map(item => item === line ? edited : item) });
    }
    if (action === "suggest") {
      const config = auchanConfig();
      if (!config || !keys) return error("Le catalogue Auchan n’est pas configuré ou la sélection est vide.");
      const lines = plan.filter(line => keys.includes(line.key) && line.need && !line.product && !line.skipped);
      const results = await Promise.all(lines.map(async line => {
        const preferred = await suggestHabitualIngredient(line, config.sellerId, request.signal);
        if (preferred) return [line.key, preferred] as const;
        const { products } = await searchAuchan(config, line.label.slice(0, 100), 1, request.signal, "relevance");
        return [line.key, selectPackage(line, products)] as const;
      }));
      if (locked(basket, week)) return error("La commande est en cours de transfert.", 409);
      const suggested = new Map<string, Partial<Pick<ShoppingLine, "product" | "saving" | "habitual">> | null>(results);
      return write(week, revision, { ...basket, shoppingPlan: plan.map(line =>
        ({ ...line, ...suggested.get(line.key) })) });
    }
    if (basket.auchanSentAt) return error("Cette liste a déjà été transférée. Ouvre le panier Auchan pour la vérifier.", 409);
    const lines = activeLines(plan);
    if (action === "verify" || action === "review") {
      if (!keys) return error("La sélection à vérifier est vide.");
      const selectedLines = lines.filter(line => keys.includes(line.key));
      const saved = readOfferChecks(week);
      const review = action === "review" ? await reviewShoppingOffers(selectedLines, saved, request.signal) : null;
      const results = review ? review.map(({ key, check }) => [key, check] as const) :
        (await verifyShoppingOffers(selectedLines, saved, request.signal)).map(([key, check]) => {
          const previous = saved.get(key);
          const sameProduct = check.product?.id === previous?.product?.id &&
            check.product?.auchanOffer?.offerId === previous?.product?.auchanOffer?.offerId;
          return [key, { ...check, reviewedStatus: sameProduct ? previous?.reviewedStatus : undefined }] as const;
        });
      const latest = db().prepare("SELECT revision FROM baskets WHERE week = ?").get(week);
      if (Number(latest?.revision) !== revision || locked(basket, week)) return error("La commande a changé. Elle va être actualisée.", 409);
      recordOfferChecks(week, revision, results);
      return Response.json({
        checks: Object.fromEntries(results.map(([key, { status, product }]) => [key, { status, product }])),
        reviews: review && Object.fromEntries(review.map(({ key, review: result }) => [key, result])),
      }, { headers });
    }
    if (action === "apply_review") {
      if (!approved) return error("Choisis les changements à appliquer.");
      const selected = new Set(approved);
      const saved = readOfferChecks(week);
      const available = new Map<string, NonNullable<ShoppingLine["product"]>>();
      for (const line of lines) {
        if (!selected.has(line.key)) continue;
        const check = saved.get(line.key);
        if (!check?.proposal || check.revision !== revision || Date.now() - check.checkedAt > offerCheckLifetime) {
          return error("Les offres ont changé ou la vérification a expiré. Relance la vérification.", 409);
        }
        available.set(line.key, check.proposal.product);
      }
      if (available.size !== selected.size) return error("Certains changements ne correspondent plus à cette liste.", 409);
      const shoppingPlan = plan.map(line => {
        const product = available.get(line.key);
        if (!product) return line;
        const changed = product.id !== line.product?.id;
        return { ...line, product, saving: undefined, habitual: !changed ? line.habitual : undefined };
      });
      return write(week, revision, { ...basket, shoppingPlan });
    }
    if (!lines.length || lines.some(line => !line.product || !line.product.id.startsWith("auchan-"))) {
      return error("Associe les lignes restantes à un produit Auchan ou retire-les de la liste à acheter.");
    }
    const pending = pendingTransfer(week);
    const checks = readOfferChecks(week);
    const valid = lines.every(line => {
      const check = checks.get(line.key);
      return check?.revision === revision && check.status === "available" && Date.now() - check.checkedAt <= offerCheckLifetime;
    });
    if (!pending && !valid) {
      return Response.json({ status: "auchan_check_required", error: "Vérifie les articles Auchan avant le transfert." }, { status: 409, headers });
    }
    if (!beginTransfer(week)) return error("Un envoi vers Auchan est déjà en cours.", 409);
    try {
      const products = lines.flatMap(line => line.product ? [{
        ...line.product, auchanOffer: checks.get(line.key)?.product?.auchanOffer ?? line.product.auchanOffer,
      }] : []);
      const guard = await transmitAuchan(products, confirmation, pending,
        transfer => recordTransfer(week, revision, transfer));
      if (guard) return Response.json({ status: "auchan_cart_not_empty", ...guard }, { status: 409, headers });
      return write(week, revision, { ...basket, auchanSentAt: new Date().toISOString() }, { clearTransfer: true });
    } finally { endTransfer(); }
  } catch (reason) {
    if (reason instanceof AuchanVerificationError) return Response.json(reason.verification, { status: 409, headers });
    return error(reason instanceof Error && !(reason instanceof z.ZodError) && reason.message
      ? reason.message : "Frigolo n’a pas pu terminer cette opération.", 503);
  }
}
