import type { ReactNode } from "react";
import { ingredientKey, ingredientsFor, quantity, recipeCategory, recipeCooking, type Meal } from "@/lib/domain";
import { shoppingIngredientKey } from "@/lib/shopping-ingredients";

export function RecipeDetails({ meal, highlightedIngredient, stepsContent }: {
  meal: Pick<Meal, "recipe" | "portions">;
  highlightedIngredient?: string;
  stepsContent?: ReactNode;
}) {
  const { recipe, portions } = meal;
  const cooking = recipeCooking(recipe);
  return <>
    <p className="muted">{recipeCategory(recipe)} · {portions} {portions === 1 ? "portion" : "portions"} · {recipe.minutes} min
      {cooking && ` · ${cooking}`}</p>
    <h3>Ingrédients</h3>
    <ul>{ingredientsFor([meal]).map(item => {
      const key = ingredientKey(item);
      const text = `${quantity(item.quantity)} ${item.unit} · ${item.name}`;
      return <li key={key}>{highlightedIngredient && shoppingIngredientKey(item) === highlightedIngredient ? <mark>{text}</mark> : text}</li>;
    })}</ul>
    <h3>Préparation</h3>
    {stepsContent ?? (recipe.steps?.length ? <ol>{recipe.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
      : <p>Cette recette ne contient pas d’étapes de préparation.</p>)}
  </>;
}
