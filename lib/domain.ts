import { z } from "zod";

export const mondaySchema = z.iso.date().refine(week => new Date(week + "T00:00:00Z").getUTCDay() === 1);
export const weeklyMenuCount = 30;
export const maxCustomMenusPerRequest = 10;
export const maxMenuInstructionsLength = 1000;
export const lowCalorieLimit = 500;

export const moments = ["Matin", "Midi", "Goûter", "Soir"] as const;
export type Moment = typeof moments[number];
export const mealCategories = ["Petit déjeuner", "Repas", "Dessert", "Entrée", "Goûter"] as const;
export const auchanProductPath = /^\/[a-z0-9-]+\/pr-[a-z0-9-]+$/i;
export const packUnits = ["tranche", "filet", "pièce", "unité", "sachet", "bouteille", "dosette", "capsule", "rouleau", "œuf"] as const;
export type MealCategory = typeof mealCategories[number];
export const cookingMethods = ["Au four", "À la poêle", "À la casserole", "À la vapeur", "Au gril", "Sans cuisson", "Bosch Cookit"] as const;
export type CookingMethod = typeof cookingMethods[number];
const unavailableCookingMethods = ["Air fryer", "Au micro-ondes"] as const;

export const recipeSchema = z.object({
  title: z.string().trim().min(1).max(100),
  moment: z.enum(moments),
  minutes: z.number().int().min(1).max(600),
  calories: z.number().int().min(1).max(5000).nullable(),
  vegetarian: z.boolean(),
  ingredients: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    quantity: z.number().positive().max(10000),
    unit: z.enum(["g", "ml", "pièce"]),
  })).min(1).max(25),
  steps: z.array(z.string().trim().min(1).max(500)).max(15).optional(),
  category: z.enum(mealCategories).optional(),
  cooking: z.enum([...cookingMethods, ...unavailableCookingMethods]).optional(),
});
export type Recipe = z.infer<typeof recipeSchema>;
export const customRecipeSchema = recipeSchema.extend({ personalized: z.boolean().optional() });
export const suggestionSchema = customRecipeSchema.extend({ image: z.string().optional() });
export type Suggestion = z.infer<typeof suggestionSchema>;

export function recipeCategory(recipe: Recipe): MealCategory {
  return recipe.category ?? (recipe.moment === "Matin" ? "Petit déjeuner" : recipe.moment === "Goûter" ? "Goûter" : "Repas");
}

export function recipeMoment(recipe: Recipe): Moment {
  return recipeCategory(recipe) === "Goûter" ? "Goûter" : recipe.moment;
}

export function recipeCooking(recipe: Recipe): Recipe["cooking"] {
  if (recipe.cooking) return recipe.cooking;
  const steps = recipe.steps?.join(" ").toLocaleLowerCase("fr") ?? "";
  const methods: [RegExp, NonNullable<Recipe["cooking"]>][] = [
    [/\bcookit\b/, "Bosch Cookit"], [/air fryer|friteuse à air/, "Air fryer"],
    [/enfour|au four|le four/, "Au four"], [/micro[- ]ondes/, "Au micro-ondes"],
    [/(?:à la|à) vapeur|panier vapeur/, "À la vapeur"], [/au gril|sur le gril|barbecue/, "Au gril"],
    [/poêle/, "À la poêle"], [/casserole|marmite|faitout|eau bouillante|mijot/, "À la casserole"],
    [/sans cuisson/, "Sans cuisson"],
  ];
  return methods.find(([pattern]) => pattern.test(steps))?.[1];
}

export function usesUnavailableCooking(recipe: Recipe) {
  return unavailableCookingMethods.some(method => method === recipe.cooking) ||
    /\b(?:air[\s-]*fryer|friteuse\s+[àa]\s+air|micro[\s-]*ondes)\b/i.test([recipe.title, ...(recipe.steps ?? [])].join(" "));
}

export const productSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(100),
  format: z.string().trim().min(1).max(60),
  units: z.number().int().min(1).max(99),
  cents: z.number().int().min(0).max(100000).nullable(),
  packContents: z.object({ count: z.number().int().positive().max(9999), unit: z.enum(packUnits) }).optional(),
  image: z.string().optional().transform(value => value && value.length <= 800 && /^https:\/\/cdn\.auchan\.fr\/media\/[^\s]+$/.test(value) ? value : undefined),
  auchanOffer: z.object({
    productId: z.uuid(), offerId: z.uuid(), sellerId: z.uuid(), sellerType: z.enum(["GROCERY", "ONLINE"]),
    path: z.string().max(250).regex(auchanProductPath).optional(),
  }).optional(),
  auchanShipping: z.object({
    seller: z.string().trim().min(1).max(100).optional(),
    delivery: z.string().trim().min(1).max(100).optional(),
  }).optional(),
});

