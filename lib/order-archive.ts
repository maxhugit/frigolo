import { randomUUID } from "node:crypto";
import { db } from "./database";
import { basketSchema, emptyBasket, mondayInParis, productIdentity, shiftWeek, type Basket, type Order, type Versioned } from "./domain";
import { pendingTransfer, transferIsActive } from "./order-transfer-state";

class ArchiveConflict extends Error {}

function writeBasket(week: string, revision: number, basket: Basket): Versioned {
  const content = JSON.stringify(basket);
  if (content.length > 130000 || !basketSchema.safeParse(basket).success) {
    throw new ArchiveConflict("Le panier de destination dépasserait la taille ou les quantités autorisées.");
  }
  if (revision) db().prepare("UPDATE baskets SET revision = revision + 1, content = ? WHERE week = ?").run(content, week);
  else db().prepare("INSERT INTO baskets (week, revision, content) VALUES (?, 1, ?)").run(week, content);
  return { basket, revision: revision + 1 };
}

function appendContents(target: Basket, source: Basket, week: string): Basket {
  const products = new Map(target.products.map(product => [productIdentity(product), product]));
  for (const product of source.products) {
    const key = productIdentity(product);
    const previous = products.get(key);
    products.set(key, previous ? { ...previous, units: previous.units + product.units } : product);
  }
  const meals = [...target.meals];
  const mealIds = new Set(meals.map(meal => meal.id));
  for (const meal of source.meals) {
    const id = mealIds.has(meal.id) ? randomUUID() : meal.id;
    meals.push({ ...meal, id, imageWeek: meal.imageWeek ?? week });
  }
  return { ...target, meals, products: [...products.values()], validated: false, ingredientProducts: [] };
}

export function archivedOrders(): Order[] {
  return db().prepare("SELECT id, week, archived_at, postponed_to, content FROM archived_orders").all().map(row => {
    const basket = basketSchema.parse(JSON.parse(String(row.content)));
    return {
      id: String(row.id), week: String(row.week), revision: 1, meals: basket.meals, products: basket.products,
      ingredientProducts: basket.ingredientProducts, shoppingPlan: basket.shoppingPlan, auchanSentAt: basket.auchanSentAt,
      archive: { at: String(row.archived_at), postponedTo: row.postponed_to ? String(row.postponed_to) : undefined },
    };
  });
}

export function archiveOrder({ week, revision, archiveId, target }: {
  week: string; revision: number; archiveId?: string; target?: string;
}) {
  const database = db();
  database.exec("BEGIN IMMEDIATE");
  try {
    let source: Basket;
    if (archiveId) {
      const row = database.prepare("SELECT content, postponed_to FROM archived_orders WHERE id = ? AND week = ?").get(archiveId, week);
      if (!row || row.postponed_to || !target) throw new ArchiveConflict("Cette commande ne peut plus être reportée.");
      source = basketSchema.parse(JSON.parse(String(row.content)));
    } else {
      const row = database.prepare("SELECT content, revision FROM baskets WHERE week = ?").get(week);
      if (!row || Number(row.revision) !== revision) throw new ArchiveConflict("La commande a changé. Elle va être actualisée.");
      if (transferIsActive(week) || pendingTransfer(week)) throw new ArchiveConflict("Termine la vérification du transfert Auchan avant cette opération.");
      source = basketSchema.parse(JSON.parse(String(row.content)));
      if (!source.meals.length && !source.products.length) throw new ArchiveConflict("Cette commande est vide.");
    }

    let destination: Versioned | undefined;
    if (target) {
      const current = mondayInParis();
      if (target <= week || target < current || target > shiftWeek(current, 28)) {
        throw new ArchiveConflict("Choisis une semaine ultérieure dans le calendrier Frigolo.");
      }
      const row = database.prepare("SELECT content, revision FROM baskets WHERE week = ?").get(target);
      const next = row ? basketSchema.parse(JSON.parse(String(row.content))) : emptyBasket();
      if (next.purchases.length) throw new ArchiveConflict("Un achat est déjà confirmé pour cette semaine. Choisis une autre semaine.");
      if (next.shoppingPlan || next.auchanSentAt || transferIsActive(target) || pendingTransfer(target)) {
        throw new ArchiveConflict("La liste de courses est déjà préparée pour cette semaine. Choisis une autre semaine.");
      }
      destination = writeBasket(target, Number(row?.revision ?? 0), appendContents(next, source, week));
    }

    let origin: Versioned | undefined;
    const id = archiveId ?? randomUUID();
    if (archiveId) {
      database.prepare("UPDATE archived_orders SET postponed_to = ? WHERE id = ?").run(target ?? null, id);
    } else {
      database.prepare("INSERT INTO archived_orders VALUES (?, ?, ?, ?, ?)")
        .run(id, week, new Date().toISOString(), target ?? null, JSON.stringify({ ...source, purchases: [] }));
      origin = writeBasket(week, revision, { ...emptyBasket(), purchases: source.purchases });
      database.prepare("DELETE FROM order_offer_checks WHERE week = ?").run(week);
    }
    database.exec("COMMIT");
    return { archiveId: id, origin, destination, target };
  } catch (reason) {
    database.exec("ROLLBACK");
    if (reason instanceof ArchiveConflict) return { error: reason.message };
    throw reason;
  }
}
