import { z } from "zod";
import { db } from "./database";
import { automaticMenuWeeks, customRecipeSchema, maxCustomMenusPerRequest, mealCategories, mondayInParis, recipeCategory, recipeCooking, recipeSchema, shiftWeek, usesUnavailableCooking, weeklyMenuCount, type MealCategory, type Moment, type Recipe } from "./domain";
import { codexConnected, generateRecipes } from "./menu-generation";

const batches: { moment: Moment; category: MealCategory; cookit?: number }[] = [
  { moment: "Matin", category: "Petit déjeuner" },
  { moment: "Midi", category: "Entrée" },
  { moment: "Midi", category: "Repas", cookit: 2 },
  { moment: "Soir", category: "Repas", cookit: 1 },
  { moment: "Soir", category: "Dessert" },
  { moment: "Goûter", category: "Goûter" },
];
const batchSize = weeklyMenuCount / batches.length;
const recipesSchema = z.array(recipeSchema).max(weeklyMenuCount);
const retryDelay = 15 * 60 * 1000;

export function readWeeklyMenus(week: string) {
  const row = db().prepare("SELECT completed_batches, content FROM weekly_menus WHERE week = ?").get(week);
  return row ? {
    completedBatches: Number(row.completed_batches),
    recipes: recipesSchema.parse(JSON.parse(String(row.content))),
  } : { completedBatches: 0, recipes: [] };
}

const customBatchSchema = z.array(customRecipeSchema).max(maxCustomMenusPerRequest);

export function readCustomWeeklyMenus(week: string) {
  return db().prepare("SELECT content FROM custom_weekly_menu_batches WHERE week = ? ORDER BY id DESC")
    .all(week).flatMap(row => customBatchSchema.parse(JSON.parse(String(row.content))));
}

export function addCustomWeeklyMenus(week: string, recipes: z.infer<typeof customBatchSchema>) {
  db().prepare("INSERT INTO custom_weekly_menu_batches (week, content) VALUES (?, ?)").run(week, JSON.stringify(recipes));
}

async function prepareWeek(week: string) {
  const neighbours = [-14, -7, 7, 14].flatMap(offset =>
    readWeeklyMenus(shiftWeek(week, offset)).recipes.map(recipe => recipe.title));
  for (const { moment, category, cookit = 0 } of batches) {
    const state = readWeeklyMenus(week);
    const matches = state.recipes.filter(recipe => recipeCategory(recipe) === category &&
      (category !== "Repas" || recipe.moment === moment) && !usesUnavailableCooking(recipe));
    const count = Math.min(batchSize - matches.length, weeklyMenuCount - state.recipes.length);
    if (count <= 0) continue;
    const minimumCookit = Math.min(count, Math.max(0, cookit - matches.filter(recipe =>
      recipeCooking(recipe) === "Bosch Cookit" && recipe.minutes <= 30).length));
    const minimumVegetarian = matches.some(recipe => recipe.vegetarian) ? 0 : 1;
    const excluded = [...state.recipes.map(recipe => recipe.title), ...neighbours];
    const recipes = await generateRecipes({
      moment, category, maxCalories: null, maxMinutes: 45, vegetarian: false, exclusions: "",
    }, count, excluded, week, undefined, { minimumCookit, minimumVegetarian });
    checkRecipes(recipes, count, excluded);
    if (recipes.filter(recipe => recipe.cooking === "Bosch Cookit" && recipe.minutes <= 30).length < minimumCookit) {
      throw Error("Nombre de recettes rapides Cookit incomplet");
    }
    if (minimumVegetarian && !recipes.some(recipe => recipe.vegetarian)) throw Error("Recette végétarienne manquante");
    db().prepare(`
      INSERT INTO weekly_menus (week, completed_batches, content) VALUES (?, ?, ?)
      ON CONFLICT(week) DO UPDATE SET completed_batches = excluded.completed_batches, content = excluded.content
      WHERE weekly_menus.completed_batches = excluded.completed_batches - 1
    `).run(week, state.completedBatches + 1, JSON.stringify([...state.recipes, ...recipes]));
  }
}