export const mealSchema = z.object({
  id: z.uuid(),
  recipe: recipeSchema,
  moment: z.enum(moments),
  portions: z.number().int().min(1).max(20),
  imageWeek: mondaySchema.optional(),
});
const ingredientProductsSchema = z.array(z.object({
  key: z.string().min(1).max(240), product: productSchema,
})).max(400);
export const shoppingEditsSchema = z.object({
  product: productSchema.nullable(),
  stock: z.number().min(0).optional(),
  skipped: z.boolean(),
});
export const shoppingPlanSchema = z.array(shoppingEditsSchema.extend({
  key: z.string().min(1).max(240),
  label: z.string().min(1).max(100),
  saving: z.number().int().positive().optional(),
  habitual: z.boolean().optional(),
  need: z.object({ quantity: z.number().positive(), unit: z.enum(["g", "ml", "pièce"]) }).optional(),
})).max(480);
export type ShoppingLine = z.infer<typeof shoppingPlanSchema>[number];
export type OrderOfferStatus = "available" | "unmatched" | "unavailable" | "unverified";
export type OrderOfferCheck = { status: OrderOfferStatus; product?: Product };
export type OrderOfferProposal = {
  reason: "replacement" | "saving" | "closer" | "price";
  product: Product;
  previousTotal?: number;
  currentTotal?: number;
  previousAmount?: number;
  proposedAmount?: number;
};
export type OrderOfferReview = {
  observation?: "unavailable" | "restored";
  proposal?: OrderOfferProposal;
  incomplete?: boolean;
};
const purchaseSchema = z.object({
  id: z.uuid(),
  date: z.iso.datetime(),
  meals: z.array(mealSchema.extend({ done: z.boolean() })).max(60),
  products: z.array(productSchema).max(80),
  ingredientProducts: ingredientProductsSchema.default([]),
  shoppingPlan: shoppingPlanSchema.optional(),
  channel: z.enum(["auchan", "store"]).optional(),
  totalCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
});
export const basketSchema = z.object({
  meals: z.array(mealSchema).max(60),
  products: z.array(productSchema).max(80),
  validated: z.boolean(),
  purchases: z.array(purchaseSchema).max(30).default([]),
  ingredientProducts: ingredientProductsSchema.default([]),
  shoppingPlan: shoppingPlanSchema.optional(),
  auchanSentAt: z.iso.datetime().optional(),
  auchanReopened: z.boolean().optional(),
});
export type Basket = z.infer<typeof basketSchema>;
export type Meal = Basket["meals"][number];
export type Product = Basket["products"][number];
export type Versioned = { basket: Basket; revision: number; mealImages?: Record<string, string> };
export type OrderHistoryEntry = { week: string } & Basket["purchases"][number];
export type ShoppingHistory = { favorites: Product[]; purchased: Product[]; orders: OrderHistoryEntry[]; nextOffset: number | null };
export const emptyBasket = (): Basket => ({ meals: [], products: [], validated: false, purchases: [], ingredientProducts: [] });
export function basketClosure(week: string, currentWeek: string, purchased: boolean) {
  if (purchased) return "L’achat de cette semaine est déjà confirmé.";
  if (week < currentWeek) return "Cette semaine est passée.";
  return null;
}

export type Order = {
  id: string;
  week: string;
  meals: Meal[];
  mealImages?: Record<string, string>;
  menuEstimate?: { cents: number; catalogueItems: number };
  products: Product[];
  ingredientProducts: Basket["ingredientProducts"];
  shoppingPlan?: ShoppingLine[];
  archive?: { at: string; postponedTo?: string };
  purchase?: { date: string; channel?: "auchan" | "store"; totalCents?: number | null };
  revision?: number;
  validated?: boolean;
  auchanSentAt?: string;
  auchanReopened?: boolean;
  transferPending?: boolean;
  offerChecks?: Record<string, OrderOfferStatus>;
};

export function productKey(product: Pick<Product, "name" | "format">) {
  const normalize = (text: string) => text.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("fr");
  return JSON.stringify([normalize(product.name), normalize(product.format)]);
}

function productCatalogue(product: Product) {
  return product.id.match(/^(auchan|carrefour)-/)?.[1];
}

export function productIdentity(product: Product) {
  return productCatalogue(product) ? product.id : productKey(product);
}

export function sameProduct(a: Product, b: Product) {
  const catalogue = productCatalogue(a);
  return catalogue && catalogue === productCatalogue(b) ? a.id === b.id : productKey(a) === productKey(b);
}

export function productSearchText(text: string) {
  return text.toLocaleLowerCase("fr").normalize("NFD").replace(/\p{M}/gu, "");
}

export function ingredientKey(ingredient: Pick<Recipe["ingredients"][number], "name" | "unit">) {
  return ingredient.name.normalize("NFC").toLocaleLowerCase("fr") + "|" + ingredient.unit;
}

export function ingredientsFor(meals: readonly Pick<Meal, "recipe" | "portions">[]) {
  const totals = new Map<string, Recipe["ingredients"][number]>();
  for (const { recipe, portions } of meals) {
    for (const ingredient of recipe.ingredients) {
      const key = ingredientKey(ingredient);
      const previous = totals.get(key);
      totals.set(key, { ...ingredient, quantity: (previous?.quantity ?? 0) + ingredient.quantity * portions });
    }
  }
  return [...totals.values()].sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

export const euro = (cents: number) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(cents / 100);
export const quantity = (amount: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(amount);

const parisCalendar = new Intl.DateTimeFormat("en", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" });

export function dateInParis(now = new Date()) {
  const parts = Object.fromEntries(parisCalendar.formatToParts(now).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function mondayInParis(now = new Date()) {
  const date = dateInParis(now);
  return shiftWeek(date, -((new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7));
}

export function shiftWeek(week: string, days: number) {
  const date = new Date(week + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function weekLabel(week: string) {
  const formatter = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
  return formatter.formatRange(new Date(week + "T00:00:00Z"), new Date(shiftWeek(week, 6) + "T00:00:00Z"));
}

export function automaticMenuWeeks(currentWeek: string) {
  return [currentWeek, shiftWeek(currentWeek, 7), shiftWeek(currentWeek, 14)] as const;
}


export function relativeWeekLabel(week: string, currentWeek: string) {
  const offset = (Date.parse(week) - Date.parse(currentWeek)) / (7 * 86400000);
  if (offset === 0) return "Cette semaine";
  if (offset === 1) return "Semaine suivante";
  if (offset === 2) return "Dans deux semaines";
  if (offset === -1) return "Semaine précédente";
  return offset > 0 ? `Dans ${offset} semaines` : `Il y a ${-offset} semaines`;
}
