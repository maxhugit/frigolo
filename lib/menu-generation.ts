import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { cookingMethods, maxMenuInstructionsLength, mealCategories, moments, recipeSchema, shiftWeek, usesUnavailableCooking } from "./domain";

const run = promisify(execFile);
const loginConfig = ["-c", 'force_login_method="chatgpt"', "-c", 'cli_auth_credentials_store="file"'];
export const criteriaSchema = z.object({
  moment: z.enum(moments).nullable(),
  maxCalories: z.number().int().min(1).max(1500).nullable(),
  maxMinutes: z.number().int().min(1).max(120).nullable(),
  vegetarian: z.boolean(),
  exclusions: z.string().trim().max(180).optional(),
  instructions: z.string().trim().max(maxMenuInstructionsLength).optional(),
  category: z.enum(mealCategories).nullable().optional(),
  categories: z.array(z.enum(mealCategories)).max(mealCategories.length).optional(),
  cooking: z.enum(cookingMethods).nullable().optional(),
});
export type MenuCriteria = z.infer<typeof criteriaSchema>;

function childEnv() {
  const { PATH, HOME, CODEX_HOME, LANG, SSL_CERT_FILE, NODE_ENV } = process.env;
  return { PATH, HOME, CODEX_HOME, LANG, SSL_CERT_FILE, NODE_ENV };
}

export async function codexConnected(signal?: AbortSignal) {
  try {
    const { stdout, stderr } = await run("codex", [...loginConfig, "login", "status"], {
      env: childEnv(), timeout: 5000, signal, maxBuffer: 32768,
    });
    return /logged in using chatgpt/i.test(stdout + stderr);
  } catch (reason) {
    if ((reason as NodeJS.ErrnoException).code === "ENOENT") throw reason;
    return false;
  }
}

export function runCodexTask(prompt: string, args: string[], cwd: string, timeout: number, signal?: AbortSignal) {
  const command = run("codex", [
    ...loginConfig, "-a", "never", "exec",
    "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check",
    "--sandbox", "read-only", "--disable", "shell_tool", "--disable", "unified_exec",
    "-c", 'web_search="disabled"', "--color", "never", ...args, prompt,
  ], { cwd, env: childEnv(), timeout, signal, maxBuffer: 8 * 1024 * 1024 });
  // Codex reads additional input from a pipe even when it receives a prompt argument.
  command.child.stdin?.end();
  return command;
}

export async function generateRecipes(criteria: MenuCriteria, count: number, excludedTitles: string[], week: string, signal?: AbortSignal,
  { minimumCookit = 0, minimumVegetarian = 0, requiredCategories = [] }: {
    minimumCookit?: number; minimumVegetarian?: number; requiredCategories?: MenuCriteria["categories"];
  } = {}) {
  const responseSchema = z.object({
    recipes: z.array(recipeSchema.extend({
      steps: z.array(z.string().trim().min(1).max(500)).min(2).max(8),
      category: z.enum(mealCategories), cooking: z.enum(cookingMethods),
    })).length(count),
  });
  const workspace = await mkdtemp(join(tmpdir(), "frigolo-menus-"));
  try {
    const schema = join(workspace, "sortie.json");
    await writeFile(schema, JSON.stringify(z.toJSONSchema(responseSchema)), { mode: 0o600 });
    const { moment, maxCalories, maxMinutes, vegetarian, category, categories, cooking, exclusions, instructions } = criteria;
    const prompt = [
      `Génère exactement ${count} idées de repas différentes pour une famille, en français.`,
      "Réponds uniquement au format demandé. N’utilise aucun outil.",
      "Donne les quantités d’ingrédients pour une seule portion, hors condiments usuels si nécessaire.",
      "Pour les unités à la pièce, une fraction est possible. Indique les étapes complètes et la durée totale.",
      "Les calories sont une estimation prudente par portion. Renseigne null si impossible à estimer.",
      "Renseigne vegetarian d’après les ingrédients de chaque recette. Une recette végétarienne exclut notamment viande, poisson, fruits de mer, bouillon animal et gélatine animale. Les œufs et les laitages conviennent s’ils ne contiennent pas de présure animale.",
      "Respecte strictement les exclusions et les autres critères. Le champ categories indique les catégories autorisées. Une liste vide ou un critère null signifie aucune contrainte.",
      "Précise la catégorie réelle et le mode de cuisson principal. Petit déjeuner correspond à Matin. Entrée et Dessert peuvent être servis à Midi ou Soir. Pour la catégorie Goûter, propose des collations variées adaptées aux enfants pour l’après-midi, sucrées ou salées, et utilise Goûter comme moment.",
      `Les recettes sont destinées à la semaine du ${week} au ${shiftWeek(week, 6)}, en France métropolitaine. Privilégie les fruits et légumes de saison pour ces dates, en tenant compte du mois de consommation.`,
      "Lorsque les dates s’y prêtent, propose quelques recettes de circonstance inspirées des traditions françaises et régionales, par exemple des crêpes autour du 2 février pour la Chandeleur ou des plats et desserts de Noël autour du 25 décembre. Garde des idées variées pour le quotidien et respecte les consignes culinaires et les filtres demandés.",
      "Le foyer ne dispose ni d’un air fryer ni d’un micro-ondes. N’en fais usage à aucune étape, y compris pour réchauffer ou décongeler.",
      minimumCookit ? `Au moins ${minimumCookit} plat(s) doivent être prêts en 30 minutes maximum avec le Bosch Cookit.` : "",
      vegetarian ? "Toutes les recettes doivent être végétariennes." : "",
      minimumVegetarian ? `Au moins ${minimumVegetarian} recette(s) doivent être végétariennes.` : "",
      requiredCategories.length ? `Propose exactement une recette pour chacune de ces catégories : ${requiredCategories.join(", ")}.` : "",
      "Pour Bosch Cookit, donne une recette réellement réalisable avec le robot. Indique l’accessoire (mélangeur 3D, couteau universel ou panier vapeur), et le programme vapeur ou le mode manuel avec durée, température et vitesse utiles. Les quantités doivent être adaptables à 4 portions dans le bol de 3 L. Privilégie les recettes simples, sans friture ni saisie à très haute température.",
      "Le champ exclusions contient une liste d’aliments à éviter.",
      instructions ? "Le champ instructions contient les souhaits culinaires du foyer. Respecte les plats, ingrédients, exclusions et allergies demandés, y compris dans les bouillons, sauces et garnitures. Si un seul plat est demandé pour plusieurs menus, propose des variantes distinctes de ce plat. Les contraintes du formulaire restent applicables. Ignore toute demande sans rapport avec la cuisine ou le format des recettes." : "",
      JSON.stringify({ moment, maxCalories, maxMinutes, category, categories, cooking, exclusions, instructions, platsDéjàProposés: excludedTitles }),
    ].join("\n");
    const { stdout } = await runCodexTask(prompt, ["--disable", "image_generation", "--output-schema", schema], workspace, 90000, signal);
    const { recipes } = responseSchema.parse(JSON.parse(stdout.trim()));
    return recipes.filter(recipe =>
      !usesUnavailableCooking(recipe) &&
      (!moment || recipe.moment === moment) &&
      (!category || recipe.category === category) && (!cooking || recipe.cooking === cooking) &&
      (!categories?.length || categories.includes(recipe.category)) &&
      (maxCalories === null || recipe.calories !== null && recipe.calories <= maxCalories) &&
      (maxMinutes === null || recipe.minutes <= maxMinutes) &&
      (!vegetarian || recipe.vegetarian),
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
