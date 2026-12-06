import { ingredientsFor, productSearchText, type Meal, type Recipe } from "./domain";

type Ingredient = Recipe["ingredients"][number];
type IngredientIdentity = Pick<Ingredient, "name" | "unit">;

const ingredientGroups = [
  ["Beurre doux", "Beurre", "Beurre fondu", "Beurre froid", "Beurre doux fondu", "Beurre doux froid", "Beurre doux mou", "Beurre doux ramolli"],
  ["Beurre demi-sel", "Beurre demi sel", "Beurre demi-sel fondu", "Beurre demi-sel mou"],
  ["Pomme de terre", "Pommes de terre", "Pomme de terre épluchée", "Pommes de terre épluchées", "Pomme de terre pelée", "Pommes de terre pelées"],
  ["Patate douce", "Patates douces", "Patate douce épluchée", "Patates douces épluchées", "Patate douce pelée", "Patates douces pelées"],
  ["Œuf", "Œufs", "Œuf battu", "Œufs battus", "Œuf entier", "Œufs entiers", "Œuf de poule", "Œufs de poule"],
  ["Oignon jaune", "Oignons jaunes", "Oignon", "Oignons", "Oignon jaune épluché", "Oignons jaunes épluchés"],
  ["Échalote", "Échalotes", "Échalote épluchée", "Échalotes épluchées"],
  ["Haricots verts", "Haricot vert", "Haricots verts équeutés", "Haricot vert équeuté"],
  ["Courgette", "Courgettes", "Courgette épluchée", "Courgettes épluchées"],
  ["Carotte", "Carottes", "Carotte épluchée", "Carottes épluchées", "Carotte pelée", "Carottes pelées"],
  ["Brocoli", "Brocolis", "Brocoli en fleurettes", "Brocolis en fleurettes"],
  ["Céleri-rave", "Céleri rave", "Céleri-rave épluché", "Céleri rave épluché"],
  ["Riz basmati", "Riz basmati cru", "Riz basmati sec"],
  ["Tomates concassées", "Tomate concassée", "Tomates concassées en conserve", "Tomate concassée en conserve"],
  ["Orange non traitée", "Oranges non traitées", "Orange non traitée après récolte", "Oranges non traitées après récolte"],
  ["Clémentine non traitée", "Clémentines non traitées", "Clémentine non traitée après récolte", "Clémentines non traitées après récolte"],
  ["Banane", "Bananes", "Banane pelée", "Bananes pelées"],
  ["Poire", "Poires", "Poire pelée et épépinée", "Poires pelées et épépinées"],
] as const;

function normalizedName(name: string) {
  return name.normalize("NFC").toLocaleLowerCase("fr").trim().replace(/\s+/g, " ")
    .replace(/[’‘]/g, "'").replace(/[‐‑]/g, "-").replace(/œ/g, "oe");
}

const groupsByName = new Map<string, readonly [string, ...string[]]>(
  ingredientGroups.flatMap(group => group.map(name => [productSearchText(normalizedName(name)), group])),
);

function groupFor(name: string) {
  return groupsByName.get(productSearchText(normalizedName(name)));
}

export function shoppingIngredientName(name: string) {
  return groupFor(name)?.[0] ?? name;
}

export function shoppingIngredientNames(name: string) {
  return groupFor(name) ?? [name];
}

export function shoppingIngredientKey({ name, unit }: IngredientIdentity) {
  return normalizedName(shoppingIngredientName(name)) + "|" + unit;
}

export function shoppingAssignmentKey(key: string) {
  const raw = key.replace(/^ingredient:/, "");
  const separator = raw.lastIndexOf("|");
  if (separator < 0) return raw;
  const unit = raw.slice(separator + 1);
  return unit === "g" || unit === "ml" || unit === "pièce"
    ? shoppingIngredientKey({ name: raw.slice(0, separator), unit }) : raw;
}

export function shoppingIngredientsFor(meals: readonly Pick<Meal, "recipe" | "portions">[]) {
  const totals = new Map<string, Ingredient>();
  for (const ingredient of ingredientsFor(meals)) {
    const key = shoppingIngredientKey(ingredient);
    const previous = totals.get(key);
    totals.set(key, { ...ingredient, name: previous?.name ?? shoppingIngredientName(ingredient.name),
      quantity: (previous?.quantity ?? 0) + ingredient.quantity });
  }
  return [...totals.values()].sort((a, b) => a.name.localeCompare(b.name, "fr"));
}
