"use client";

import Image from "next/image";
import { ArrowDownToLine, ArrowLeft, ArrowRight, BookOpen, CalendarDays, Check, ChevronRight, ListChecks, Minus, Plus, Search, Send, ShoppingBag, ShoppingBasket, Sparkles, Trash2, TriangleAlert, Utensils, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { equivalentSearch, isDifferentOffer } from "@/lib/alternative-products";
import type { AuchanVerification, CatalogueResult, ProductListing } from "@/lib/catalogue";
import { basketClosure, euro, quantity, relativeWeekLabel, shiftWeek, weekLabel, type Meal, type Order, type OrderOfferCheck, type OrderOfferProposal, type OrderOfferReview, type OrderOfferStatus, type Product, type ShoppingLine, type Versioned } from "@/lib/domain";
import { shoppingIngredientKey, shoppingIngredientsFor } from "@/lib/shopping-ingredients";

import { makeShoppingPlan, packageCount, packageSize, remaining } from "@/lib/shopping-plan";
import { aisleFor, groupShoppingLines, shoppingAisles, type ShoppingAisle } from "@/lib/shopping-aisles";
import { packContentsLabel, packFormat, withOfferPresentation } from "@/lib/pack-contents";

import { BasketRow } from "./basket-row";
import { RecipeDetails } from "./recipe-details";
import { useScreenWakeLock } from "./use-screen-wake-lock";

type Action = "purchase" | "prepare" | "suggest" | "send" | "edit" | "verify" | "review" | "apply_review" | "reopen" | "clear_cart" | "cancel" | "postpone";
type ReturnStep = "order" | "shopping";
export type OrderBasketSelection = { id: string; week: string; count: number; locked: boolean; archive?: boolean };

type Props = {
  week: string;
  currentWeek: string;
  sessionVersion: number;
  basketChanges: number;
  draftBusy: boolean;
  onDraftMeal: (week: string, meal: Meal) => void;
  onDraftProduct: (week: string, product: Product) => void;
  onDraftRemove: (week: string, kind: "meals" | "products", id: string) => void;
  initialOrderId: string;
  onSelection: (selection: OrderBasketSelection | null) => void;
  onWeekSelect: (week: string) => void;
  basketTarget: string | null;
  onBasketTargetHandled: () => void;
  onBasket: (week: string, value: Versioned) => void;
  onCook: (week: string) => void;
  onVerification: (verification: AuchanVerification) => void;
  onLogin: () => void;
};
const checksKey = "frigolo:liste-de-courses:";
const purchaseDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Europe/Paris" });
const count = (amount: number, label: string, plural = label + "s") => amount + " " + (amount === 1 ? label : plural);
const matches = (response: Response) => response.type === "opaqueredirect" || response.status === 401 || response.status === 403;

function sameShoppingSelection(previous: ShoppingLine | undefined, line: ShoppingLine) {
  return previous && previous.skipped === line.skipped && (previous.stock ?? 0) === (line.stock ?? 0) &&
    previous.need?.quantity === line.need?.quantity && previous.need?.unit === line.need?.unit &&
    previous.product?.id === line.product?.id && previous.product?.units === line.product?.units &&
    previous.product?.auchanOffer?.offerId === line.product?.auchanOffer?.offerId;
}

function estimate(order: Order) {
  const list = order.shoppingPlan?.filter(line => !line.skipped);
  const products = list ? list.flatMap(line => line.product ? [line.product] : []) : [...order.products, ...order.ingredientProducts.map(item => item.product)];
  const known = products.filter(product => product.cents !== null);
  const knownTotal = known.reduce((sum, item) => sum + (item.cents ?? 0) * item.units, 0);
  const incomplete = known.length < products.length || (list ? list.length !== products.length : order.meals.length > 0);
  if (typeof order.purchase?.totalCents === "number") return { amount: euro(order.purchase.totalCents), label: "Total payé" };
  if (!known.length) return { amount: "—", label: "Prix à renseigner" };
  return { amount: euro(knownTotal), label: incomplete ? "Sous-total connu" : "Estimation hors livraison" };
}

function DraftOrderPrices({ order }: { order: Order }) {
  const extrasKnown = order.products.filter(product => product.cents !== null);
  const knownTotal = extrasKnown.reduce((sum, product) => sum + (product.cents ?? 0) * product.units, 0);
  const extras = !order.products.length || extrasKnown.length
    ? `${extrasKnown.length < order.products.length ? "≥ " : ""}${euro(knownTotal)}` : "—";
  const menus = order.menuEstimate;
  const menuPrice = menus ? `${order.meals.length ? "≈ " : ""}${euro(menus.cents)}` : "—";
  return <span className="order-draft-prices">
    <span title="Produits supplémentaires"><ShoppingBasket size={15} aria-hidden="true" /><span className="sr-only">Produits supplémentaires </span><strong>{extras}</strong></span>
    <span title={menus?.catalogueItems ? "Menus · estimation basée sur les prix Auchan enregistrés et les prix indicatifs" : "Menus · estimation indicative des ingrédients"}>
      <Utensils size={15} aria-hidden="true" /><span className="sr-only">Estimation des menus </span><strong>{menuPrice}</strong>
    </span>
  </span>;
}

function OrderDialog({ title, children, close, className }: { title: string; children: ReactNode; close: () => void; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className={className} aria-label={title} onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}>
    <div className="dialog-heading"><h2>{title}</h2><button className="icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button></div>
    {children}
  </dialog>;
}

function ProductThumbnail({ product }: { product?: Product | null }) {
  const [failed, setFailed] = useState(false);
  return <span className="order-thumbnail" aria-hidden="true">
    {product?.image && !failed ? <Image src={product.image} alt="" width={60} height={60} unoptimized onError={() => setFailed(true)} /> : <ShoppingBag size={18} />}
  </span>;
}

function OrderProductPrice({ product }: { product: Pick<Product, "cents" | "format"> }) {
  const { cents, format } = product;
  const mass = packageSize(format, "g");
  const volume = mass === null ? packageSize(format, "ml") : null;
  const size = mass ?? volume;
  return <span className="order-picker-price">
    {cents === null ? <span className="muted small">Prix non renseigné</span> : <strong>{euro(cents)}</strong>}
    {cents !== null && size !== null && <span className="order-picker-unit-price muted small">
      {euro(cents * 1000 / size)} / {mass !== null ? "kg" : "L"}
    </span>}
  </span>;
}

function LinePicker({ line, meals, mealImages, status, sessionVersion, choose, onVerification, onLogin }: {
  status?: OrderOfferStatus;
  line: ShoppingLine; meals: Meal[]; mealImages?: Record<string, string>; sessionVersion: number; choose: (changes: Pick<ShoppingLine, "product" | "stock" | "skipped">) => void;
  onVerification: Props["onVerification"]; onLogin: Props["onLogin"];
}) {
  const search = useMemo(() => equivalentSearch(line.label, line.product, !!line.need), [line]);
  const [text, setText] = useState(search.query);
  const [recipesOpen, setRecipesOpen] = useState(false);
  const key = line.need ? shoppingIngredientKey({ name: line.label, unit: line.need.unit }) : null;
  const relatedMeals = key ? meals.flatMap(meal => {
    const ingredient = shoppingIngredientsFor([meal]).find(item => shoppingIngredientKey(item) === key);
    return ingredient ? [{ meal, ingredient }] : [];
  }) : [];
  const [results, setResults] = useState<ProductListing[]>([]);
  const [page, setPage] = useState(1);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [units, setUnits] = useState<number | null>(null);
  const [stock, setStock] = useState(String(line.stock ?? 0));
  const stockAmount = Number(stock);
  const validStock = Number.isFinite(stockAmount) && stockAmount >= 0 && stockAmount <= (line.need?.quantity ?? 0);
  const needed = line.need ? Math.max(0, line.need.quantity - stockAmount) : null;
  const selectedSize = line.need && line.product ? packageSize(line.product.format, line.need.unit) : null;
  const selectedUnits = units ?? (selectedSize && needed && stockAmount !== (line.stock ?? 0)
    ? packageCount(needed, selectedSize) : line.product?.units ?? 1);
  const validUnits = Number.isInteger(selectedUnits) && selectedUnits >= 1 && selectedUnits <= 99;
  function save() {
    const product = line.product && needed !== 0 ? { ...line.product, units: selectedUnits } : line.product;
    choose({ product, stock: line.need ? stockAmount : undefined, skipped: needed === 0 });
  }
  const [feedback, setFeedback] = useState("Recherche en cours…");
  useEffect(() => {
    const controller = new AbortController();
    const keyword = text.trim();
    if (keyword.length < 2) { setResults([]); setNextPage(null); setFeedback(""); return; }
    setFeedback("Recherche en cours…");
    const id = setTimeout(async () => {
      try {
        const response = await fetch(`/api/catalogue?${new URLSearchParams({ q: keyword, page: String(page) })}`,
          { signal: controller.signal, redirect: "manual", cache: "no-store" });
        if (controller.signal.aborted) return;
        if (matches(response)) { onLogin(); return; }
        const data = await response.json();
        if (data.status === "auchan_code_required") {
          onVerification(data);
          setFeedback("Termine la connexion Auchan pour reprendre la recherche.");
        } else if (!response.ok) {
          setFeedback(data.error ?? "Le catalogue est indisponible.");
        } else {
          const result = data as CatalogueResult;
          const products = result.products.filter(product => product.auchanOffer && isDifferentOffer(product, line.product));
          const next = result.source === "auchan" ? result.nextPage : null;
          if (!line.need && line.product && keyword === search.query && search.broader && search.broader !== search.query &&
              !next && !products.some(product => search.score(product) >= 0)) {
            setText(search.broader);
            return;
          }
          setResults(previous => page === 1 ? products : [...new Map([...previous, ...products].map(item => [item.id, item])).values()]);
          setNextPage(next);
          setFeedback("");
        }
      } catch {
        if (!controller.signal.aborted) setFeedback("Le catalogue est indisponible.");
      }
    }, 350);
    return () => { controller.abort(); clearTimeout(id); };
  }, [text, page, line, search, sessionVersion, onVerification, onLogin]);

  const automatic = text.trim() === search.query || text.trim() === search.broader;
  const alternatives = automatic ? results.filter(product => search.score(product) >= 0).sort((a, b) => search.score(b) - search.score(a)) : results;
  const currentLabel = offerIssue(status);
  return <div className="dialog-form order-picker">
    {line.need && <div className="order-picker-summary">
      <div>
        <p><strong>Besoin des menus</strong> · {ingredientAmount(line.need.quantity, line.need.unit)}</p>
        <p><strong>Reste à acheter</strong> · {ingredientAmount(needed ?? 0, line.need.unit)}</p>
      </div>
      {relatedMeals.length > 0 && <button type="button" className="icon-button" aria-label="Voir les recettes associées"
        title="Voir les recettes associées" aria-haspopup="dialog" onClick={() => setRecipesOpen(true)}>
        <BookOpen size={18} aria-hidden="true" />
      </button>}
    </div>}
    {line.product && <div className="order-picker-product">
      <ProductThumbnail key={line.product.image} product={line.product} />
      <div><strong>{line.product.name}</strong><p className="muted small">{packFormat(line.product)}</p>
        {selectedSize && line.need && validUnits && <p className="muted small">Quantité couverte · {ingredientAmount(selectedSize * selectedUnits, line.need.unit)}</p>}
        {line.product.packContents && validUnits && selectedUnits > 1 && <p className="muted small">{packContentsLabel(line.product.packContents, selectedUnits)} au total</p>}
        {currentLabel && <p className="order-offer-issue small">{currentLabel}</p>}
      </div>
      <OrderProductPrice product={line.product} />
    </div>}
    {line.need && <label>Déjà en stock ({line.need.unit})<input type="number" min={0} max={line.need.quantity}
      step="any" value={stock} onChange={event => setStock(event.target.value)} /></label>}
    {line.product && <label htmlFor="order-packages">Nombre de paquets</label>}
    {line.product && <div className="order-picker-quantity">
      <button type="button" className="icon-button" disabled={selectedUnits <= 1} aria-label="Réduire le nombre de paquets" onClick={() => setUnits(selectedUnits - 1)}><Minus size={16} /></button>
      <input id="order-packages" type="number" min={1} max={99} value={selectedUnits} onChange={event => setUnits(event.target.value === "" ? null : Number(event.target.value))} />
      <button type="button" className="icon-button" disabled={selectedUnits >= 99} aria-label="Augmenter le nombre de paquets" onClick={() => setUnits(selectedUnits + 1)}><Plus size={16} /></button>
    </div>}
    {line.saving && <p className="muted small">Économie estimée de {euro(line.saving)} par rapport à l’autre format trouvé.</p>}
    {(line.need || line.product) && <button className="button primary" disabled={!validStock || !!line.product && needed !== 0 && !validUnits} onClick={save}>Enregistrer la ligne</button>}
    <label>Rechercher un équivalent chez Auchan<input type="search" value={text} onChange={event => {
      setText(event.target.value); setPage(1); setResults([]); setNextPage(null);
    }} maxLength={100} /></label>
    {feedback && <p role="status">{feedback}</p>}
    {!feedback && !alternatives.length && text.trim().length >= 2 && <p role="status">Aucune autre référence trouvée dans ces résultats.</p>}
    {!feedback && !alternatives.length && search.broader.length >= 2 && search.broader !== text.trim() && <button className="text-button" onClick={() => {
      setText(search.broader); setPage(1); setResults([]); setNextPage(null);
    }}>Élargir la recherche</button>}
    {alternatives.map(product => {
      const size = line.need ? packageSize(product.format, line.need.unit) : null;
      const packs = size ? packageCount(remaining({ ...line, stock: stockAmount }), size) : line.need ? 1 : selectedUnits;
      return <button key={product.id} className="button order-product-choice" disabled={!validStock || !Number.isInteger(packs) || packs < 1 || packs > 99}
        onClick={() => choose({ product: { ...product, units: packs }, stock: line.need ? stockAmount : undefined, skipped: false })}>
        <ProductThumbnail key={product.image} product={product} />
        <span>{packs} × {product.name} · {packFormat(product)}{product.auchanShipping ? " · Expédition séparée" : ""}</span>
        <OrderProductPrice product={product} />
      </button>;
    })}
    {nextPage && <button className="button" onClick={() => setPage(nextPage)}>Charger plus de produits</button>}

    {recipesOpen && key && <OrderDialog title={`Recettes avec ${line.label}`} close={() => setRecipesOpen(false)}>
      <div className="order-related-recipes">
        {relatedMeals.map(({ meal, ingredient }, index) => <details key={meal.id} open={index === 0}>
          <summary><strong>{meal.recipe.title}</strong><span className="muted small">{ingredientAmount(ingredient.quantity, ingredient.unit)}</span></summary>
          <div className="recipe-detail">
            {mealImages?.[meal.id] && <Image className="order-related-photo" src={mealImages[meal.id]} width={600} height={400} alt=""
              unoptimized onError={event => { event.currentTarget.hidden = true; }} />}
            <RecipeDetails meal={meal} highlightedIngredient={key} />
          </div>
        </details>)}
      </div>
    </OrderDialog>}
  </div>;
}

type CartGuard = { count: number; fingerprint: string; reason?: "changed" | "incomplete" };
type ReviewEntry = { line: ShoppingLine } & OrderOfferReview;
type ReviewReport = { id: string; revision: number; entries: ReviewEntry[]; incomplete: boolean };

function proposalTitle(proposal: OrderOfferProposal) {
  switch (proposal.reason) {
    case "replacement": return "Équivalent disponible";
    case "saving": return "Équivalent moins cher";
    case "closer": return "Format plus proche du besoin";
    case "price": return "Prix mis à jour chez Auchan";
  }
}

function OfferReport({ report, pending, feedback, close, search, apply }: {
  report: ReviewReport; pending: boolean; feedback: string; close: () => void;
  search: (line: ShoppingLine) => void; apply: (keys: string[]) => void;
}) {
  const [approved, setApproved] = useState<string[]>([]);
  const hasProposals = report.entries.some(entry => entry.proposal);
  return <OrderDialog title="Changements chez Auchan" close={close}>
    <div className="dialog-form">
      {hasProposals && <p className="muted small">Coche les changements que tu veux appliquer à ta liste.</p>}
      {report.incomplete && <p className="muted small">Certaines offres ou alternatives n’ont pas pu être vérifiées.</p>}
      <ul className="offer-report-items">
        {report.entries.map(({ line, observation, proposal }) => {
          const nextPrice = proposal?.product.cents == null ? undefined : proposal.product.cents * proposal.product.units;
          const baseline = proposal?.reason === "price" ? proposal.previousTotal : proposal?.currentTotal ?? proposal?.previousTotal;
          const difference = nextPrice !== undefined && baseline !== undefined ? nextPrice - baseline : 0;
          return <li key={line.key}>
            <h3>{line.label}</h3>
            {observation === "unavailable" && <p className="order-offer-issue small">L’article sélectionné n’a pas été retrouvé pour ta livraison.</p>}
            {observation === "restored" && <p className="muted small">L’article sélectionné a de nouveau été retrouvé.</p>}
            {line.product && <p className="muted small">Dans ta liste · {line.product.units} × {line.product.name} · {packFormat(line.product)}
              {line.product.cents !== null && ` · ${euro(line.product.cents * line.product.units)}`}</p>}
            {proposal && <label className="offer-report-choice">
              <input type="checkbox" checked={approved.includes(line.key)} disabled={pending} onChange={event => {
                setApproved(event.target.checked ? [...approved, line.key] : approved.filter(key => key !== line.key));
              }} />
              <span><strong>{proposalTitle(proposal)}</strong>
                <span>{proposal.product.units} × {proposal.product.name} · {packFormat(proposal.product)}
                  {nextPrice !== undefined && ` · ${euro(nextPrice)}`}</span>
                {proposal.reason !== "price" && proposal.previousTotal !== undefined && proposal.currentTotal !== undefined &&
                  proposal.previousTotal !== proposal.currentTotal && <span className="muted small">Offre actuelle chez Auchan · {euro(proposal.currentTotal)}</span>}
                {difference !== 0 && <span className="muted small">{difference < 0 ? `${euro(-difference)} de moins` : `${euro(difference)} de plus`}</span>}
                {line.need && proposal.proposedAmount !== undefined && <span className="muted small">
                  Besoin · {ingredientAmount(remaining(line), line.need.unit)}
                  {proposal.previousAmount !== undefined && ` · Format actuel · ${ingredientAmount(proposal.previousAmount, line.need.unit)}`}
                  { ` · Format proposé · ${ingredientAmount(proposal.proposedAmount, line.need.unit)}`}
                </span>}
              </span>
            </label>}
            {observation === "unavailable" && !proposal && <button type="button" className="button" onClick={() => search(line)}>Chercher un équivalent</button>}
          </li>;
        })}
      </ul>
      {feedback && <p role="alert" className="error">{feedback}</p>}
      <div className="order-actions">
        <button type="button" className="button" disabled={pending} onClick={close}>{hasProposals ? "Conserver ma liste" : "Fermer le rapport"}</button>
        {hasProposals && <button type="button" className="button primary" disabled={pending || !approved.length} onClick={() => apply(approved)}>
          Appliquer la sélection
        </button>}
      </div>
    </div>
  </OrderDialog>;
}

function StoreShopping({ groceries, checks, aisles, close, toggle }: {
  groceries: ShoppingLine[]; checks: string[]; aisles?: Record<string, ShoppingAisle>;
  close: () => void; toggle: (key: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [fixedAisles, setFixedAisles] = useState<Record<string, ShoppingAisle> | null>(null);
  const groups = groupShoppingLines(groceries, fixedAisles ?? aisles);
  const checked = groceries.filter(line => checks.includes(line.key)).length;
  useEffect(() => { dialog.current?.showModal(); }, []);

  function dismiss() {
    dialog.current?.close();
    close();
  }

  return <dialog ref={dialog} className="store-shopping" aria-label="Mode courses" onCancel={event => {
    event.preventDefault();
    dismiss();
  }}>
    <header className="store-shopping-header">
      <div><h2>Mode courses</h2><p className="muted small" role="status">{checked}/{groceries.length} articles dans le chariot</p></div>
      <button type="button" className="icon-button" onClick={dismiss} aria-label="Fermer le mode courses"><X size={21} aria-hidden="true" /></button>
    </header>
    <div className="store-shopping-list" onScroll={() => { if (!fixedAisles) setFixedAisles(aisles ?? {}); }}>
      {groups.map(({ aisle, lines }) => <section key={aisle}>
        <h3>{shoppingAisles[aisle]}</h3>
        <ul className="order-edit-list">{lines.map(line => <li key={line.key}>
          <label className="order-check">
            <input type="checkbox" checked={checks.includes(line.key)} onChange={() => {
              if (!fixedAisles) setFixedAisles(aisles ?? {});
              toggle(line.key);
            }} />
            <ProductThumbnail key={line.product?.image} product={line.product} />
            <span className="order-check-name">{line.product?.name ?? line.label}</span><strong>{lineAmount(line)}</strong>
          </label>
        </li>)}</ul>
      </section>)}
    </div>
  </dialog>;
}

export function Commandes({ week, currentWeek, sessionVersion, basketChanges, draftBusy, onDraftMeal, onDraftProduct, onDraftRemove, initialOrderId, onSelection, onWeekSelect, basketTarget, onBasketTargetHandled, onBasket, onCook, onVerification, onLogin }: Props) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedId, setSelectedId] = useState(initialOrderId);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [detail, setDetail] = useState(false);
  const [shopping, setShopping] = useState(false);
  const [storeShopping, setStoreShopping] = useState(false);
  const [aisleSuggestions, setAisleSuggestions] = useState<{ week: string; revision: number; items: Record<string, ShoppingAisle> } | null>(null);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [checks, setChecks] = useState<string[]>([]);
  const [feedback, setFeedback] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState("");
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [guard, setGuard] = useState<CartGuard | null>(null);
  const [clearCartOpen, setClearCartOpen] = useState(false);
  const [returnStep, setReturnStep] = useState<ReturnStep | null>(null);
  const [orderOperation, setOrderOperation] = useState<"cancel" | "postpone" | null>(null);
  const [targetWeek, setTargetWeek] = useState("");
  const [picker, setPicker] = useState<ShoppingLine | null>(null);
  const [report, setReport] = useState<ReviewReport | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const selected = orders.find(item => item.id === selectedId);
  const stage = selected?.archive ? 4 : selected?.purchase ? 3 : selected?.auchanSentAt || selected?.transferPending ? 2 : selected?.shoppingPlan ? 1 : 0;
  useScreenWakeLock(Boolean(!loading && selected && (stage === 1 || shopping)), scroll);
  const selectedClosure = selected && basketClosure(selected.week, currentWeek,
    orders.some(order => order.week === selected.week && Boolean(order.purchase)));

  const selectedWeek = selected?.week;
  const selectedRevision = selected?.revision;
  const hasUnclassifiedItems = selected?.shoppingPlan?.some(line => !line.skipped && !aisleFor(line));

  useEffect(() => {
    if (!selectedWeek || !selectedRevision || !hasUnclassifiedItems) return;
    const controller = new AbortController();
    fetch(`/api/rayons?week=${encodeURIComponent(selectedWeek)}`, { method: "POST", signal: controller.signal, redirect: "manual" })
      .then(async response => {
        if (!response.ok) return;
        const items = await response.json() as Record<string, ShoppingAisle>;
        if (!controller.signal.aborted) setAisleSuggestions({ week: selectedWeek, revision: selectedRevision, items });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [selectedWeek, selectedRevision, hasUnclassifiedItems]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/commandes", { cache: "no-store", signal: controller.signal, redirect: "manual" })
      .then(async response => {
        if (controller.signal.aborted) return;
        if (matches(response)) { onLogin(); return; }
        if (!response.ok) throw Error();
        const { orders: list } = await response.json() as { orders: Order[] };
        if (controller.signal.aborted) return;
        setOrders(list);
        setSelectedId(previous => list.some(item => item.id === previous && item.week === week) ? previous :
          list.find(item => item.week === week && !item.purchase && !item.archive)?.id ??
          list.find(item => item.week === week)?.id ?? "");
      })
      .catch(() => { if (!controller.signal.aborted) setFeedback("Impossible de charger les commandes."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [onLogin, reload, week, basketChanges]);

  useEffect(() => {
    function refresh() {
      if (!document.hidden && !running.current) setReload(value => value + 1);
    }
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  useEffect(() => {
    try {
      const restored = JSON.parse(localStorage.getItem(checksKey + selectedId) ?? "[]");
      setChecks(Array.isArray(restored) ? restored.filter(item => typeof item === "string") : []);
    } catch { setChecks([]); }
  }, [selectedId]);
  useEffect(() => { scroll.current?.scrollTo(0, 0); }, [selectedId, shopping, selected?.auchanSentAt, Boolean(selected?.shoppingPlan)]);

  useEffect(() => {
    if (loading) return;
    onSelection(selected ? {
      id: selected.id, week: selected.week,
      count: selected.meals.length + selected.products.reduce((total, product) => total + product.units, 0),
      locked: Boolean(selectedClosure || selected.shoppingPlan || selected.auchanSentAt || selected.transferPending || selected.archive),
      archive: Boolean(selected.archive),
    } : null);
  }, [loading, selected, selectedClosure, onSelection]);

  useEffect(() => {
    if (loading || !basketTarget) return;
    const target = orders.find(item => item.id === basketTarget);
    onBasketTargetHandled();
    if (!target) return;
    onWeekSelect(target.week);
    setSelectedId(target.id);
    setDetail(true);
    setIssuesOnly(false);
    setShopping(Boolean(!target.archive && (target.auchanSentAt || target.transferPending || target.purchase)));
    scroll.current?.scrollTo(0, 0);
  }, [basketTarget, loading, orders, onBasketTargetHandled, onWeekSelect]);

  function select(order: Order) {
    onWeekSelect(order.week);
    setSelectedId(order.id); setDetail(true); setShopping(false); setStoreShopping(false); setIssuesOnly(false); setFeedback(""); setNotice("");
  }

  async function exchange(order: Order, action: Action, fields: Record<string, unknown> = {}) {
    const response = await fetch("/api/commandes", { method: "POST", redirect: "manual",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ week: order.week, revision: order.revision, action, ...fields }) });
    if (matches(response)) { onLogin(); return null; }
    const result = await response.json();
    if (result.status === "auchan_code_required") {
      onVerification(result);
      setFeedback("Termine la connexion Auchan, puis relance l’opération.");
      return null;
    }
    if (result.status === "auchan_cart_not_empty") {
      setClearCartOpen(false);
      setGuard({ count: result.count, fingerprint: result.fingerprint, reason: result.reason });
      return null;
    }
    if (!response.ok) {
      if (response.status === 409 || action === "send") setReload(value => value + 1);
      throw Error(result.error ?? "Impossible d’enregistrer la commande.");
    }
    return result;
  }

  async function request(order: Order, action: Exclude<Action, "verify" | "review">, fields: Record<string, unknown> = {}) {
    const value = await exchange(order, action, fields) as Versioned | null;
    if (!value) return null;
    onBasket(order.week, value);
    return value;
  }

  function update(order: Order, value: Versioned): Order {
    const old = new Map(order.shoppingPlan?.map(line => [line.key, line]));
    const offerChecks: NonNullable<Order["offerChecks"]> = {};
    const shoppingPlan = value.basket.shoppingPlan?.map(line => {
      const previous = old.get(line.key);
      const check = order.offerChecks?.[line.key];
      if (check && sameShoppingSelection(previous, line)) offerChecks[line.key] = check;
      return line.product ? { ...line, product: withOfferPresentation(line.product, previous?.product) } : line;
    });
    const next = { ...order, revision: value.revision, shoppingPlan, offerChecks,
      auchanReopened: value.basket.auchanReopened,
      validated: value.basket.validated, auchanSentAt: value.basket.auchanSentAt, transferPending: false };
    setOrders(items => items.map(item => item.id === next.id ? next : item));
    return next;
  }

  async function run(work: (order: Order) => Promise<void>) {
    if (!selected?.revision || running.current) return;
    running.current = true;
    setPending(true); setFeedback(""); setNotice("");
    try { await work(selected); }
    catch (reason) { setFeedback(reason instanceof Error ? reason.message : "Impossible d’enregistrer la commande."); }
    finally { running.current = false; setProgress(""); setPending(false); }
  }

  async function prepareShoppingPlan(order: Order) {
    const value = await request(order, "prepare");
    if (!value) return null;
    if (value.revision === order.revision) return order;
    const prepared = update(order, value);
    if (order.shoppingPlan && checks.length) {
      const previous = new Map(order.shoppingPlan.map(line => [line.key, line]));
      const kept = prepared.shoppingPlan?.filter(line => checks.includes(line.key) && sameShoppingSelection(previous.get(line.key), line))
        .map(line => line.key) ?? [];
      setChecks(kept);
      try { localStorage.setItem(checksKey + order.id, JSON.stringify(kept)); } catch {}
    }
    return prepared;
  }

  function prepare() {
    void run(async initial => {
      let order = await prepareShoppingPlan(initial);
      if (!order) return;
      const keys = order.shoppingPlan?.filter(line => line.need && !line.product && !line.skipped).map(line => line.key) ?? [];
      for (let index = 0; index < keys.length; index += 3) {
        setProgress(`Recherche des formats Auchan… ${index}/${keys.length}`);
        const suggested = await request(order, "suggest", { keys: keys.slice(index, index + 3) });
        if (!suggested) return;
        order = update(order, suggested);
      }
    });
  }

  function edit(line: ShoppingLine, change: Partial<Pick<ShoppingLine, "product" | "stock" | "skipped">>) {
    return run(async order => {
      const value = await request(order, "edit", { selection: {
        key: line.key, product: line.product, stock: line.stock, skipped: line.skipped, ...change,
      } });
      if (value) {
        update(order, value);
        if (checks.includes(line.key)) toggle(line.key);
      }
    });
  }

  async function verify(initial: Order, compare = false) {
    const order = compare ? await prepareShoppingPlan(initial) : initial;
    if (!order) return false;
    const grouped = (initial.shoppingPlan?.length ?? 0) - (order.shoppingPlan?.length ?? 0);
    const groupingNotice = grouped > 0 ? `${count(grouped, "doublon regroupé", "doublons regroupés")}.` : "";
    if (groupingNotice) setNotice(groupingNotice);
    const lines = order.shoppingPlan?.filter(line => !line.skipped) ?? [];
    const offerChecks = { ...order.offerChecks };
    const products = new Map<string, Product>();
    const reviews: Record<string, OrderOfferReview> = {};
    for (let index = 0; index < lines.length; index += 3) {
      setProgress(`Vérification chez Auchan… ${index}/${lines.length}`);
      const result = await exchange(order, compare ? "review" : "verify", { keys: lines.slice(index, index + 3).map(line => line.key) });
      if (!result) return false;
      if (compare) Object.assign(reviews, result.reviews);
      for (const [key, check] of Object.entries(result.checks as Record<string, OrderOfferCheck>)) {
        offerChecks[key] = check.status;
        if (check.product) products.set(key, check.product);
      }
      setOrders(items => items.map(item => item.id === order.id && item.revision === order.revision ? {
        ...item, offerChecks: { ...offerChecks },
        shoppingPlan: item.shoppingPlan?.map(line => line.product
          ? { ...line, product: withOfferPresentation(line.product, products.get(line.key)) } : line),
      } : item));
    }
    const unresolved = lines.some(line => offerChecks[line.key] !== "available");
    if (compare) {
      const entries = lines.flatMap(line => {
        const review = reviews[line.key];
        return review?.observation || review?.proposal ? [{ line, ...review }] : [];
      });
      const incomplete = Object.values(reviews).some(review => review.incomplete);
      if (entries.length && order.revision) setReport({ id: order.id, revision: order.revision, entries, incomplete });
      else {
        const result = incomplete ? "Certaines offres ou alternatives n’ont pas pu être vérifiées."
          : unresolved ? "Aucun nouveau changement. Les lignes signalées restent à compléter." : "Aucun changement chez Auchan.";
        setNotice([groupingNotice, result].filter(Boolean).join(" "));
      }
      return !unresolved;
    }
    if (unresolved) {
      setIssuesOnly(true);
      scroll.current?.scrollTo(0, 0);
      setNotice("Ouvre les lignes signalées pour choisir un équivalent ou les retirer.");
      return false;
    }
    setNotice("Tous les articles associés ont été retrouvés chez Auchan.");
    return lines.length > 0;
  }

  function applyReview(current: ReviewReport, approved: string[]) {
    void run(async order => {
      if (order.id !== current.id || order.revision !== current.revision) {
        throw Error("La liste a changé. Relance la vérification avant d’appliquer des changements.");
      }
      const value = await request(order, "apply_review", { approved });
      if (!value) return;
      update(order, value);
      const remainingChecks = checks.filter(key => !approved.includes(key));
      setChecks(remainingChecks);
      try { localStorage.setItem(checksKey + order.id, JSON.stringify(remainingChecks)); } catch {}
      setReport(null);
      setNotice(`${count(approved.length, "changement appliqué", "changements appliqués")}.`);
    });
  }

  function reopen(step: ReturnStep) {
    void run(async order => {
      const value = await request(order, "reopen", { step });
      if (!value) return;
      update(order, value);
      setReturnStep(null);
      setShopping(false);
      setIssuesOnly(false);
      if (step === "order") {
        setReload(value => value + 1);
        setChecks([]);
        try { localStorage.removeItem(checksKey + order.id); } catch {}
      }
      if (order.auchanSentAt || order.transferPending) {
        setNotice("Commande rouverte. Vérifie le contenu du panier Auchan avant un nouveau transfert.");
      }
    });
  }

  function send(confirmation?: string) {
    setGuard(null);
    setClearCartOpen(false);
    void run(async initial => {
      try {
        const fresh = !confirmation && !initial.transferPending;
        const order = fresh ? await prepareShoppingPlan(initial) : initial;
        if (!order || fresh && !await verify(order)) return;
        const value = await request(order, "send", { confirmation });
        if (value) {
          update(order, value);
          setNotice("Articles ajoutés au panier Auchan. Choisis ensuite le créneau et paie sur Auchan.");
        }
      } catch (reason) {
        setReload(value => value + 1);
        throw reason;
      }
    });
  }

  function clearCart() {
    if (!guard) return;
    void run(async order => {
      const result = await exchange(order, "clear_cart", { confirmation: guard.fingerprint });
      if (result?.status === "auchan_cart_empty") {
        setGuard(null);
        setClearCartOpen(false);
        setNotice("Panier Auchan vide. Ta liste Frigolo est prête à être transférée.");
      }
    });
  }

  function openOperation(operation: "cancel" | "postpone") {
    setFeedback("");
    setTargetWeek("");
    setOrderOperation(operation);
  }

  function archiveSelected() {
    if (!orderOperation) return;
    void run(async order => {
      const result = await exchange(order, orderOperation, {
        archiveId: order.archive ? order.id : undefined,
        targetWeek: orderOperation === "postpone" ? targetWeek : undefined,
      }) as { archiveId: string; origin?: Versioned; destination?: Versioned; target?: string } | null;
      if (!result) return;
      if (result.origin) onBasket(order.week, result.origin);
      if (result.target && result.destination) {
        onBasket(result.target, result.destination);
        onWeekSelect(result.target);
      }
      setSelectedId(result.target ? "semaine-" + result.target : result.archiveId);
      setOrderOperation(null);
      setShopping(false);
      setIssuesOnly(false);
      if (!order.archive) {
        try {
          localStorage.setItem(checksKey + result.archiveId, JSON.stringify(checks));
          localStorage.removeItem(checksKey + order.id);
        } catch {}
      }
      setNotice(result.target ? `Commande reportée à la semaine du ${weekLabel(result.target)}.` : "Commande annulée.");
      setReload(value => value + 1);
    });
  }

  function toggle(key: string) {
    const next = checks.includes(key) ? checks.filter(item => item !== key) : [...checks, key];
    setChecks(next);
    try { localStorage.setItem(checksKey + selectedId, JSON.stringify(next)); } catch {}
  }

  function confirmPurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = String(data.get("total") ?? "").trim().replace(",", ".");
    if (value && !/^\d{1,5}(\.\d{1,2})?$/.test(value)) {
      setFeedback("Indique un total valide en euros ou laisse le champ vide."); return;
    }
    setPurchaseOpen(false);
    void run(async order => {
      const result = await request(order, "purchase", { channel: data.get("channel"), totalCents: value ? Math.round(Number(value) * 100) : null });
      const purchase = result?.basket.purchases.at(-1);
      if (!purchase) return;
      setSelectedId(purchase.id);
      setShopping(false);
      setNotice("Achat confirmé. Les recettes ont été ajoutées dans À cuisiner.");
      try { localStorage.setItem(checksKey + purchase.id, JSON.stringify(checks)); } catch {}
      setReload(value => value + 1);
    });
  }

  if (loading) return <p className="empty" role="status">Chargement des commandes…</p>;
  const stateLabel = (order: Order) => order.archive ? order.archive.postponedTo ? "Reportée" : "Annulée"
    : order.purchase ? "Achat confirmé" : order.auchanSentAt ? "Transmise" :
    order.transferPending ? "À vérifier" : order.shoppingPlan ? "Liste prête" : "Brouillon";
  const orderList = <section className="surface orders-list" tabIndex={0} aria-label="Commandes de la plus récente à la plus ancienne">
    <ol>{orders.map(order => {
      const value = estimate(order);
      return <li key={order.id}><button className="order-list-button" type="button" onClick={() => select(order)}
        aria-current={order.id === selectedId ? "true" : undefined} disabled={pending || draftBusy}>
        <span className="order-list-week"><strong>{relativeWeekLabel(order.week, currentWeek)}</strong><span className="muted small">{weekLabel(order.week)}</span></span>
        {order.menuEstimate && !order.shoppingPlan ? <DraftOrderPrices order={order} /> : <strong title={value.label}>{value.amount}</strong>}
        <span className="muted small">{count(order.meals.length, "menu")} · {count(order.products.length, "produit en plus", "produits en plus")}</span>
        <span className={order.purchase ? "order-state purchased" : "order-state"}>{stateLabel(order)}</span>
      </button></li>;
    })}</ol>
  </section>;
  if (!selected) return <div className="orders-layout" data-detail="false">
    {orderList}
    <section className="surface order-detail order-box" aria-label="Détail de la commande">
      {feedback ? <><p role="alert">{feedback}</p>
        <button className="button" onClick={() => {setLoading(true); setFeedback(""); setReload(value => value + 1);}}>Réessayer</button></>
        : <p>Aucune commande pour la semaine du {weekLabel(week)}.</p>}
    </section>
  </div>;

  const plan = selected.shoppingPlan ?? (selected.purchase || selected.auchanSentAt ? makeShoppingPlan(selected) : undefined);
  const groceries = plan?.filter(line => !line.skipped) ?? [];
  const checked = groceries.filter(line => checks.includes(line.key)).length;
  const missing = groceries.filter(line => !line.product || !line.product.id.startsWith("auchan-")).length;
  const issues = groceries.filter(line => !!lineOfferIssue(line, selected.offerChecks?.[line.key])).length;
  const showIssues = issuesOnly && issues > 0;
  const issuesLabel = showIssues ? "Afficher toute la liste" : count(issues, "équivalent à résoudre", "équivalents à résoudre");
  const editDraft = stage === 0 && !selectedClosure;
  const price = estimate(selected);

  const cartUrl = "https://www.auchan.fr/checkout/cart/";

  const targetOptions = Array.from({ length: 5 }, (_, index) => shiftWeek(currentWeek, index * 7))
    .filter(option => option > selected.week)
    .map(option => {
      const entries = orders.filter(order => order.week === option && !order.archive);
      const reason = entries.some(order => order.purchase) ? "achat confirmé"
        : entries.some(order => order.shoppingPlan || order.auchanSentAt || order.transferPending) ? "liste déjà préparée" : "";
      return { week: option, reason };
    });
  const canCancel = stage < 3 && !selected.transferPending;
  const canPostpone = canCancel || stage === 4 && !selected.archive?.postponedTo;
  const operationActions = <>
    {canCancel && <button type="button" className="button" disabled={pending || draftBusy} onClick={() => openOperation("cancel")}>
      <X size={16} aria-hidden="true" /> Annuler la commande
    </button>}
    {canPostpone && <button type="button" className="button" disabled={pending || draftBusy} onClick={() => openOperation("postpone")}>
      <CalendarDays size={16} aria-hidden="true" /> Reporter
    </button>}
  </>;

  function downloadList() {
    if (!selected) return;
    const text = ["Frigolo · " + weekLabel(selected.week), ...groceries.map(line =>
      `${checks.includes(line.key) ? "[x]" : "[ ]"} ${line.product?.name ?? line.label} · ${lineAmount(line)}`)].join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = `frigolo-${selected.week}.txt`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <>
    <div className="orders-layout" data-detail={detail ? "true" : "false"}>
      {orderList}
      <section className="surface order-detail" aria-label="Détail de la commande">
        <header className="order-detail-top">
          <button type="button" className="text-button orders-back" onClick={() => setDetail(false)} disabled={pending}><ArrowLeft size={16} /> Commandes</button>
          <div className="order-detail-heading">
            <div><h2>{weekLabel(selected.week)}</h2><p className="muted small">
              {selected.purchase ? `Achetée le ${purchaseDate.format(new Date(selected.purchase.date))}` :
                `${count(selected.meals.length, "menu")} · ${count(selected.products.length, "produit supplémentaire")}`}
            </p></div><span className={selected.purchase ? "order-state purchased" : "order-state"}>{stateLabel(selected)}</span>
          </div>
          {stage !== 4 && <ol className="order-steps" aria-label="Étapes de la commande">
            {["Commande", "Courses", shopping && stage === 1 || selected.purchase?.channel === "store" ? "En magasin" : "Transfert", "Achat"].map((label, index) => {
              const finished = index < stage || stage === 3;
              const canReturn = !selected.purchase && finished && index < 2;
              const content = <><span className="order-step-dot" aria-hidden="true">{finished ? <Check size={14} /> : index + 1}</span><span>{label}</span></>;
              return <li key={index} data-finished={finished || undefined} aria-current={index === stage && !finished ? "step" : undefined}>
                {canReturn ? <button type="button" className="order-step-return" disabled={pending}
                  aria-label={index === 0 ? "Revenir à Commande" : "Revenir aux courses"}
                  onClick={() => {
                    if (index === 0 || selected.transferPending) setReturnStep(index === 0 ? "order" : "shopping");
                    else reopen("shopping");
                  }}>{content}</button> : content}
              </li>;
            })}
          </ol>}
        </header>
        <div className="order-detail-scroll" ref={scroll} tabIndex={0} aria-label="Contenu de la commande">
          {selected.archive?.postponedTo && <p className="feedback">Reportée à la semaine du {weekLabel(selected.archive.postponedTo)}.</p>}
          {(stage === 0 || stage >= 3 && !shopping) && <div className="order-sources">
            {selected.meals.length > 0 && <section className="order-source"><h3>Menus</h3><ul className="cart-list">{selected.meals.map(meal =>
              <BasketRow key={meal.id} title={meal.recipe.title} detail={count(meal.portions, "portion")} recipe image={selected.mealImages?.[meal.id]}
                pending={draftBusy || pending} editLabel={`Régler les portions de ${meal.recipe.title}`}
                edit={editDraft ? () => onDraftMeal(selected.week, meal) : undefined}
                remove={editDraft ? () => onDraftRemove(selected.week, "meals", meal.id) : undefined} />)}</ul></section>}
            {selected.products.length > 0 && <section className="order-source"><h3>Produits supplémentaires</h3><ul className="cart-list">{selected.products.map(product =>
              <BasketRow key={product.id} title={product.name} detail={`${product.units} × ${product.format}${product.auchanShipping ? " · Expédition séparée" : ""}`} image={product.image}
                pending={draftBusy || pending} editLabel={`Régler la quantité de ${product.name}, ${product.format}`}
                edit={editDraft ? () => onDraftProduct(selected.week, product) : undefined}
                remove={editDraft ? () => onDraftRemove(selected.week, "products", product.id) : undefined} />)}</ul></section>}
          </div>}
          {stage === 1 && !shopping && <>
            <div className="order-list-heading">
              <h3>{showIssues ? "Équivalents à résoudre" : "Liste de courses proposée"}</h3>
              {!!groceries.length && <button type="button" className="icon-button" onClick={downloadList} aria-label="Télécharger la liste" title="Télécharger la liste">
                <ArrowDownToLine size={16} aria-hidden="true" />
              </button>}
              {showIssues && groceries.some(line => line.need && !line.product) &&
                <button className="text-button small" disabled={pending} onClick={prepare}>Chercher les formats manquants</button>}
            </div>
            <ul className="order-edit-list">
              {plan?.map(line => {
                const issue = lineOfferIssue(line, selected.offerChecks?.[line.key]);
                if (showIssues && !issue) return null;
                return <li className="order-edit-row" key={line.key} data-skipped={line.skipped || undefined} data-offer-issue={!!issue || undefined}>
                  <button type="button" className="order-line-button" disabled={pending || line.skipped} onClick={() => setPicker(line)}
                    aria-label={`${issue ? "Trouver un équivalent pour" : "Modifier"} ${line.label}`}>
                    <ProductThumbnail key={line.product?.image} product={line.product} />
                    <span className="order-line-title">
                      <strong>{line.product?.name ?? line.label}</strong>
                      {line.product && <span className="muted small">{line.product.units} × {packFormat(line.product)}{line.habitual && " · Produit habituel"}</span>}
                      {line.need && <span className="muted small">{line.label} · {ingredientAmount(remaining(line), line.need.unit)} à acheter</span>}
                      {issue && <span className="order-offer-issue small">{issue}</span>}
                    </span>
                    {line.product?.cents != null && !line.skipped && <strong className="order-line-price">{euro(line.product.cents * line.product.units)}</strong>}
                    {!line.skipped && <ChevronRight className="order-line-chevron" size={16} aria-hidden="true" />}
                  </button>
                  <button type="button" className="button order-line-remove" disabled={pending}
                    aria-label={`${line.skipped ? "Rétablir" : "Retirer"} ${line.label}`}
                    onClick={() => void edit(line, { skipped: !line.skipped, ...(line.skipped && line.need && remaining(line) === 0 ? { stock: 0 } : {}) })}>
                    {line.skipped ? "Rétablir" : "Retirer"}
                  </button>
                </li>;
              })}
            </ul>
          </>}
          {stage === 2 && !shopping && <div className="feedback">
            <h3>{selected.auchanSentAt ? "Panier préparé chez Auchan" : "Transfert à vérifier"}</h3>
            <p>{selected.auchanSentAt ? "Choisis ton créneau et paie sur Auchan Épagny, puis confirme l’achat ici." :
              "Vérifie les quantités chez Auchan avant de confirmer l’achat."}</p>
          </div>}
          {shopping && <><h3>{stage === 1 ? "Mode courses" : "Liste de courses"}</h3><ul className="order-edit-list">{groceries.map(line => <li key={line.key}>
            <label className="order-check"><input type="checkbox" disabled={stage !== 1} checked={checks.includes(line.key)} onChange={() => toggle(line.key)} />
              <ProductThumbnail key={line.product?.image} product={line.product} />
              <span className="order-check-name">{line.product?.name ?? line.label}</span><strong>{lineAmount(line)}</strong></label>
          </li>)}</ul></>}
        </div>
        <div className="order-detail-bottom">
          {feedback && <p role="alert" className="error small">{feedback}</p>}
          {(notice || progress) && <p role="status" className="small">{progress || notice}</p>}
          {stage === 1 && !shopping && <div className="order-plan-footer">
            <div className="order-plan-buttons" data-has-issues={issues > 0 || undefined}>
              {issues > 0 && <button type="button" className="button order-issues" aria-label={issuesLabel} title={issuesLabel}
                aria-pressed={showIssues} onClick={() => {
                  setIssuesOnly(!showIssues); scroll.current?.scrollTo(0, 0);
                }}>
                <span className="order-issues-label" aria-hidden="true">{issuesLabel}</span>
                <span className="order-issues-count" aria-hidden="true"><TriangleAlert size={14} />{issues}</span>
              </button>}
              <button type="button" className="button" aria-label="Vérifier chez Auchan" disabled={pending || !groceries.length}
                onClick={() => void run(async order => { await verify(order, true); })}>
                <Search size={16} /><span aria-hidden="true">Vérifier<span className="order-action-long"> chez Auchan</span></span>
              </button>
              <button type="button" className="button" aria-label="Mode courses" disabled={pending || !groceries.length} onClick={() => setStoreShopping(true)}>
                <ListChecks size={16} /><span className="order-action-courses" aria-hidden="true"><span className="order-action-long">Mode </span>courses</span>
              </button>
              <button type="button" className="button primary" aria-label="Transférer à Auchan"
                disabled={pending || !groceries.length || missing > 0} onClick={() => send()}>
                <Send size={16} /><span aria-hidden="true">Transférer<span className="order-action-long"> à Auchan</span></span>
              </button>
            </div>
            <div className="order-plan-total"><small className="muted">{price.label}</small><strong>{price.amount}</strong></div>
          </div>}
          {stage === 1 && <div className="order-actions order-secondary-actions">
            {operationActions}
            {groceries.length > 0 && checked === groceries.length && <button type="button" className="button primary" disabled={pending}
              onClick={() => { setFeedback(""); setPurchaseOpen(true); }}>Confirmer mes achats</button>}
          </div>}
          {(stage !== 1 || shopping) && <div className="order-actions">
            {stage === 0 && <>{operationActions}
              <button className="button primary" disabled={pending || draftBusy} onClick={prepare}><Sparkles size={16} /> Préparer la liste de courses</button>
            </>}
            {shopping && <>
              <button className="button" onClick={downloadList} aria-label="Télécharger la liste"><ArrowDownToLine size={16} /></button>
              <button className="button" onClick={() => setShopping(false)}>Détail</button>
            </>}
            {stage === 2 && !shopping && <>
              {operationActions}
              <a className="button" href={cartUrl} target="_blank" rel="noopener noreferrer">Ouvrir Auchan</a>
              {selected.transferPending && <button className="button" disabled={pending} onClick={() => send()}>Vérifier le transfert</button>}
              <button className="button primary" disabled={pending} onClick={() => { setFeedback(""); setPurchaseOpen(true); }}>Confirmer l’achat</button>
            </>}
            {stage >= 3 && !shopping && <>
              {stage === 4 && operationActions}
              {groceries.length > 0 && <button className="button" onClick={() => setShopping(true)}>Liste de courses</button>}
              {stage === 3 && selected.meals.length > 0 && <button className="button primary" onClick={() => onCook(selected.week)}>Voir dans À cuisiner <ArrowRight size={16} /></button>}
            </>}
          </div>}
        </div>
      </section>
    </div>
    {storeShopping && stage === 1 && <StoreShopping key={selected.id} groceries={groceries} checks={checks} toggle={toggle}
      aisles={aisleSuggestions?.week === selected.week && aisleSuggestions?.revision === selected.revision ? aisleSuggestions?.items : undefined}
      close={() => setStoreShopping(false)} />}
    {report && <OfferReport report={report} pending={pending} feedback={feedback}
      close={() => { if (!pending) { setReport(null); setFeedback(""); } }}
      search={line => { setReport(null); setPicker(line); }} apply={keys => applyReview(report, keys)} />}
    {picker && <OrderDialog title={picker.label} close={() => setPicker(null)}>
      <LinePicker line={picker} meals={selected.meals} mealImages={selected.mealImages} status={selected.offerChecks?.[picker.key]} sessionVersion={sessionVersion} onLogin={onLogin}
        onVerification={verification => { setPicker(null); onVerification(verification); }}
        choose={change => { setPicker(null); void edit(picker, change); }} />
    </OrderDialog>}
    {guard && <OrderDialog title={clearCartOpen ? "Vider le panier Auchan ?" : "Le panier Auchan n’est pas vide"} className="order-cart-guard"
      close={() => {
        if (pending) return;
        if (clearCartOpen) { setClearCartOpen(false); setFeedback(""); }
        else setGuard(null);
      }}>
      <div className="dialog-form">
        <div className="order-cart-warning"><TriangleAlert size={20} aria-hidden="true" />
          {clearCartOpen
            ? <p>Les <strong>{count(guard.count, "ligne")}</strong> seront retirées du panier Auchan. Ta liste de courses restera dans Frigolo.</p>
            : <p>{guard.reason === "changed" && "Le panier a changé depuis la vérification. "}
              {guard.reason === "incomplete" && "Auchan n’a pas confirmé le retrait de tous les articles. "}
              Ton panier contient <strong>{count(guard.count, "ligne")}</strong>. Un transfert ajoutera les articles de ta liste.</p>}
        </div>
        {!clearCartOpen && selected.auchanReopened && <p className="muted small">Les articles d’un envoi précédent peuvent encore être présents. Vérifie les quantités chez Auchan avant de transférer à nouveau.</p>}
        {feedback && <p className="error small" role="alert">{feedback}</p>}
        {clearCartOpen ? <div className="order-cart-guard-actions confirm-clear">
          <button type="button" className="button" disabled={pending} onClick={() => { setClearCartOpen(false); setFeedback(""); }}>
            <X size={16} aria-hidden="true" /> <span>Annuler</span>
          </button>
          <button type="button" className="button order-clear-cart" disabled={pending} onClick={clearCart}>
            <Trash2 size={16} aria-hidden="true" /> <span>{pending ? "Vidage en cours…" : "Confirmer le vidage"}</span>
          </button>
        </div> : <div className="order-cart-guard-actions">
          <a className="button" href={cartUrl} target="_blank" rel="noopener noreferrer" aria-label="Voir le panier Auchan">
            <ShoppingBag size={16} aria-hidden="true" /> <span>Voir le panier</span>
          </a>
          <button type="button" className="button order-clear-cart" disabled={pending} onClick={() => setClearCartOpen(true)}>
            <Trash2 size={16} aria-hidden="true" /> <span>Vider</span>
          </button>
          <button type="button" className="button" onClick={() => setGuard(null)}><X size={16} aria-hidden="true" /> <span>Annuler</span></button>
          <button type="button" className="button primary" aria-label="Je transfère quand même" onClick={() => send(guard.fingerprint)}>
            <Send size={16} aria-hidden="true" /> <span>Transférer</span>
          </button>
        </div>}
      </div>
    </OrderDialog>}
    {orderOperation && <OrderDialog title={orderOperation === "cancel" ? "Annuler la commande ?" : "Reporter la commande"}
      close={() => { if (!pending) setOrderOperation(null); }}>
      <div className="dialog-form">
        {orderOperation === "cancel"
          ? <p>Les menus et les produits resteront visibles dans la commande annulée.</p>
          : <>
            <p>Les menus et les produits supplémentaires seront ajoutés au brouillon de la semaine choisie. Sa liste de courses pourra ensuite être préparée.</p>
            <label>Semaine de destination<select value={targetWeek} onChange={event => setTargetWeek(event.target.value)} disabled={pending}>
              <option value="">Choisir une semaine</option>
              {targetOptions.map(option => <option key={option.week} value={option.week} disabled={!!option.reason}>
                {relativeWeekLabel(option.week, currentWeek)} · {weekLabel(option.week)}{option.reason && ` · ${option.reason}`}
              </option>)}
            </select></label>
            {!targetOptions.some(option => !option.reason) && <p className="muted small">Aucune semaine ultérieure n’est disponible dans le calendrier Frigolo.</p>}
          </>}
        {selected.auchanSentAt && <p className="muted small">Les articles déjà transférés restent dans ton panier Auchan.</p>}
        {feedback && <p className="error small" role="alert">{feedback}</p>}
        <div className="order-actions">
          <button type="button" className="button" disabled={pending} onClick={() => { setOrderOperation(null); setFeedback(""); }}>Retour</button>
          <button type="button" className="button primary" disabled={pending || orderOperation === "postpone" &&
            !targetOptions.some(option => option.week === targetWeek && !option.reason)} onClick={archiveSelected}>
            {orderOperation === "cancel" ? "Confirmer l’annulation" : "Confirmer le report"}
          </button>
        </div>
      </div>
    </OrderDialog>}
    {returnStep && <OrderDialog title={returnStep === "order" ? "Revenir à Commande" : "Revenir aux courses"} close={() => { if (!pending) setReturnStep(null); }}>
      <div className="dialog-form">
        <p>{returnStep === "order" ? "Les menus et les produits supplémentaires sont conservés. Une nouvelle liste de courses remplacera la liste préparée et ses modifications."
          : "La liste de courses redevient modifiable. Auchan n’a pas confirmé le résultat du dernier transfert."}</p>
        {(selected.auchanSentAt || selected.transferPending) && <p className="muted small">Les articles déjà ajoutés restent dans le panier Auchan.</p>}
        {feedback && <p role="alert" className="error">{feedback}</p>}
        <div className="order-actions">
          <button type="button" className="button" disabled={pending} onClick={() => setReturnStep(null)}>Annuler</button>
          <button type="button" className="button primary" disabled={pending} onClick={() => reopen(returnStep)}>Revenir à cette étape</button>
        </div>
      </div>
    </OrderDialog>}
    {purchaseOpen && <OrderDialog title="Confirmer l’achat" close={() => setPurchaseOpen(false)}>
      <form className="dialog-form" onSubmit={confirmPurchase}>
        <p>Une fois l’achat confirmé, les recettes seront disponibles dans À cuisiner.</p>
        <p className="muted small">{stage === 2 ? "Achat sur Auchan" : "Achat en magasin"}</p>
        <input type="hidden" name="channel" value={stage === 2 ? "auchan" : "store"} />
        <label>Total payé en euros (facultatif)<input name="total" inputMode="decimal" maxLength={8} placeholder="Ex. 59,40" /></label>
        {feedback && <p role="alert" className="error">{feedback}</p>}
        <button className="button primary" disabled={pending}><ShoppingBag size={16} /> Oui, achat effectué</button>
      </form>
    </OrderDialog>}
  </>;
}

function offerIssue(status?: OrderOfferStatus) {
  if (status === "unmatched") return "Aucun équivalent Auchan associé";
  if (status === "unavailable") return "Offre non retrouvée pour ta livraison";
  if (status === "unverified") return "Disponibilité à revérifier";
  return "";
}

function lineOfferIssue(line: ShoppingLine, status?: OrderOfferStatus) {
  if (line.skipped) return "";
  return offerIssue(!line.product?.id.startsWith("auchan-") ? "unmatched" : status);
}

function lineAmount(line: Pick<ShoppingLine, "need" | "product" | "stock">) {
  if (line.product) return `× ${line.product.units} · ${packFormat(line.product)}`;
  if (line.need) return ingredientAmount(Math.max(0, line.need.quantity - (line.stock ?? 0)), line.need.unit);
  return "";
}

function ingredientAmount(value: number, unit: NonNullable<ShoppingLine["need"]>["unit"]) {
  if (value >= 1000 && unit !== "pièce") return `${quantity(value / 1000)} ${unit === "ml" ? "L" : "kg"}`;
  return `${quantity(value)} ${unit}`;
}
