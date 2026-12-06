import { z } from "zod";
import { db } from "./database";
import { maxCustomMenusPerRequest, mealCategories, mondayInParis, recipeCategory, recipeCooking, recipeSchema, shiftWeek, usesUnavailableCooking, weeklyMenuCount, type MealCategory, type Moment, type Recipe } from "./domain";
import { codexConnected, generateRecipes } from "./menu-generation";

const batches: { moment: Moment; category: MealCategory; cookit?: number }[] = [
  { moment: "Matin", category: "Petit déjeuner" },
  { moment: "Midi", category: "Repas", cookit: 2 },
  { moment: "Soir", category: "Repas", cookit: 1 },
  { moment: "Midi", category: "Entrée" },
  { moment: "Soir", category: "Dessert" },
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

const customBatchSchema = z.array(recipeSchema).max(maxCustomMenusPerRequest);

export function readCustomWeeklyMenus(week: string) {
  return db().prepare("SELECT content FROM custom_weekly_menu_batches WHERE week = ? ORDER BY id DESC")
    .all(week).flatMap(row => customBatchSchema.parse(JSON.parse(String(row.content))));
}

export function addCustomWeeklyMenus(week: string, recipes: Recipe[]) {
  db().prepare("INSERT INTO custom_weekly_menu_batches (week, content) VALUES (?, ?)").run(week, JSON.stringify(recipes));
}

async function prepareWeek(week: string) {
  const previous = readWeeklyMenus(shiftWeek(week, -7)).recipes.map(recipe => recipe.title);
  for (const [batch, { moment, category, cookit = 0 }] of batches.entries()) {
    const state = readWeeklyMenus(week);
    if (state.completedBatches > batch) continue;
    const existing = state.recipes.map(recipe => recipe.title);
    const recipes = await generateRecipes({
      moment, category, maxCalories: null, maxMinutes: 45, vegetarian: false, exclusions: "",
    }, batchSize, [...existing, ...previous], undefined, { minimumCookit: cookit, minimumVegetarian: 1 });
    checkRecipes(recipes, batchSize, [...existing, ...previous]);
    if (recipes.filter(recipe => recipe.cooking === "Bosch Cookit" && recipe.minutes <= 30).length < cookit) {
      throw Error("Nombre de recettes rapides Cookit incomplet");
    }
    if (!recipes.some(recipe => recipe.vegetarian)) throw Error("Recette végétarienne manquante");
    db().prepare(`
      INSERT INTO weekly_menus (week, completed_batches, content) VALUES (?, ?, ?)
      ON CONFLICT(week) DO UPDATE SET completed_batches = excluded.completed_batches, content = excluded.content
      WHERE weekly_menus.completed_batches = excluded.completed_batches - 1
    `).run(week, batch + 1, JSON.stringify([...state.recipes, ...recipes]));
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

const weeklyReplacements = [
  { category: "Repas", cooking: "Bosch Cookit", moment: "Soir" },
  { category: "Entrée", moment: "Midi" },
  { category: "Dessert", moment: "Soir" },
] as const;

function matchesReplacement(recipe: Recipe, requirement: typeof weeklyReplacements[number]) {
  return recipeCategory(recipe) === requirement.category &&
    (!("cooking" in requirement) || recipeCooking(recipe) === requirement.cooking && recipe.minutes <= 30);
}

export function weeklyMenusPending(week: string) {
  const { completedBatches, recipes } = readWeeklyMenus(week);
  return completedBatches < batches.length || recipes.some(usesUnavailableCooking) ||
    weeklyReplacements.some(requirement => recipes.filter(recipe => matchesReplacement(recipe, requirement)).length < 3) ||
    vegetarianSlots(recipes).length > 0;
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
  }, slots.length, excluded, undefined, { requiredCategories: categories });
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
    }, 1, excluded);
    checkRecipes(replacements, 1, excluded);
    retained[index] = replacements[0];
  }
  if (retained.some((recipe, index) => recipe !== recipes[index])) {
    db().prepare("UPDATE weekly_menus SET content = ? WHERE week = ? AND content = ?")
      .run(JSON.stringify(retained), week, JSON.stringify(recipes));
  }
}

async function fillNewCategories(week: string) {
  for (const requirement of weeklyReplacements) {
    const { recipes } = readWeeklyMenus(week);
    const missing = 3 - recipes.filter(recipe => matchesReplacement(recipe, requirement)).length;
    if (missing <= 0) continue;
    const previous = readWeeklyMenus(shiftWeek(week, -7)).recipes;
    const excluded = [...recipes, ...previous].map(recipe => recipe.title);
    const additions = await generateRecipes({
      ...requirement, maxCalories: null, maxMinutes: "cooking" in requirement ? 30 : 45, vegetarian: false, exclusions: "",
    }, missing, excluded);
    checkRecipes(additions, missing, excluded);
    const retained = [...recipes];
    for (const recipe of additions) {
      const index = retained.findLastIndex(item => recipeCategory(item) === "Repas" && recipeCooking(item) !== "Bosch Cookit");
      if (index < 0) throw Error("Aucun menu à remplacer");
      retained[index] = recipe;
    }
    db().prepare("UPDATE weekly_menus SET content = ? WHERE week = ? AND content = ?")
      .run(JSON.stringify(retained), week, JSON.stringify(recipes));
  }
}

export function startWeeklyMenus() {
  async function refresh() {
    try {
      const current = mondayInParis();
      const weeks = [shiftWeek(current, 7), current];
      const missing = weeks.filter(weeklyMenusPending);
      if (missing.length && await codexConnected()) {
        for (const week of missing) {
          await prepareWeek(week);
          await replaceUnavailableRecipes(week);
          await fillNewCategories(week);
          await fillVegetarianMenus(week);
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
