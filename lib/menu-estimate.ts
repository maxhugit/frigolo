import { productSearchText, type Order, type Product, type Recipe } from "./domain";
import { aisleFor, type ShoppingAisle } from "./shopping-aisles";
import { shoppingAssignmentKey, shoppingIngredientKey, shoppingIngredientsFor } from "./shopping-ingredients";
import { compatibleIngredient, packageSize } from "./shopping-plan";

type Ingredient = Recipe["ingredients"][number];
type PriceSample = { product: Product; unit: Ingredient["unit"] };

const centsPerKilo: Partial<Record<ShoppingAisle, number>> = {
  produce: 350, bakery: 550, butcher: 1300, fish: 1900, deli: 1400,
  dairy: 700, seasoning: 2300, pantry: 450, sweets: 900, frozen: 650,
};

function indicativeRate(ingredient: Ingredient) {
  const name = productSearchText(ingredient.name);
  if (ingredient.unit === "ml") {
    if (/\bhuile\b/.test(name)) return 0.95;
    if (/\blait\b/.test(name)) return 0.12;
    if (/\b(creme|vinaigre)\b/.test(name)) return 0.45;
    return 0.32;
  }
  if (ingredient.unit === "pièce") {
    if (/\b(oeufs?|œufs?|tortillas?)\b/.test(name)) return 35;
    return /\b(poulets?|steaks?|filets?)\b/.test(name) ? 250 : 65;
  }
  if (/\b(saumon fume|parmesan|pignons)\b/.test(name)) return 3;
  if (/^(sel|sucre)\b/.test(name)) return 0.2;
  const aisle = aisleFor({ key: "", label: ingredient.name, product: null, skipped: false });
  return (aisle && centsPerKilo[aisle] || 750) / 1000;
}

function sampleRate(sample: PriceSample) {
  const { product, unit } = sample;
  if (product.cents == null || product.cents <= 0) return null;
  const size = unit === "pièce" && product.packContents ? product.packContents.count : packageSize(product.format, unit);
  return size ? product.cents / size : null;
}

export function menuPriceEstimator(orders: Order[]) {
  const samples = new Map<string, Map<string, number>>();
  for (const order of orders) {
    const linked = new Map(order.ingredientProducts.map(item => [shoppingAssignmentKey(item.key), item.product]));
    for (const line of order.shoppingPlan ?? []) {
      if (line.need && line.product && !line.skipped) linked.set(shoppingIngredientKey({ name: line.label, unit: line.need.unit }), line.product);
    }
    for (const ingredient of shoppingIngredientsFor(order.meals)) {
      const key = shoppingIngredientKey(ingredient);
      const product = linked.get(key);
      if (!product?.id.startsWith("auchan-") || !compatibleIngredient(ingredient.name, product.name)) continue;
      const rate = sampleRate({ product, unit: ingredient.unit });
      if (rate === null) continue;
      const values = samples.get(key) ?? new Map<string, number>();
      if (values.size < 5 && !values.has(product.id)) values.set(product.id, rate);
      samples.set(key, values);
    }
  }

  return (order: Order) => {
    let catalogueItems = 0;
    let cents = 0;
    for (const ingredient of shoppingIngredientsFor(order.meals)) {
      const rates = [...(samples.get(shoppingIngredientKey(ingredient))?.values() ?? [])].sort((a, b) => a - b);
      let rate = indicativeRate(ingredient);
      if (rates.length) {
        const middle = Math.floor(rates.length / 2);
        rate = (rates[middle] + rates[Math.floor((rates.length - 1) / 2)]) / 2;
        catalogueItems++;
      }
      cents += ingredient.quantity * rate;
    }
    return { cents: cents > 0 ? Math.max(50, Math.round(cents / 50) * 50) : 0, catalogueItems };
  };
}
