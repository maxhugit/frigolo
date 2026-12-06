"use client";

import { Check, Send } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { maxMenuInstructionsLength, recipeMoment, recipeSchema, suggestionSchema, type Recipe, type Suggestion } from "@/lib/domain";
import { cookingMealSchema, cookingProgress, type CookingMeal, type CookingProgress } from "@/lib/cooking-planner";
import { maxRecipeTurns, recipeAnswerSchema, sameRecipe, type recipeTurnSchema } from "@/lib/recipe-personalization";
import { Modal } from "./modal";
import { RecipeDetails } from "./recipe-details";

const endpoint = "/api/suggestions/personnaliser";
const answerSchema = z.object({ answer: recipeAnswerSchema, recipe: recipeSchema.nullable(), portions: z.number().int().min(1).max(20).nullable().optional() });
const savedSchema = z.object({ recipe: suggestionSchema });
const adaptedSchema = z.object({ recipe: recipeSchema, progress: cookingProgress });

async function exchange(method: "POST" | "PUT", data: unknown, signal: AbortSignal) {
  const response = await fetch(endpoint, { method, signal, redirect: "manual", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data) });
  if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) {
    throw Error("Ta session Frigolo a expiré. Recharge l’application pour te reconnecter.");
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) throw Error(typeof result?.error === "string" ? result.error : "La personnalisation est indisponible.");
  return result;
}

type ExistingRecipe = { directId?: undefined; original: Recipe; week: string; closed: string | null };
type Props = { portions: number; open?: boolean; onClose: () => void } & (
  ExistingRecipe & { cooking?: undefined; onSaved: (recipe: Suggestion) => void } |
  ExistingRecipe & { cooking: { purchaseId?: string; mealId: string }; onSaved: (recipe: Recipe, progress: CookingProgress) => void } |
  { directId: string; original?: undefined; week?: undefined; closed?: undefined; cooking?: undefined; onSaved: (meal: CookingMeal) => void }
);

