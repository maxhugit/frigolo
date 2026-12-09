"use client";

import { ArrowLeft, CalendarDays, Check, ChefHat, ChevronLeft, ChevronRight, CircleHelp, Coffee, Cookie, List, Moon, Plus, Sparkles, Sun, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { cookingDateLabel, cookingDayName, cookingMealKey, cookingMealMoment, cookingWindow, type CookingChange, type CookingMeal, type CookingProgress } from "@/lib/cooking-planner";
import { dateInParis, moments, shiftWeek, type Moment, type Recipe } from "@/lib/domain";
import { BatchCooking } from "./batch-cooking";
import { CookingMealImage, CookingSteps } from "./cooking-recipe";
import { RecipeDetails } from "./recipe-details";
import { RecipePersonalization } from "./recipe-personalization";
import { useScreenWakeLock } from "./use-screen-wake-lock";

const momentIcons = { Matin: Coffee, Midi: Sun, Goûter: Cookie, Soir: Moon };
const utc = (date: string) => new Date(date + "T00:00:00Z");
const dateLabel = (date: string) => cookingDateLabel.format(utc(date));
const dayLabel = (date: string) => cookingDayName.format(utc(date));
const nameOf = (item: CookingMeal) => item.meal.recipe.title;

function RecipeScreen({ item, close, change, applyRecipe, busy, error }: {
  item: CookingMeal; close: () => void; change: (item: CookingMeal, action: CookingChange) => void; busy: boolean; error: string;
  applyRecipe: (recipe: Recipe, progress: CookingProgress) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirm, setConfirm] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [adapted, setAdapted] = useState(false);
  const steps = item.meal.recipe.steps ?? [];
  const done = item.progress.status === "done";
  useEffect(() => { dialog.current?.showModal(); }, []);
  useScreenWakeLock(!done);

  function dismiss() {
    dialog.current?.close();
    close();
  }
  return <><dialog className="cooking-fullscreen" ref={dialog} aria-label={nameOf(item)} onCancel={event => {
    event.preventDefault();
    dismiss();
  }}>
    <header className="cooking-screen-header">
      <button className="button" onClick={dismiss}><ArrowLeft size={17} /> Retour au planning</button>
    </header>
    <div className="cooking-screen-scroll">
      <div className="cooking-screen-content">
        <h1>{nameOf(item)}</h1>
        {done && <strong className="cooking-done"><Check size={18} /> Réalisé</strong>}
        {adapted && <p className="feedback" role="status">Recette adaptée pour ce repas.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="cooking-screen-columns">
          <div className="cooking-screen-photo"><CookingMealImage key={item.photo} item={item} /></div>
          <div className="recipe-detail">
            <RecipeDetails meal={item.meal} stepsContent={steps.length ? <CookingSteps steps={steps} checked={item.progress.checked}
              disabled={busy || done} onStep={(index, checked) => change(item, { action: "step", index, checked })} /> : undefined} />
          </div>
        </div>
      </div>
    </div>
    {!done && <footer className="cooking-screen-actions">
      {confirm ? <>
        <span>Annuler ce repas ?</span>
        <button className="button" disabled={busy} onClick={() => setConfirm(false)}>Garder le repas</button>
        <button className="button order-clear-cart" disabled={busy} onClick={() => change(item, { action: "cancel" })}>Confirmer l’annulation</button>
      </> : <>
        <button className="button primary" disabled={busy} onClick={() => change(item, { action: "done" })}><Check size={17} /> Marquer comme réalisé</button>
        {item.progress.slot && <button className="button" disabled={busy} onClick={() => change(item, { action: "unplan" })}>Déplanifier</button>}
        <button className="button order-clear-cart" disabled={busy} onClick={() => setConfirm(true)}>Annuler le repas</button>
        <button type="button" className="button cooking-help" disabled={busy} aria-haspopup="dialog" onClick={() => setHelpOpen(true)}>
          <CircleHelp size={17} aria-hidden="true" /> Aide
        </button>
      </>}
    </footer>}
  </dialog>
    <RecipePersonalization original={item.meal.recipe} portions={item.meal.portions} week={item.week} open={helpOpen}
      closed={done ? "Ce repas est déjà réalisé." : null} cooking={{ purchaseId: item.purchaseId, mealId: item.meal.id }}
      onClose={() => setHelpOpen(false)} onSaved={(recipe, progress) => {
        applyRecipe(recipe, progress);
        setHelpOpen(false);
        setAdapted(true);
      }} />
  </>;
}

function ScheduleDialog({ item, date, moment, dates, candidates, close, submit, busy, error }: {
  item?: CookingMeal; date: string; moment: Moment; dates: string[]; candidates: CookingMeal[];
  close: () => void; submit: (item: CookingMeal, date: string, moment: Moment) => void; busy: boolean; error: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = item ? "Déplacer le repas" : "Planifier un repas";
  useEffect(() => { dialog.current?.showModal(); }, []);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const selected = item ?? candidates.find(entry => cookingMealKey(entry) === form.get("meal"));
    if (selected) submit(selected, String(form.get("date")), form.get("moment") as Moment);
  }
  return <dialog ref={dialog} aria-label={title} onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <div className="dialog-heading"><h2>{title}</h2><button className="icon-button" disabled={busy} aria-label="Fermer" onClick={close}><X size={18} /></button></div>
    <form className="dialog-form" onSubmit={save}>
      {item ? <p>{nameOf(item)}</p> : <label>Repas<select name="meal" required>
        <option value="">Choisir un repas</option>{candidates.map(entry => <option key={cookingMealKey(entry)} value={cookingMealKey(entry)}>{nameOf(entry)}</option>)}
      </select></label>}
      <label>Jour<select name="date" defaultValue={date}>{dates.map(value => <option key={value} value={value}>{dayLabel(value)} {dateLabel(value)}</option>)}</select></label>
      <label>Moment<select name="moment" defaultValue={moment}>{moments.map(value => <option key={value}>{value}</option>)}</select></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button primary" disabled={busy || !item && !candidates.length}>Enregistrer</button>
    </form>
  </dialog>;
}

export function CookingPlanner({ onChange, defaultPortions }: { onChange: () => void; defaultPortions: number }) {
  const [today, setToday] = useState(dateInParis);
  const [meals, setMeals] = useState<CookingMeal[] | null>(null);
  const [history, setHistory] = useState(0);
  const [dayIndex, setDayIndex] = useState(0);
  const [list, setList] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [directId, setDirectId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [schedule, setSchedule] = useState<{ item?: CookingMeal; date: string; moment: Moment } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [hoverSlot, setHoverSlot] = useState("");
  const dragging = useRef<string | null>(null);
  const saving = useRef(false);
  const mutation = useRef(0);
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      if (saving.current) return;
      const version = mutation.current;
      try {
        const response = await fetch("/api/a-cuisiner", { cache: "no-store", signal: controller.signal, redirect: "manual" });
        if (!response.ok) throw Error("Impossible de charger le planning.");
        const data = await response.json() as { today: string; meals: CookingMeal[] };
        if (controller.signal.aborted || mutation.current !== version || saving.current) return;
        setToday(data.today);
        setMeals(data.meals);
      } catch {
        if (!controller.signal.aborted && mutation.current === version) setError("Impossible de charger le planning.");
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [reload]);

  const start = shiftWeek(today, -history);
  const dates = Array.from({ length: cookingWindow }, (_, index) => shiftWeek(start, index));
  const futureDates = Array.from({ length: cookingWindow }, (_, index) => shiftWeek(today, index));
  const active = meals ?? [];
  const current = active.find(item => cookingMealKey(item) === selected);
  const unscheduled = active.filter(item => item.progress.status === "todo" && !item.progress.slot);
  const yesterday = !history ? active.filter(item => item.progress.slot?.date === shiftWeek(today, -1)) : [];
  const slots = new Map<string, CookingMeal[]>();
  for (const item of active) {
    const slot = item.progress.slot;
    if (!slot) continue;
    const key = slot.date + slot.moment;
    const items = slots.get(key) ?? [];
    items.push(item);
    slots.set(key, items);
  }

  async function change(item: CookingMeal, action: CookingChange) {
    if (saving.current) return;
    saving.current = true;
    mutation.current++;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/a-cuisiner", {
        method: "PATCH", redirect: "manual", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ week: item.week, purchaseId: item.purchaseId, mealId: item.meal.id,
          change: action.action === "step" ? { ...action, text: item.meal.recipe.steps?.[action.index] } : action }),
      });
      const result = await response.json().catch(() => null) as { error?: string; progress?: CookingProgress } | null;
      if (!response.ok || !result?.progress) throw Error(result?.error ?? "Impossible d’enregistrer le repas.");
      const progress = result.progress;
      setMeals(entries => entries?.flatMap(entry => cookingMealKey(entry) !== cookingMealKey(item) ? [entry]
        : progress.status === "cancelled" ? [] : [{ ...entry, progress }]) ?? null);
      if (action.action !== "step") {
        setSchedule(null); setSelected(null);
        setNotice({ done: "Repas marqué comme réalisé.", cancel: "Repas annulé.", plan: "Repas planifié.", unplan: "Repas remis dans À planifier." }[action.action]);
      }
      if (action.action === "done" && item.purchaseId) onChange();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Impossible d’enregistrer le repas.");
      if (!schedule) setReload(value => value + 1);
    } finally { saving.current = false; setBusy(false); }
  }

  function showSchedule(item?: CookingMeal, date = dates[dayIndex], moment = item?.progress.slot?.moment ?? (item ? cookingMealMoment(item.meal) : "Midi")) {
    setError("");
    setSchedule({ item, date: date < today ? today : date, moment });
  }

  function drop(event: DragEvent, date: string, moment: Moment) {
    event.preventDefault();
    setHoverSlot("");
    const item = active.find(entry => cookingMealKey(entry) === dragging.current);
    dragging.current = null;
    if (item && date >= today) void change(item, { action: "plan", date, moment });
  }

  function card(item: CookingMeal, desktop: boolean, tile = false) {
    const id = cookingMealKey(item);
    const done = item.progress.status === "done";
    return <article className={tile ? "cooking-tile" : "cooking-card"} key={id}
      draggable={desktop && !done && !busy}
      onDragStart={event => { dragging.current = id; event.dataTransfer.setData("text/plain", id); event.dataTransfer.effectAllowed = "move"; }}
      onDragEnd={() => { dragging.current = null; setHoverSlot(""); }}>
      <button type="button" className="cooking-card-recipe" aria-label={nameOf(item) + (done ? " · Réalisé" : "")}
        onClick={() => { setError(""); setSelected(id); }}>
        <CookingMealImage key={item.photo} item={item} />
        <span><strong>{nameOf(item)}</strong>{!tile && <small className="muted">{item.meal.portions} portions · {item.meal.recipe.minutes} min</small>}
          {item.progress.overdue && <small className="muted">À replanifier · {dateLabel(item.progress.overdue)}</small>}</span>
      </button>
      {!tile && (done ? <small className="cooking-done">Réalisé</small> :
        <button type="button" className="button cooking-card-action" disabled={busy}
          aria-label={(item.progress.slot ? "Déplacer " : "Planifier ") + nameOf(item)}
          onClick={() => showSchedule(item, item.progress.slot?.date)}>
          {item.progress.slot ? "Déplacer" : "Planifier"}
        </button>)}
    </article>;
  }

  function add(date: string, moment: Moment, tile = false) {
    if (date < today || !unscheduled.length) return null;
    return <button type="button" className="button cooking-add" disabled={busy}
      aria-label={`Planifier un repas le ${dateLabel(date)} · ${moment}`} onClick={() => showSchedule(undefined, date, moment)}>
      <Plus size={16} aria-hidden="true" />{!tile && "Planifier un repas"}
    </button>;
  }

  return <section className="cooking-planner">
    <div className="cooking-toolbar">
      <div className="cooking-controls">
        <button type="button" className="button primary" aria-haspopup="dialog"
          onClick={() => setDirectId(crypto.randomUUID())}><Sparkles size={17} aria-hidden="true" /> Recette en direct</button>
        <button type="button" className="button" disabled={!meals || busy} aria-haspopup="dialog"
          onClick={() => { setError(""); setBatchOpen(true); }}><ChefHat size={17} /> Batch cooking</button>
        {history > 0 && <button className="button" onClick={() => { setHistory(history + cookingWindow); setDayIndex(0); }}>Plus ancien</button>}
        <button className="button" onClick={() => { setHistory(history ? 0 : cookingWindow - 1); setDayIndex(history ? 0 : cookingWindow - 2); }}>
          {history ? "Revenir à aujourd’hui" : "Jours précédents"}
        </button>
        <div className="cooking-view-switch" aria-label="Affichage du planning">
          <button type="button" className="button" aria-pressed={!list} onClick={() => setList(false)}><CalendarDays size={16} /> Planning</button>
          <button type="button" className="button" aria-pressed={list} onClick={() => setList(true)}><List size={16} /> Liste</button>
        </div>
      </div>
    </div>
    {notice && <p className="feedback" role="status">{notice}</p>}
    {error && !current && !schedule && !batchOpen && <p className="feedback error" role="alert">{error} <button className="text-button" onClick={() => { setError(""); setReload(value => value + 1); }}>Réessayer</button></p>}
    {!meals && !error && <p role="status">Chargement du planning…</p>}
    {meals?.length === 0 && <p className="muted">Aucun repas à cuisiner pour le moment.</p>}
    {!!meals?.length && <>
      {!list && <div className="cooking-desktop">
        <p className="muted small">10 jours · {cookingDateLabel.formatRange(utc(dates[0]), utc(dates[dates.length - 1]))}</p>
        <div className="cooking-scroll" ref={grid} tabIndex={0} role="region" aria-label="Planning sur dix jours, défilement horizontal">
          <table className="cooking-grid"><thead><tr><th scope="col"><span className="sr-only">Moment</span></th>
            {dates.map(date => <th key={date} data-today={date === today || undefined} scope="col">{dayLabel(date)}<small>{dateLabel(date)}</small></th>)}
          </tr></thead><tbody>
            {moments.map(moment => {
              const Icon = momentIcons[moment];
              return <tr key={moment}><th scope="row"><Icon size={16} />{moment}</th>
                {dates.map(date => {
                  const key = date + moment;
                  const items = slots.get(key) ?? [];
                  return <td key={date} aria-label={`${dayLabel(date)} ${dateLabel(date)} · ${moment}`} data-over={hoverSlot === key || undefined}
                    onDragOver={event => { if (!dragging.current || date < today) return; event.preventDefault(); setHoverSlot(key); }}
                    onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setHoverSlot(""); }}
                    onDrop={date >= today ? event => drop(event, date, moment) : undefined}>
                    {items.length ? items.map(item => card(item, true, true)) : add(date, moment, true)}
                  </td>;
                })}
              </tr>;
            })}
          </tbody></table>
        </div>
      </div>}
        <div className={list ? "cooking-day-navigation" : "cooking-day-navigation cooking-mobile"}>
          <button type="button" className="icon-button" aria-label="Jour précédent" disabled={dayIndex === 0} onClick={() => setDayIndex(dayIndex - 1)}><ChevronLeft size={17} /></button>
          <select aria-label="Jour du planning" value={dayIndex} onChange={event => setDayIndex(Number(event.target.value))}>
            {dates.map((date, index) => <option value={index} key={date}>{dayLabel(date)} {dateLabel(date)}</option>)}
          </select>
          <button type="button" className="icon-button" aria-label="Jour suivant" disabled={dayIndex === cookingWindow - 1} onClick={() => setDayIndex(dayIndex + 1)}><ChevronRight size={17} /></button>
        </div>
      <div className={list ? "cooking-day" : "cooking-day cooking-mobile"}>
        {moments.map(moment => {
          const Icon = momentIcons[moment];
          const items = slots.get(dates[dayIndex] + moment) ?? [];
          return <section key={moment} className="surface cooking-period">
            <h2><Icon size={17} /> {moment}</h2>
            {items.length ? items.map(item => card(item, false)) : add(dates[dayIndex], moment) || <p className="muted small">Aucun repas</p>}
          </section>;
        })}
      </div>
      {yesterday.length > 0 && <details className="surface cooking-period">
        <summary>Repas de la veille</summary><div className="cooking-tray">{yesterday.map(item => card(item, false))}</div>
      </details>}
      <section className="cooking-unscheduled">
        <h2>À planifier</h2>
        {unscheduled.length ? <div className="cooking-tray">{unscheduled.map(item => card(item, !list))}</div>
          : <p className="muted">Aucun repas à planifier.</p>}
      </section>
    </>}
    {directId && <RecipePersonalization directId={directId} portions={defaultPortions} onClose={() => setDirectId(null)}
      onSaved={item => {
        mutation.current++;
        setMeals(items => [item, ...(items ?? []).filter(entry => cookingMealKey(entry) !== cookingMealKey(item))]);
        setToday(dateInParis());
        setHistory(0);
        setDayIndex(0);
        grid.current?.scrollTo(0, 0);
        setDirectId(null);
        setReload(value => value + 1);
        setNotice("Recette ajoutée au planning d’aujourd’hui.");
      }} />}
    {batchOpen && <BatchCooking meals={active} today={today} busy={busy} error={error}
      change={change} close={() => { setBatchOpen(false); setError(""); }} />}
    {current && <RecipeScreen key={selected} item={current} busy={busy} error={error} change={(item, action) => void change(item, action)}
      applyRecipe={(recipe, progress) => {
        mutation.current++;
        setError("");
        setMeals(items => items?.map(item => cookingMealKey(item) === selected
          ? { ...item, meal: { ...item.meal, recipe }, progress } : item) ?? null);
      }}
      close={() => { setSelected(null); setError(""); }} />}
    {schedule && <ScheduleDialog {...schedule} dates={futureDates} candidates={unscheduled} busy={busy} error={error}
      submit={(item, date, moment) => void change(item, { action: "plan", date, moment })} close={() => { setSchedule(null); setError(""); }} />}
  </section>;
}
