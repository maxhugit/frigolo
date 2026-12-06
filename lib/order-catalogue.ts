import { auchanConfig, auchanSession, AuchanVerificationError, offerOnProductPage, searchAuchan } from "./auchan";
import { db } from "./database";
import type { OrderOfferCheck, OrderOfferProposal, OrderOfferReview, OrderOfferStatus, Product, ShoppingLine } from "./domain";
import { compareShoppingOffer } from "./shopping-plan";

export const offerCheckLifetime = 10 * 60 * 1000;
type CheckedOffer = OrderOfferCheck & { reviewedStatus?: OrderOfferStatus; proposal?: OrderOfferProposal };
type StoredCheck = CheckedOffer & { revision: number; checkedAt: number };

export function readOfferChecks(week: string) {
  const rows = db().prepare("SELECT line_key, revision, checked_at, content FROM order_offer_checks WHERE week = ?").all(week);
  const checks = new Map<string, StoredCheck>();
  for (const row of rows) {
    checks.set(String(row.line_key), { ...JSON.parse(String(row.content)) as CheckedOffer,
      revision: Number(row.revision), checkedAt: Number(row.checked_at) });
  }
  return checks;
}

export function recordOfferChecks(week: string, revision: number, results: ReadonlyArray<readonly [string, CheckedOffer]>) {
  const statement = db().prepare(`INSERT INTO order_offer_checks (week, line_key, revision, checked_at, content)
    SELECT week, ?, revision, ?, ? FROM baskets WHERE week = ? AND revision = ?
    ON CONFLICT(week,line_key) DO UPDATE SET revision=excluded.revision, checked_at=excluded.checked_at, content=excluded.content`);
  for (const [key, result] of results) statement.run(key, Date.now(), JSON.stringify(result), week, revision);
}

function sameOffer(a: Product, b: Product) {
  return a.id === b.id && !!b.auchanOffer && (!a.auchanOffer ||
    a.auchanOffer.offerId === b.auchanOffer.offerId && a.auchanOffer.sellerId === b.auchanOffer.sellerId &&
    a.auchanOffer.productId === b.auchanOffer.productId && a.auchanOffer.sellerType === b.auchanOffer.sellerType);
}

export async function verifyShoppingOffers(lines: ShoppingLine[], saved: Map<string, StoredCheck>, signal: AbortSignal) {
  const config = auchanConfig();
  if (!config) throw Error("Le catalogue Auchan n’est pas configuré.");
  const linked = lines.some(line => line.product?.id.startsWith("auchan-"));
  const cookie = linked ? await auchanSession(config) : null;
  return Promise.all(lines.map(async (line): Promise<[string, OrderOfferCheck]> => {
    const product = line.product;
    if (!cookie || !product?.id.startsWith("auchan-")) return [line.key, { status: "unmatched" }];
    const previous = saved.get(line.key)?.product;
    const known = previous && sameOffer(product, previous) ? previous : product;
    try {
      const now = AbortSignal.any([signal, AbortSignal.timeout(21000)]);
      if (known.auchanOffer?.path) {
        const page = await offerOnProductPage(known, cookie, now);
        if (page) return [line.key, { status: page.available ? "available" : "unavailable",
          product: { ...known, cents: page.cents ?? null, image: page.image ?? known.image, packContents: page.packContents ?? known.packContents } }];
      }
      const queries = [...new Set([product.name, line.label, product.name.split(/\s+/).slice(0, 4).join(" ")])]
        .filter(query => query.length >= 2);
      let successful = false;
      for (const [index, query] of queries.entries()) {
        try {
          const result = await searchAuchan(config, query, 1, now, "relevance");
          successful = true;
          const found = result.products.find(candidate => sameOffer(product, candidate));
          if (found) return [line.key, { status: "available", product: { ...found, units: product.units } }];
          if (index === 0 && result.nextPage) {
            const more = await searchAuchan(config, query, result.nextPage, now, "relevance");
            const alternative = more.products.find(candidate => sameOffer(product, candidate));
            if (alternative) return [line.key, { status: "available", product: { ...alternative, units: product.units } }];
          }
        } catch (reason) {
          if (reason instanceof AuchanVerificationError) throw reason;
          if (now.aborted) break;
        }
      }
      return [line.key, { status: successful && !now.aborted ? "unavailable" : "unverified", product: known }];
    } catch (reason) {
      if (reason instanceof AuchanVerificationError) throw reason;
      return [line.key, { status: "unverified", product: known }];
    }
  }));
}

export async function reviewShoppingOffers(lines: ShoppingLine[], saved: Map<string, StoredCheck>, signal: AbortSignal) {
  const config = auchanConfig();
  if (!config) throw Error("Le catalogue Auchan n’est pas configuré.");
  const checks = new Map(await verifyShoppingOffers(lines, saved, signal));
  return Promise.all(lines.map(async line => {
    const check = checks.get(line.key)!;
    const previous = saved.get(line.key);
    const previousStatus = line.product && previous?.product && sameOffer(line.product, previous.product) ? previous.reviewedStatus : undefined;
    const review: OrderOfferReview = {};
    if (check.status === "unavailable" && previousStatus !== "unavailable") review.observation = "unavailable";
    if (check.status === "available" && previousStatus === "unavailable") review.observation = "restored";
    if (check.status === "unverified") review.incomplete = true;
    if (line.label.length >= 2 && check.status !== "unverified") {
      try {
        const listing = await searchAuchan(config, line.label.slice(0, 100), 1, signal, "relevance");
        review.proposal = compareShoppingOffer(line, check, listing.products);
      } catch (reason) {
        if (reason instanceof AuchanVerificationError) throw reason;
        review.incomplete = true;
        review.proposal = compareShoppingOffer(line, check, []);
      }
    }
    return {
      key: line.key,
      check: { ...check, reviewedStatus: check.status === "unverified" ? previousStatus : check.status, proposal: review.proposal },
      review,
    };
  }));
}