function checkRecipes(recipes: Recipe[], expected: number, excluded: string[]) {
  if (recipes.length !== expected) throw Error("Nombre de menus incomplet");
  const normalize = (title: string) => title.normalize("NFC").toLocaleLowerCase("fr");
  const titles = new Set(excluded.map(normalize));
  for (const recipe of recipes) {
    const title = normalize(recipe.title);
    if (titles.has(title)) throw Error("Menu déjà proposé");
    titles.add(title);
  }
}

export function weeklyMenusPending(week: string) {
  const { recipes } = readWeeklyMenus(week);
  return recipes.length < weeklyMenuCount || recipes.some(usesUnavailableCooking) || vegetarianSlots(recipes).length > 0;
}

function vegetarianSlots(recipes: Recipe[]) {
  return mealCategories.flatMap(category => {
    if (recipes.some(recipe => recipeCategory(recipe) === category && recipe.vegetarian && !usesUnavailableCooking(recipe))) return [];
    const index = recipes.findLastIndex(recipe => recipeCategory(recipe) === category && recipeCooking(recipe) !== "Bosch Cookit");
    return index >= 0 ? [{ category, index }] : [];
  });
}

async function fillVegetarianMenus(week: string) {
  const { recipes } = readWeeklyMenus(week);
  const slots = vegetarianSlots(recipes);
  if (!slots.length) return;
  const categories = slots.map(slot => slot.category);
  const excluded = [...recipes, ...readWeeklyMenus(shiftWeek(week, -7)).recipes].map(recipe => recipe.title);
  const additions = await generateRecipes({
    moment: null, categories, maxCalories: null, maxMinutes: 45, vegetarian: true, exclusions: "",
  }, slots.length, excluded, week, undefined, { requiredCategories: categories });
  checkRecipes(additions, slots.length, excluded);
  const retained = [...recipes];
  for (const { category, index } of slots) {
    const recipe = additions.find(item => recipeCategory(item) === category && item.vegetarian);
    if (!recipe) throw Error("Recette végétarienne manquante pour la catégorie");
    retained[index] = recipe;
  }
  db().prepare("UPDATE weekly_menus SET content = ? WHERE week = ? AND content = ?")
    .run(JSON.stringify(retained), week, JSON.stringify(recipes));
}

async function replaceUnavailableRecipes(week: string) {
  const { recipes } = readWeeklyMenus(week);
  const retained = [...recipes];
  for (const [index, recipe] of recipes.entries()) {
    if (!usesUnavailableCooking(recipe)) continue;
    const excluded = retained.map(item => item.title);
    const cookit = recipeCooking(recipe) === "Bosch Cookit";
    const replacements = await generateRecipes({
      moment: recipe.moment, category: recipeCategory(recipe), cooking: cookit ? "Bosch Cookit" : null,
      maxCalories: null, maxMinutes: cookit ? 30 : 45, vegetarian: recipe.vegetarian, exclusions: "",
    }, 1, excluded, week);
    checkRecipes(replacements, 1, excluded);
    retained[index] = replacements[0];
  }
  if (retained.some((recipe, index) => recipe !== recipes[index])) {
    db().prepare("UPDATE weekly_menus SET content = ? WHERE week = ? AND content = ?")
      .run(JSON.stringify(retained), week, JSON.stringify(recipes));
  }
}

export function startWeeklyMenus() {
  async function refresh() {
    try {
      const current = mondayInParis();
      const weeks = automaticMenuWeeks(current);
      const missing = weeks.filter(weeklyMenusPending);
      if (missing.length && await codexConnected()) {
        for (const week of missing) {
          try {
            await replaceUnavailableRecipes(week);
            await prepareWeek(week);
            await fillVegetarianMenus(week);
          } catch (reason) {
            console.warn("Frigolo : suggestions hebdomadaires à réessayer", week,
              (reason as NodeJS.ErrnoException).code ?? (reason as Error).name);
          }
        }
      }
    } catch (reason) {
      console.warn("Frigolo : suggestions hebdomadaires à réessayer", (reason as NodeJS.ErrnoException).code ?? (reason as Error).name);
    } finally {
      setTimeout(() => void refresh(), retryDelay).unref();
    }
  }
  setTimeout(() => void refresh(), 500).unref();
}
