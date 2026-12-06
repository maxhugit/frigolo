import { z } from "zod";
import { maxMenuInstructionsLength, recipeSchema, type Recipe } from "./domain";

export const recipeQuestionSchema = z.string().trim().min(1).max(maxMenuInstructionsLength);
export const recipeAnswerSchema = z.string().trim().min(1).max(2500);
export const recipeTurnSchema = z.object({ question: recipeQuestionSchema, answer: recipeAnswerSchema });
export const maxRecipeTurns = 6;

export function sameRecipe(first: Recipe, second: Recipe) {
  return JSON.stringify(recipeSchema.parse(first)) === JSON.stringify(recipeSchema.parse(second));
}