export function RecipePersonalization(props: Props) {
  const { original, portions, week, closed, open = true, cooking, directId, onClose } = props;
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<z.infer<typeof recipeTurnSchema>[]>([]);
  const [draft, setDraft] = useState<{ recipe: Recipe; original: Recipe | null; portions: number } | null>(null);
  const [busy, setBusy] = useState<"question" | "save" | null>(null);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (open && turns.length) content.current?.scrollTo(0, content.current.scrollHeight);
  }, [open, turns]);

  function close() {
    request.current?.abort();
    request.current = null;
    setBusy(null);
    setError("");
    onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy("question");
    setError("");
    try {
      const base = draft?.original ?? original ?? null;
      const conversation = { current: draft?.recipe ?? original ?? null,
        portions: draft?.portions ?? portions, question: text, history: turns.slice(-maxRecipeTurns) };
      const context = directId ? { ...conversation, direct: true } : { ...conversation, week, original: base, cooking };
      const { answer, recipe, portions: suggestedPortions } = answerSchema.parse(await exchange("POST", context, controller.signal));
      if (controller.signal.aborted) return;
      setTurns(items => [...items, { question: text, answer }]);
      if (recipe) setDraft(base && sameRecipe(recipe, base) ? null : {
        recipe, original: base, portions: suggestedPortions ?? conversation.portions,
      });
      setQuestion("");
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof z.ZodError ? "La réponse reçue est illisible."
        : reason instanceof Error ? reason.message : "Frigolo n’a pas pu obtenir une réponse.");
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  async function save() {
    if (!draft || closed || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy("save");
    setError("");
    try {
      const input = directId ? { direct: true, id: directId, recipe: draft.recipe, portions: draft.portions }
        : { week, original: draft.original, recipe: draft.recipe, cooking };
      const result = await exchange("PUT", input, controller.signal);
      if (controller.signal.aborted) return;
      if (props.directId !== undefined) {
        props.onSaved(cookingMealSchema.parse(result));
      } else if (props.cooking) {
        const { recipe, progress } = adaptedSchema.parse(result);
        setDraft(null);
        props.onSaved(recipe, progress);
      } else {
        props.onSaved(savedSchema.parse(result).recipe);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof z.ZodError ? "La recette enregistrée est illisible."
        : reason instanceof Error ? reason.message : "Impossible d’enregistrer la variante.");
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  if (!open) return null;
  const availableIngredients = cooking && original ? [...new Set((draft?.recipe ?? original).ingredients.map(item => item.name))] : [];
  return <Modal title={directId ? "Recette en direct" : cooking ? "Aide de Frigolo" : "Personnaliser le menu"} className="recipe-personalization-dialog"
    onClose={close} closeDisabled={busy === "save"}>
    <div className="recipe-personalization-scroll" ref={content} role="region" aria-label="Échanges et proposition">
      {original && <p className="muted small">{original.title} · {portions} {portions === 1 ? "portion" : "portions"}</p>}
      <div className="recipe-turns" role="log" aria-label="Échanges avec Frigolo">
        {turns.map((turn, index) => <div className="recipe-turn" key={index}>
          <p className="recipe-question">{turn.question}</p>
          <p className="recipe-answer">{turn.answer}</p>
        </div>)}
      </div>
      {draft && <section className="recipe-adaptation">
        <h3>Proposition · {draft.recipe.title}</h3>
        {directId && <p className="muted small">Aujourd’hui · {recipeMoment(draft.recipe)}</p>}
        <details><summary>Relire les ingrédients et la préparation</summary>
          <div className="recipe-detail"><RecipeDetails meal={{ recipe: draft.recipe, portions: draft.portions }} /></div>
        </details>
      </section>}
    </div>
    <form className="dialog-form recipe-personalization-form" onSubmit={submit}>
      {!!availableIngredients.length && <select aria-label="Ingrédient manquant" value="" disabled={Boolean(busy)} onChange={event => {
        const ingredient = event.target.value;
        if (!ingredient) return;
        const prompt = `Il me manque ${ingredient}. Propose-moi un remplacement et adapte les quantités et la préparation.`;
        setQuestion(previous => [prompt, previous].filter(Boolean).join(" ").slice(0, maxMenuInstructionsLength));
        field.current?.focus();
      }}>
        <option value="">Ingrédient manquant</option>
        {availableIngredients.map(ingredient => <option key={ingredient}>{ingredient}</option>)}
      </select>}
      <label>{directId ? "Ingrédients disponibles et consignes" : "Question ou modification"}
        <textarea ref={field} value={question} onChange={event => setQuestion(event.target.value)} rows={2}
          maxLength={maxMenuInstructionsLength} disabled={Boolean(busy)} required
          placeholder={directId ? "Par exemple, deux œufs, une tomate et du pain pour ce midi." :
            cooking ? "Par exemple, puis-je remplacer le beurre par de l’huile d’olive ?" :
            "Par exemple, remplace les pommes de terre ou précise la cuisson."} />
      </label>
      {error && <p className="error small" role="alert">{error}</p>}
      {busy && <p className="muted small" role="status">{busy === "question" ? "Frigolo prépare sa réponse…" :
        directId ? "Ajout au planning…" : cooking ? "Mise à jour du repas…" : "Enregistrement de la variante…"}</p>}
      {draft && closed && <p className="muted small">{closed}</p>}
      <div className="recipe-personalization-actions">
        <button type="submit" className={draft && !closed ? "button" : "button primary"}
          disabled={Boolean(busy) || !question.trim()}><Send size={16} aria-hidden="true" /> Envoyer</button>
        {draft && !closed && <button type="button" className="button primary" disabled={Boolean(busy)} onClick={() => void save()}>
          <Check size={16} aria-hidden="true" /> {directId ? "Ajouter au planning" : cooking ? "Appliquer au repas" : "Enregistrer la variante"}
        </button>}
      </div>
    </form>
  </Modal>;
}
