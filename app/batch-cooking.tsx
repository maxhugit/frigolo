"use client";

import { ArrowDown, ArrowLeft, Check, ChefHat, Timer } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { nextCookingStep, suggestBatchStep, type BatchSuggestion } from "@/lib/batch-cooking";
import { cookingDateLabel, cookingDayName, cookingMealKey, type CookingChange, type CookingMeal } from "@/lib/cooking-planner";
import { ingredientKey, ingredientsFor, moments, quantity, recipeCooking, shiftWeek } from "@/lib/domain";
import { CookingMealImage, CookingSteps } from "./cooking-recipe";
import { RecipeDetails } from "./recipe-details";
import { useScreenWakeLock } from "./use-screen-wake-lock";

const sessionKey = "frigolo-batch-cooking";
const batchSession = z.object({ selection: z.array(z.string()), timers: z.record(z.string(), z.number().finite()) });
type BatchSession = z.infer<typeof batchSession>;
type ChangeMeal = (item: CookingMeal, action: CookingChange) => void;

function readSession(): BatchSession {
  try { return batchSession.parse(JSON.parse(sessionStorage.getItem(sessionKey) ?? "null")); }
  catch { return { selection: [], timers: {} }; }
}

function mealDate(item: CookingMeal) {
  const slot = item.progress.slot;
  if (!slot) return "À planifier";
  const date = new Date(slot.date + "T00:00:00Z");
  return `${cookingDayName.format(date)} ${cookingDateLabel.format(date)} · ${slot.moment}`;
}

function compareMeals(a: CookingMeal, b: CookingMeal) {
  const left = a.progress.slot;
  const right = b.progress.slot;
  if (!left || !right) return Number(Boolean(right)) - Number(Boolean(left));
  return left.date.localeCompare(right.date) || moments.indexOf(left.moment) - moments.indexOf(right.moment);
}

