import { z } from "zod";
import { db } from "./database";
import { mondayInParis, recipeSchema, shiftWeek, weeklyMenuCount, type Moment } from "./domain";
import { codexConnected, generateRecipes } from "./menu-generation";

const batchMoments: Moment[] = ["Matin", "Midi", "Soir", "Midi", "Soir"];
const batchSize = weeklyMenuCount / batchMoments.length;
const recipesSchema = z.array(recipeSchema).max(weeklyMenuCount);
const retryDelay = 15 * 60 * 1000;

export function readWeeklyMenus(week: string) {
  const row = db().prepare("SELECT completed_batches, content FROM weekly_menus WHERE week = ?").get(week);
  return row ? {
    completedBatches: Number(row.completed_batches),
    recipes: recipesSchema.parse(JSON.parse(String(row.content))),
  } : { completedBatches: 0, recipes: [] };
}

async function prepareWeek(week: string) {
  const previous = readWeeklyMenus(shiftWeek(week, -7)).recipes.map(recipe => recipe.title);
  for (let batch = 0; batch < batchMoments.length; batch++) {
    const state = readWeeklyMenus(week);
    if (state.completedBatches > batch) continue;
    const existing = state.recipes.map(recipe => recipe.title);
    const recipes = await generateRecipes({
      moment: batchMoments[batch], maxCalories: null, maxMinutes: 45, vegetarian: false, exclusions: "",
    }, batchSize, [...existing, ...previous]);
    const titles = new Set([...existing, ...previous].map(title => title.normalize("NFC").toLocaleLowerCase("fr")));
    for (const recipe of recipes) {
      const title = recipe.title.normalize("NFC").toLocaleLowerCase("fr");
      if (titles.has(title)) throw Error("Menu déjà proposé");
      titles.add(title);
    }
    if (recipes.length !== batchSize) throw Error("Nombre de menus incomplet");
    db().prepare(`
      INSERT INTO weekly_menus (week, completed_batches, content) VALUES (?, ?, ?)
      ON CONFLICT(week) DO UPDATE SET completed_batches = excluded.completed_batches, content = excluded.content
      WHERE weekly_menus.completed_batches = excluded.completed_batches - 1
    `).run(week, batch + 1, JSON.stringify([...state.recipes, ...recipes]));
  }
}

export function startWeeklyMenus() {
  async function refresh() {
    try {
      const current = mondayInParis();
      const weeks = [shiftWeek(current, 7), current];
      const missing = weeks.filter(week => readWeeklyMenus(week).completedBatches < batchMoments.length);
      if (missing.length && await codexConnected()) {
        for (const week of missing) await prepareWeek(week);
      }
    } catch (reason) {
      console.warn("Frigolo : suggestions hebdomadaires à réessayer", (reason as NodeJS.ErrnoException).code ?? (reason as Error).name);
    } finally {
      setTimeout(() => void refresh(), retryDelay).unref();
    }
  }
  setTimeout(() => void refresh(), 500).unref();
}
