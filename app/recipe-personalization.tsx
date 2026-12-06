"use client";

import { Check, Send } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { maxMenuInstructionsLength, recipeSchema, suggestionSchema, type Recipe, type Suggestion } from "@/lib/domain";
import { maxRecipeTurns, recipeAnswerSchema, sameRecipe, type recipeTurnSchema } from "@/lib/recipe-personalization";
import { Modal } from "./modal";
import { RecipeDetails } from "./recipe-details";

const endpoint = "/api/suggestions/personnaliser";
const answerSchema = z.object({ answer: recipeAnswerSchema, recipe: recipeSchema.nullable() });
const savedSchema = z.object({ recipe: suggestionSchema });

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

export function RecipePersonalization({ original, portions, week, closed, onClose, onSaved }: {
  original: Recipe; portions: number; week: string; closed: string | null;
  onClose: () => void; onSaved: (recipe: Suggestion) => void;
}) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<z.infer<typeof recipeTurnSchema>[]>([]);
  const [draft, setDraft] = useState<Recipe | null>(null);
  const [busy, setBusy] = useState<"question" | "save" | null>(null);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (turns.length) content.current?.scrollTo(0, content.current.scrollHeight);
  }, [turns]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy("question");
    setError("");
    try {
      const { answer, recipe } = answerSchema.parse(await exchange("POST", {
        week, original, current: draft ?? original, portions, question: text, history: turns.slice(-maxRecipeTurns),
      }, controller.signal));
      if (controller.signal.aborted) return;
      setTurns(items => [...items, { question: text, answer }]);
      if (recipe) setDraft(sameRecipe(recipe, original) ? null : recipe);
      setQuestion("");
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof z.ZodError ? "La réponse reçue est illisible."
        : reason instanceof Error ? reason.message : "Frigolo n’a pas pu obtenir une réponse.");
    } finally {
      request.current = null;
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
      const { recipe } = savedSchema.parse(await exchange("PUT", { week, original, recipe: draft }, controller.signal));
      if (!controller.signal.aborted) onSaved(recipe);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof z.ZodError ? "La recette enregistrée est illisible."
        : reason instanceof Error ? reason.message : "Impossible d’enregistrer la variante.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  return <Modal title="Personnaliser le menu" className="recipe-personalization-dialog" onClose={onClose} closeDisabled={busy === "save"}>
    <div className="recipe-personalization-scroll" ref={content} role="region" aria-label="Échanges et proposition">
      <p className="muted small">{original.title} · {portions} {portions === 1 ? "portion" : "portions"}</p>
      <div className="recipe-turns" role="log" aria-label="Échanges avec Frigolo">
        {turns.map((turn, index) => <div className="recipe-turn" key={index}>
          <p className="recipe-question">{turn.question}</p>
          <p className="recipe-answer">{turn.answer}</p>
        </div>)}
      </div>
      {draft && <section className="recipe-adaptation">
        <h3>Proposition · {draft.title}</h3>
        <details><summary>Relire les ingrédients et la préparation</summary>
          <div className="recipe-detail"><RecipeDetails meal={{ recipe: draft, portions }} /></div>
        </details>
      </section>}
    </div>
    <form className="dialog-form recipe-personalization-form" onSubmit={submit}>
      <label>Question ou modification
        <textarea value={question} onChange={event => setQuestion(event.target.value)} rows={2}
          maxLength={maxMenuInstructionsLength} disabled={Boolean(busy)} required
          placeholder="Par exemple, remplace les pommes de terre ou précise la cuisson." />
      </label>
      {error && <p className="error small" role="alert">{error}</p>}
      {busy && <p className="muted small" role="status">{busy === "question" ? "Frigolo prépare sa réponse…" : "Enregistrement de la variante…"}</p>}
      {draft && closed && <p className="muted small">{closed}</p>}
      <div className="recipe-personalization-actions">
        <button type="submit" className={draft && !closed ? "button" : "button primary"}
          disabled={Boolean(busy) || !question.trim()}><Send size={16} aria-hidden="true" /> Envoyer</button>
        {draft && !closed && <button type="button" className="button primary" disabled={Boolean(busy)} onClick={() => void save()}>
          <Check size={16} aria-hidden="true" /> Enregistrer la variante
        </button>}
      </div>
    </form>
  </Modal>;
}