function timerLabel(ms: number) {
  if (ms <= 0) return "Terminé";
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function recipeDuration(seconds: number) {
  const rounded = Math.ceil(seconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor(rounded % 3600 / 60);
  const rest = rounded % 60;
  return [hours && `${hours} h`, minutes && `${minutes} min`, rest && `${rest} s`].filter(Boolean).join(" ");
}

function showMeal(item: CookingMeal, nextStep = false) {
  const id = cookingMealKey(item);
  const meal = document.getElementById(`batch-${id}`);
  const target = nextStep ? meal?.querySelector(".batch-next") ?? meal : meal;
  target?.scrollIntoView({ block: "start" });
}

function BatchAdvice({ advice }: { advice: BatchSuggestion }) {
  if (!("step" in advice)) {
    const checking = advice.kind === "check";
    return <aside className="batch-advice" data-check={checking || undefined} aria-label="Conseil de la séance">
      <div role="status"><strong>{checking ? "Minuteur terminé, vérifie le plat" : "Prochaine vérification"}</strong>
        <p>{advice.timing.meal.recipe.title}</p></div>
      <button type="button" className="button" onClick={() => showMeal(advice.timing)}>Voir le plat <ArrowDown size={16} aria-hidden="true" /></button>
    </aside>;
  }
  const { step } = advice;
  const reason = advice.kind === "parallel" ? `Pendant le minuteur de ${advice.timing.meal.recipe.title}`
    : "Commence par ce plat";
  const detail = advice.kind === "parallel"
    ? advice.seconds && recipeDuration(advice.seconds)
    : advice.cooking
      ? `${advice.cooking.index === step.index ? "Cuisson" : "Cuisson à préparer"} · ${recipeDuration(advice.cooking.seconds)}`
      : `${step.item.meal.recipe.minutes} min pour la recette`;
  return <aside className="batch-advice" aria-label="Conseil de la séance">
    <div role="status"><strong>{reason}</strong>
      <p>{step.item.meal.recipe.title}{detail && ` · ${detail}`}</p>
      <p className="batch-advice-step">Étape {step.index + 1} · {step.text}</p>
    </div>
    <button type="button" className="button" onClick={() => showMeal(step.item, true)}>Voir l’étape <ArrowDown size={16} aria-hidden="true" /></button>
  </aside>;
}

function sharedIngredients(items: CookingMeal[]) {
  const uses = new Map<string, number>();
  const meals = items.map(item => item.meal);
  for (const meal of meals) {
    for (const ingredient of ingredientsFor([meal])) {
      const key = ingredientKey(ingredient);
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  return ingredientsFor(meals).filter(ingredient => (uses.get(ingredientKey(ingredient)) ?? 0) > 1);
}

function BatchMeal({ entry, busy, timer, startTimer, stopTimer, change }: {
  entry: CookingMeal; busy: boolean; timer?: number;
  startTimer: (minutes: number) => void; stopTimer: () => void; change: ChangeMeal;
}) {
  const { meal, progress } = entry;
  const title = meal.recipe.title;
  const cooking = recipeCooking(meal.recipe);
  const done = progress.status === "done";
  const steps = meal.recipe.steps ?? [];
  const next = nextCookingStep(entry);

  function timeMeal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const minutes = Number(new FormData(event.currentTarget).get("minutes"));
    if (Number.isInteger(minutes) && minutes > 0 && minutes <= 1440) startTimer(minutes);
  }

  return <article className="surface batch-meal" id={`batch-${cookingMealKey(entry)}`} aria-label={title}>
    <header className="batch-meal-heading">
      <CookingMealImage key={entry.photo} item={entry} />
      <div>
        <h2>{title}</h2>
        <p className="muted small">{meal.portions} {meal.portions === 1 ? "portion" : "portions"} · {mealDate(entry)}{cooking && ` · ${cooking}`}</p>
        {done ? <strong className="cooking-done"><Check size={16} aria-hidden="true" /> Réalisé</strong> :
          steps.length > 0 && <p className="muted small" role="status">{progress.checked.length}/{steps.length} étapes cochées</p>}
      </div>
    </header>
    {!done && <>
      {next >= 0 ? <div className="batch-next">
        <h3>Étape {next + 1} sur {steps.length}</h3>
        <p>{steps[next]}</p>
        <button type="button" className="button" disabled={busy}
          onClick={() => change(entry, { action: "step", index: next, checked: true })}><Check size={16} /> Cocher l’étape</button>
      </div> : steps.length > 0 && <p className="cooking-done">Toutes les étapes sont cochées.</p>}
      {timer === undefined ? <form className="batch-timer-form" onSubmit={timeMeal}>
        <label><span className="sr-only">Durée du minuteur en minutes</span>
          <input name="minutes" type="number" inputMode="numeric" min="1" max="1440" step="1" required placeholder="min" /></label>
        <button type="submit" className="button"><Timer size={16} /> Lancer le minuteur</button>
      </form> : <div className="batch-timer-form">
        <span className="batch-clock" data-expired={timer <= 0 || undefined} role="timer"><Timer size={16} aria-hidden="true" /> {timerLabel(timer)}</span>
        <button type="button" className="button" onClick={stopTimer}>{timer <= 0 ? "Fermer le minuteur" : "Arrêter le minuteur"}</button>
      </div>}
    </>}
    <details className="batch-recipe">
      <summary>Ingrédients et recette</summary>
      <div className="recipe-detail">
        <RecipeDetails meal={meal} stepsContent={steps.length ? <CookingSteps steps={steps} checked={progress.checked} disabled={busy || done}
          onStep={(index, checked) => change(entry, { action: "step", index, checked })} /> : undefined} />
      </div>
    </details>
    {!done && <button type="button" className="button primary batch-done" disabled={busy}
      onClick={() => change(entry, { action: "done" })}><Check size={17} /> Marquer comme réalisé</button>}
  </article>;
}

export function BatchCooking({ meals, today, busy, error, close, change }: {
  meals: CookingMeal[]; today: string; busy: boolean; error: string; close: () => void; change: ChangeMeal;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState(readSession);
  const [running, setRunning] = useState(false);
  const [now, setNow] = useState(Date.now);
  const lastDay = shiftWeek(today, 6);
  const selectedIds = new Set(session.selection);
  const candidates = meals.filter(item => {
    if (selectedIds.has(cookingMealKey(item))) return true;
    if (item.progress.status !== "todo") return false;
    const slot = item.progress.slot;
    return slot ? slot.date >= today && slot.date <= lastDay : item.week <= lastDay;
  }).sort(compareMeals);
  const selected = candidates.filter(item => selectedIds.has(cookingMealKey(item)));
  const done = selected.filter(item => item.progress.status === "done").length;
  const timed = selected.filter(item => item.progress.status === "todo" && session.timers[cookingMealKey(item)] !== undefined);
  const expired = timed.filter(item => session.timers[cookingMealKey(item)] <= now);
  const ingredients = running ? sharedIngredients(selected.filter(item => item.progress.status === "todo")) : [];
  const advice = running ? suggestBatchStep(selected, session.timers, now) : undefined;
  const ticking = running && timed.length > expired.length;

  useEffect(() => { dialog.current?.showModal(); }, []);
  useScreenWakeLock(running && done < selected.length);
  useEffect(() => {
    try { sessionStorage.setItem(sessionKey, JSON.stringify(session)); } catch {}
  }, [session]);
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  function showSession(open: boolean) {
    setNow(Date.now());
    setRunning(open);
    content.current?.scrollTo(0, 0);
  }

  function finish() {
    try { sessionStorage.removeItem(sessionKey); } catch {}
    close();
  }

  function setTimer(id: string, minutes?: number) {
    const started = Date.now();
    setNow(started);
    setSession(previous => {
      const timers = { ...previous.timers };
      if (minutes === undefined) delete timers[id];
      else timers[id] = started + minutes * 60_000;
      return { ...previous, timers };
    });
  }

  return <dialog ref={dialog} className="cooking-fullscreen batch-cooking" aria-labelledby="batch-heading"
    onCancel={event => { event.preventDefault(); close(); }}>
    <header className="cooking-screen-header batch-header">
      <button type="button" className="button" onClick={close}><ArrowLeft size={17} /> Retour au planning</button>
      <h1 id="batch-heading">Batch cooking</h1>
      {running && <p className="muted small" role="status">{done}/{selected.length} plats réalisés</p>}
    </header>
    {running && timed.length > 0 && <div className="batch-clocks" role="region" aria-label="Minuteurs de la séance">
      {timed.map(item => {
        const id = cookingMealKey(item);
        const remaining = session.timers[id] - now;
        return <button type="button" key={id} className="button batch-clock" data-expired={remaining <= 0 || undefined}
          onClick={() => showMeal(item)}>
          <Timer size={16} aria-hidden="true" /><span>{item.meal.recipe.title}</span><strong role="timer">{timerLabel(remaining)}</strong>
        </button>;
      })}
      <span className="sr-only" role="status">{expired.map(item => `Minuteur terminé pour ${item.meal.recipe.title}.`).join(" ")}</span>
    </div>}
    {advice && <BatchAdvice advice={advice} />}
    <div className="cooking-screen-scroll" ref={content} tabIndex={0} role="region" aria-label={running ? "Recettes de la séance" : "Choix des plats"}>
      <div className="cooking-screen-content batch-content">
        {error && <p className="feedback error" role="alert">{error}</p>}
        {!running ? <>
          <h2>Plats des sept prochains jours</h2>
          {candidates.length ? <div className="batch-choices">
            {candidates.map(item => {
              const id = cookingMealKey(item);
              return <label key={id} className="surface batch-choice">
                <input type="checkbox" checked={selectedIds.has(id)} onChange={event => {
                  const checked = event.target.checked;
                  setSession(previous => ({ ...previous, selection: checked ? [...previous.selection, id] : previous.selection.filter(key => key !== id) }));
                }} />
                <CookingMealImage key={item.photo} item={item} />
                <span><strong>{item.meal.recipe.title}</strong><small className="muted">
                  {item.progress.status === "done" ? "Réalisé" : mealDate(item)} · {item.meal.recipe.minutes} min
                </small></span>
              </label>;
            })}
          </div> : <p className="muted">Aucun plat à préparer pour les sept prochains jours.</p>}
        </> : <>
          {ingredients.length > 0 && <details className="surface batch-shared">
            <summary>Ingrédients communs à préparer</summary>
            <ul>{ingredients.map(ingredient => <li key={ingredientKey(ingredient)}>
              {quantity(ingredient.quantity)} {ingredient.unit} · {ingredient.name}
            </li>)}</ul>
          </details>}
          {selected.length ? <div className="batch-meals">{selected.map(item => {
            const id = cookingMealKey(item);
            const deadline = session.timers[id];
            return <BatchMeal key={id} entry={item} busy={busy} timer={deadline === undefined ? undefined : deadline - now}
              startTimer={minutes => setTimer(id, minutes)} stopTimer={() => setTimer(id)} change={change} />;
          })}</div> : <p className="muted">Aucun plat disponible dans cette séance.</p>}
        </>}
      </div>
    </div>
    <footer className="cooking-screen-actions batch-actions">
      {running ? <>
        <button type="button" className="button" onClick={() => showSession(false)}>Modifier la sélection</button>
        {done === selected.length && selected.length > 0 && <button type="button" className="button primary" onClick={finish}>Terminer la séance</button>}
      </> : <>
        <span className="muted small" role="status">{selected.length} {selected.length === 1 ? "plat sélectionné" : "plats sélectionnés"}</span>
        <button type="button" className="button primary" disabled={!selected.length} onClick={() => showSession(true)}>
          <ChefHat size={17} aria-hidden="true" /> Ouvrir la séance
        </button>
      </>}
    </footer>
  </dialog>;
}
