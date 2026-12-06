"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Image from "next/image";
import { ArrowDownToLine, ArrowRight, BookOpen, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Plus, Search, ShoppingBag, ShoppingBasket, Sparkles, Star, Utensils, X } from "lucide-react";
import { z } from "zod";
import { sampleProducts, type AuchanVerification, type CatalogueResult, type ProductListing } from "@/lib/catalogue";
import { cookingMethods, emptyBasket, euro, ingredientsFor, mealCategories, mealSchema, mondayInParis, mondaySchema, moments, productIdentity, productSearchText, quantity, recipeCategory, recipeCooking, recipeSchema, relativeWeekLabel, sameProduct, shiftWeek, suggestionSchema, weeklyMenuCount, weekLabel, type Basket, type CookingMethod, type Meal, type MealCategory, type Moment, type Product, type ShoppingHistory, type Suggestion, type Versioned } from "@/lib/domain";

type PageName = "Menus" | "Produits" | "Commande" | "À cuisiner";
type RecipeDetail = Omit<Meal, "id"> & { id?: string };
const defaultPortions = 4;
const mealDraftKey = "frigolo-meal-draft";
const mealDraftSchema = z.object({ week: mondaySchema, meal: mealSchema });
const purchaseDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Europe/Paris" });

function requiresLogin(response: Response) {
  return response.type === "opaqueredirect" || response.status === 401 || response.status === 403;
}

function Modal({ title, children, onClose, className = "" }: {
  title: string; children: ReactNode; onClose: () => void; className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className={className} aria-label={title} onCancel={event => {
    event.preventDefault();
    onClose();
  }}>
    <div className="dialog-heading">
      <h2>{title}</h2>
      <button className="icon-button" aria-label="Fermer" onClick={onClose}><X size={20} /></button>
    </div>
    {children}
  </dialog>;
}

function BasketPanel({ basket, week, pending, edit, remove, adjust, navigate }: {
  basket: Basket; week: string; pending: boolean;
  edit: (meal: Meal) => void; remove: (meal: Meal) => void; adjust: (id: string, delta: number) => void;
  navigate: (page: PageName) => void;
}) {
  return <>
    <p className="muted basket-date">{weekLabel(week)}</p>
    {!basket.meals.length && <p className="empty small">Ajoute un menu pour commencer ta semaine.</p>}
    {moments.map(moment => {
      const meals = basket.meals.filter(meal => meal.moment === moment);
      if (!meals.length) return null;
      return <section className="cart-group" key={moment}><h3>{moment}</h3>
        {meals.map(meal => <div className="cart-line" key={meal.id}>
          <div><p>{meal.recipe.title}</p><button className="text-button small" disabled={pending} onClick={() => edit(meal)}>{meal.portions} portions · Modifier</button></div>
          <button className="icon-button" disabled={pending} aria-label={`Retirer ${meal.recipe.title}`} onClick={() => remove(meal)}><X size={16} /></button>
        </div>)}
      </section>;
    })}
    <section className="cart-group"><h3>Produits ajoutés</h3>
      {basket.products.map(product => <div className="cart-line" key={product.id}>
        <div><p>{product.units} × {product.name}</p><span className="muted small">{product.format}{product.auchanShipping && " · Expédition séparée"}</span></div>
        <button className="icon-button" disabled={pending} aria-label={`Retirer une unité de ${product.name}, ${product.format}`} onClick={() => adjust(product.id, -1)}><X size={16} /></button>
      </div>)}
      <button className="text-button" onClick={() => navigate("Produits")}>Chercher des produits <ArrowRight size={14} /></button>
    </section>
    <div className="cart-footer">
      <button className="button primary full" disabled={pending || !basket.meals.length && !basket.products.length} onClick={() => navigate("Commande")}>Vérifier le panier <ArrowRight size={17} /></button>
    </div>
  </>;
}

export function Frigolo({ thisWeek, initialWeek }: { thisWeek: string; initialWeek: string }) {
  const [week, setWeek] = useState(initialWeek);
  const [currentWeek, setCurrentWeek] = useState(thisWeek);
  const [stored, setStored] = useState<Versioned | null>(null);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState<PageName>("Menus");
  const [categories, setCategories] = useState<MealCategory[]>([]);
  const [cooking, setCooking] = useState<CookingMethod | "">("");
  const [calories, setCalories] = useState("");
  const [time, setTime] = useState("");
  const [vegetarian, setVegetarian] = useState(false);
  const [search, setSearch] = useState("");
  const [catalogue, setCatalogue] = useState<CatalogueResult | null>(null);
  const [cataloguePage, setCataloguePage] = useState(1);
  const [catalogueBusy, setCatalogueBusy] = useState(false);
  const [catalogueError, setCatalogueError] = useState("");
  const [catalogueRetry, setCatalogueRetry] = useState(0);
  const [shopping, setShopping] = useState<ShoppingHistory | null>(null);
  const [shoppingError, setShoppingError] = useState("");
  const [shoppingBusy, setShoppingBusy] = useState(false);
  const [shoppingRetry, setShoppingRetry] = useState(0);
  const [generated, setGenerated] = useState<Record<string, Suggestion[]>>({});
  const [weeklyMenus, setWeeklyMenus] = useState<{ week: string; recipes: Suggestion[]; enabled: boolean; readyImages: string[] } | null>(null);
  const [photoReload, setPhotoReload] = useState(0);
  const [weeklyError, setWeeklyError] = useState(false);
  const [exclusions, setExclusions] = useState("");
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [generatingDialog, setGeneratingDialog] = useState(false);
  const [verification, setVerification] = useState<AuchanVerification | null>(null);
  const [showVerification, setShowVerification] = useState(false);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [verificationError, setVerificationError] = useState("");
  const [mobileCart, setMobileCart] = useState(false);
  const [recipeDetail, setRecipeDetail] = useState<RecipeDetail | null>(null);
  const [selected, setSelected] = useState<Meal | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loginRequired, setLoginRequired] = useState(false);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const desktopCart = useRef<HTMLElement>(null);
  const lastWeek = shiftWeek(currentWeek, 4 * 7);
  const changeWeek = useCallback((next: string) => {
    if (saving.current || next === week || next < currentWeek || next > lastWeek) return;
    setStored(null); setWeek(next); setError(""); setNotice("");
  }, [week, currentWeek, lastWeek]);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(mealDraftKey);
      if (saved) {
        const draft = mealDraftSchema.safeParse(JSON.parse(saved));
        sessionStorage.removeItem(mealDraftKey);
        const current = mondayInParis();
        if (draft.success && draft.data.week >= current && draft.data.week <= shiftWeek(current, 28)) {
          setWeek(draft.data.week);
          setSelected(draft.data.meal);
        }
      }
    } catch {}
    if ("serviceWorker" in navigator && window.isSecureContext && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    const media = window.matchMedia("(max-width: 720px)");
    const closeOnDesktop = () => { if (!media.matches) setMobileCart(false); };
    const refreshCurrentWeek = () => setCurrentWeek(mondayInParis());
    media.addEventListener("change", closeOnDesktop);
    window.addEventListener("focus", refreshCurrentWeek);
    const calendarTimer = window.setInterval(refreshCurrentWeek, 60000);
    return () => {
      media.removeEventListener("change", closeOnDesktop);
      window.removeEventListener("focus", refreshCurrentWeek);
      window.clearInterval(calendarTimer);
    };
  }, []);

  useEffect(() => {
    if (!pending && week < currentWeek) changeWeek(currentWeek);
    if (!pending && week > lastWeek) changeWeek(lastWeek);
  }, [changeWeek, currentWeek, lastWeek, pending, week]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/semaines?week=${encodeURIComponent(week)}`, { cache: "no-store", signal: controller.signal, redirect: "manual" })
      .then(async response => {
        if (requiresLogin(response)) {
          if (!controller.signal.aborted) {
            setLoginRequired(true);
            setError("Ta session Frigolo a expiré. Reconnecte-toi pour accéder au panier.");
          }
          return;
        }
        if (!response.ok) throw Error();
        const value = await response.json() as Versioned;
        if (!controller.signal.aborted) {
          setStored(value);
          setLoginRequired(false);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setError("Impossible de charger le panier de cette semaine."); });
    return () => controller.abort();
  }, [week, retry]);

  useEffect(() => {
    if (page !== "Produits" && page !== "Commande") return;
    const controller = new AbortController();
    setShoppingError("");
    fetch("/api/courses", { cache: "no-store", signal: controller.signal, redirect: "manual" })
      .then(async response => {
        if (requiresLogin(response)) {
          if (!controller.signal.aborted) {
            setLoginRequired(true);
            setError("Ta session Frigolo a expiré. Reconnecte-toi pour retrouver tes courses.");
          }
          return;
        }
        if (!response.ok) throw Error();
        const result = await response.json() as ShoppingHistory;
        if (!controller.signal.aborted) setShopping(result);
      })
      .catch(() => { if (!controller.signal.aborted) setShoppingError("Impossible de charger tes favoris et l’historique."); });
    return () => controller.abort();
  }, [page, shoppingRetry]);

  useEffect(() => {
    if (page !== "Produits") return;
    const controller = new AbortController();
    setCatalogueBusy(true); setCatalogueError("");
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: search.trim(), page: String(cataloguePage) });
        const response = await fetch(`/api/catalogue?${params}`, {
          cache: "no-store", signal: controller.signal, redirect: "manual",
        });
        if (requiresLogin(response)) {
          setLoginRequired(true);
          setError("Ta session Frigolo a expiré. Reconnecte-toi pour chercher des produits.");
          return;
        }
        if (!response.ok) {
          const data = await response.json().catch(() => null);
          if (!controller.signal.aborted) {
            if (data?.status === "auchan_code_required") {
              setVerification(data);
              setVerificationError("");
              setShowVerification(true);
            } else {
              setCatalogueError(data?.error ?? "Le catalogue est indisponible.");
            }
          }
          return;
        }
        const result = await response.json() as CatalogueResult;
        if (!controller.signal.aborted) {
          setVerification(null);
          setShowVerification(false);
          setCatalogue(previous => {
            if (cataloguePage === 1 || previous?.source !== "auchan" || result.source !== "auchan") return result;
            const products = new Map([...previous.products, ...result.products].map(product => [product.id, product]));
            return { ...result, products: [...products.values()] };
          });
        }
      } catch {
        if (!controller.signal.aborted) setCatalogueError("Le catalogue est indisponible.");
      } finally {
        if (!controller.signal.aborted) setCatalogueBusy(false);
      }
    }, search.trim() ? 350 : 0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [page, search, cataloguePage, catalogueRetry]);

  const preparingWeek = week === currentWeek || week === shiftWeek(currentWeek, 7);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    setWeeklyError(false);
    async function refresh() {
      try {
        const response = await fetch(`/api/suggestions?week=${encodeURIComponent(week)}`, { signal: controller.signal });
        if (!response.ok) throw Error();
        const { recipes, enabled, imagesEnabled, menusPending, readyImages, pendingImages } = z.object({
          recipes: z.array(suggestionSchema).max(weeklyMenuCount),
          enabled: z.boolean(), imagesEnabled: z.boolean(), menusPending: z.boolean(),
          readyImages: z.array(z.string()), pendingImages: z.boolean(),
        }).parse(await response.json());
        if (controller.signal.aborted) return;
        setWeeklyMenus({ week, recipes, enabled, readyImages });
        setWeeklyError(false);
        const awaitingQueue = preparingWeek && imagesEnabled && recipes.some(recipe => recipe.image && !readyImages.includes(recipe.image));
        if ((preparingWeek && menusPending) || pendingImages || awaitingQueue) timer = setTimeout(refresh, 15000);
      } catch {
        if (controller.signal.aborted) return;
        setWeeklyError(true);
        timer = setTimeout(refresh, 15000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [week, preparingWeek, photoReload]);

  const basket = stored?.basket ?? emptyBasket();
  const busy = pending || !stored;
  const count = basket.meals.length + basket.products.reduce((total, item) => total + item.units, 0);
  const ingredients = ingredientsFor(basket.meals);
  const toCook = basket.purchases.flatMap(purchase => purchase.meals.filter(meal => !meal.done).map(meal => ({ purchase, meal })));
  const productTotal = (prefix: string, shipping = false) => basket.products
    .filter(product => product.id.startsWith(prefix) && Boolean(product.auchanShipping) === shipping)
    .reduce((sum, product) => sum + (product.cents ?? 0) * product.units, 0);
  const sampleTotal = productTotal("demo-");
  const carrefourTotal = productTotal("carrefour-");
  const auchanTotal = productTotal("auchan-");
  const auchanShippingTotal = productTotal("auchan-online-", true);
  const weekly = weeklyMenus?.week === week ? weeklyMenus : null;
  const readyImages = new Set(weekly?.readyImages);
  const visibleRecipes = [...(generated[week] ?? []), ...(weekly?.recipes ?? [])].filter(recipe =>
    (!categories.length || categories.includes(recipeCategory(recipe))) &&
    (!cooking || cooking === recipeCooking(recipe)) &&
    (!calories || recipe.calories !== null && recipe.calories <= Number(calories)) &&
    (!time || recipe.minutes <= Number(time)) && (!vegetarian || recipe.vegetarian)
  );
  const query = productSearchText(search.trim()).split(/\s+/).filter(Boolean);
  const favoriteFor = (product: Product) => shopping?.favorites.find(item => sameProduct(item, product));
  const wasPurchased = (product: Product) => shopping?.purchased.some(item => sameProduct(item, product));
  const demo = catalogue?.source === "demo";
  const liveCatalogue = catalogue && catalogue.source !== "demo" ? catalogue : null;
  const liveSearch = liveCatalogue && query.length > 0;
  const nextCataloguePage = catalogue?.source === "auchan" ? catalogue.nextPage : null;
  const savedProducts = [...(shopping?.purchased ?? []), ...(shopping?.favorites ?? []), ...basket.products]
    .map(product => demo ? product : { ...product, cents: null });
  const localProducts = [...new Map<string, ProductListing>([
    ...savedProducts, ...(demo ? sampleProducts.map(product => ({ ...product, units: 1 })) : []),
  ].map(item => [productIdentity(item), item] as const)).values()].filter(product => {
    const label = productSearchText(`${product.name} ${product.format}`);
    return query.every(word => label.includes(word));
  });
  const products = (liveSearch ? cataloguePage === 1 && (catalogueBusy || catalogueError) ? [] : [...liveCatalogue.products] : localProducts)
    .sort((a, b) => Number(Boolean(favoriteFor(b))) - Number(Boolean(favoriteFor(a))) ||
      Number(Boolean(wasPurchased(b))) - Number(Boolean(wasPurchased(a))));

  function navigate(next: PageName) {
    if (next === "Produits" && page !== next) setCataloguePage(1);
    setPage(next);
    setMobileCart(false);
  }
  function reconnect() {
    if (selected) {
      try { sessionStorage.setItem(mealDraftKey, JSON.stringify({ week, meal: selected })); }
      catch {
        setError("Impossible de garder ce brouillon. Reconnecte-toi dans un autre onglet et réessaie ici.");
        return;
      }
    }
    window.location.reload();
  }
  async function toggleFavorite(product: Product) {
    if (!shopping || shoppingBusy) return;
    setShoppingBusy(true); setShoppingError("");
    try {
      const favorite = favoriteFor(product);
      const response = await fetch("/api/courses", { method: "PUT", redirect: "manual", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product: favorite ?? product, favorite: !favorite }) });
      if (requiresLogin(response)) {
        setLoginRequired(true);
        setError("Ta session Frigolo a expiré. Reconnecte-toi pour modifier tes favoris.");
        return;
      }
      if (!response.ok) throw Error();
      const { favorites } = await response.json() as Pick<ShoppingHistory, "favorites">;
      setShopping(history => history && { ...history, favorites });
    } catch { setShoppingError("Impossible d’enregistrer ce favori."); }
    finally { setShoppingBusy(false); }
  }
  async function loadMoreOrders() {
    const offset = shopping?.nextOffset;
    if (offset == null || shoppingBusy) return;
    setShoppingBusy(true); setShoppingError("");
    try {
      const response = await fetch(`/api/courses?offset=${offset}`, { cache: "no-store", redirect: "manual" });
      if (requiresLogin(response)) {
        setLoginRequired(true);
        setError("Ta session Frigolo a expiré. Reconnecte-toi pour retrouver tes commandes.");
        return;
      }
      if (!response.ok) throw Error();
      const result = await response.json() as ShoppingHistory;
      setShopping(history => history && {
        ...result, orders: [...history.orders, ...result.orders.filter(order => !history.orders.some(item => item.id === order.id))],
      });
    } catch { setShoppingError("Impossible de charger les commandes suivantes."); }
    finally { setShoppingBusy(false); }
  }
  async function save(next: Basket, message = "") {
    if (!stored || saving.current) return false;
    saving.current = true;
    setPending(true); setError(""); setNotice(""); setLoginRequired(false);
    try {
      const response = await fetch("/api/semaines", { method: "PUT", redirect: "manual", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ week, revision: stored.revision, basket: next }) });
      if (requiresLogin(response)) {
        setLoginRequired(true);
        setError("Ta session Frigolo a expiré. Reconnecte-toi pour enregistrer le panier.");
        return false;
      }
      if (response.status === 409) {
        setStored(await response.json() as Versioned);
        setError("Le panier a été modifié sur un autre appareil. Il a été actualisé. Tu peux refaire ta modification.");
        return false;
      }
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw Error(result?.error || "Impossible d’enregistrer le panier.");
      }
      setStored(await response.json() as Versioned);
      setNotice(message);
      return true;
    } catch (reason) {
      setError(reason instanceof TypeError ? "Impossible de joindre Frigolo. Vérifie ta connexion et réessaie."
        : reason instanceof Error ? reason.message : "Impossible d’enregistrer le panier.");
      return false;
    } finally { saving.current = false; setPending(false); }
  }
  function adjust(productId: string, delta: number, addition?: Product) {
    const previous = basket.products.find(item => item.id === productId);
    let list = basket.products;
    if (previous) list = list.map(item => item.id === productId ? {
      ...(addition && /^(auchan|carrefour)-/.test(addition.id) ? addition : item), units: item.units + delta,
    } : item).filter(item => item.units > 0);
    else if (addition) list = [...list, addition];
    void save({ ...basket, products: list, validated: false }, delta > 0 ? "Produit ajouté au panier." : "");
  }
  function selectRecipe(recipe: Suggestion) {
    setSelected({ id: crypto.randomUUID(), recipe: recipeSchema.parse(recipe), moment: recipe.moment, portions: defaultPortions });
  }
  async function saveMeal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const existing = basket.meals.some(meal => meal.id === selected.id);
    const meals = existing ? basket.meals.map(meal => meal.id === selected.id ? selected : meal) : [...basket.meals, selected];
    if (await save({ ...basket, meals, validated: false }, "Repas enregistré dans la semaine.")) setSelected(null);
  }
  async function generateMenus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (generating) return;
    setGenerating(true); setGenerationError(""); setNotice("");
    try {
      const result = await fetch("/api/suggestions", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ week, moment: null, categories, cooking: cooking || null,
          maxCalories: calories ? Number(calories) : null, maxMinutes: time ? Number(time) : null, vegetarian, exclusions }) });
      const value = await result.json();
      if (!result.ok) throw Error(value.error || "La génération a échoué.");
      const recipes = z.array(suggestionSchema).min(1).max(3).parse(value.recipes);
      setGenerated(items => ({ ...items, [week]: [...recipes, ...(items[week] ?? [])].slice(0, 30) }));
      setPhotoReload(value => value + 1);
      setGeneratingDialog(false); setNotice(`${recipes.length} suggestion(s) ajoutée(s). Les calories générées sont estimées.`);
    } catch (reason) {
      setGenerationError(reason instanceof Error ? reason.message : "La génération a échoué.");
    } finally { setGenerating(false); }
  }
  async function verifyAuchan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!verification || verificationBusy) return;
    const form = event.currentTarget;
    const code = String(new FormData(form).get("code") ?? "");
    setVerificationBusy(true);
    setVerificationError("");
    try {
      const response = await fetch("/api/catalogue", { method: "POST", redirect: "manual",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: verification.id, code }) });
      if (requiresLogin(response)) {
        setShowVerification(false);
        setError("Ta session Frigolo a expiré. Reconnecte-toi pour terminer la connexion Auchan.");
        setLoginRequired(true);
        return;
      }
      const result = await response.json();
      if (response.ok && result.status === "connected") {
        setVerification(null);
        setShowVerification(false);
        setCatalogueRetry(value => value + 1);
      } else if (result.status === "closed") {
        setVerification(null);
        setShowVerification(false);
        setCatalogueError(result.error);
      } else {
        setVerificationError(result.error ?? "Impossible de vérifier le code.");
      }
    } catch { setVerificationError("Impossible de joindre Frigolo. Réessaie."); }
    finally { form.reset(); setVerificationBusy(false); }
  }
  function markPurchased() {
    if (!basket.validated || !count) return;
    const purchase = { id: crypto.randomUUID(), date: new Date().toISOString(),
      meals: basket.meals.map(meal => ({ ...meal, done: false })), products: basket.products };
    void save({ ...emptyBasket(), purchases: [...basket.purchases, purchase] }, "Achat enregistré. Les repas sont disponibles dans À cuisiner.")
      .then(ok => { if (ok) navigate("À cuisiner"); });
  }
  async function finishRecipe(purchaseId: string, mealId: string) {
    const purchases = basket.purchases.map(purchase => purchase.id !== purchaseId ? purchase : {
      ...purchase,
      meals: purchase.meals.map(meal => meal.id === mealId ? { ...meal, done: true } : meal),
    });
    if (await save({ ...basket, purchases }, "Repas marqué comme réalisé.")) setRecipeDetail(null);
  }
  function exportBasket() {
    const rows = [`Frigolo · ${weekLabel(week)}`, "", "Repas", ...basket.meals.map(meal => `- ${meal.moment} · ${meal.recipe.title} · ${meal.portions} portions`),
      "", "Ingrédients", ...ingredients.map(item => `- ${item.name} · ${quantity(item.quantity)} ${item.unit}`),
      "", "Produits ajoutés", ...basket.products.map(item =>
        `- ${item.units} × ${item.name} (${item.format})${item.auchanShipping ? " · Expédition séparée" : ""}`)];
    const url = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = `frigolo-${week}.txt`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const panel = <BasketPanel basket={basket} week={week} pending={busy} edit={setSelected} adjust={adjust} navigate={navigate}
    remove={meal => void save({ ...basket, meals: basket.meals.filter(item => item.id !== meal.id), validated: false })} />;

  return <div className="app">
    <header className="top"><div className="top-inner">
      <button className="brand" onClick={() => navigate("Menus")}><Image src="/icon-192.png?v=2" width={39} height={39} alt="" unoptimized />Frigolo</button>
      <div className="header-controls">
        <div className="week-controls">
          <button className="icon-button" disabled={pending || week <= currentWeek} aria-label="Semaine précédente" onClick={() => changeWeek(shiftWeek(week, -7))}><ChevronLeft size={17} /></button>
          <button type="button" className="week-display" aria-label="Revenir à cette semaine"
            disabled={pending || week === currentWeek} onClick={() => changeWeek(currentWeek)}>
            <CalendarDays size={16} />
            <span className="week-period" aria-live="polite">
              <strong>{relativeWeekLabel(week, currentWeek)}</strong>
              <span>{weekLabel(week)}</span>
            </span>
          </button>
          <button className="icon-button" disabled={pending || week >= lastWeek} aria-label="Semaine suivante" onClick={() => changeWeek(shiftWeek(week, 7))}><ChevronRight size={17} /></button>
        </div>
        <button className="button header-basket" aria-label={`Panier, ${count} éléments`} onClick={() => window.matchMedia("(max-width: 720px)").matches ? setMobileCart(true) : desktopCart.current?.focus()}><ShoppingBasket size={18} /><span className="basket-label">Panier</span><span className="basket-count">{count}</span></button>
      </div>
    </div></header>
    <nav className="nav" aria-label="Sections"><div className="nav-inner">
      {([["Menus", BookOpen], ["Produits", Search], ["Commande", ShoppingBag], ["À cuisiner", Utensils]] as const).map(([name, Icon]) =>
        <button key={name} aria-current={page === name ? "page" : undefined} onClick={() => navigate(name)}><Icon size={17} />{name}</button>)}
      <button className="today" disabled={pending || week === currentWeek} onClick={() => changeWeek(currentWeek)}>Cette semaine</button>
    </div></nav>

    <main className="layout">
      <aside className="desktop-cart surface" ref={desktopCart} tabIndex={-1} aria-label="Panier de la semaine">
        <h2>Panier de la semaine</h2>{panel}
      </aside>

      <section className="main-panel" aria-label={page}>
        {error && !selected && <div className="feedback error" role="alert">{error}
          {loginRequired ? <button className="text-button" onClick={reconnect}>Se reconnecter</button>
            : !stored && <button className="text-button" onClick={() => { setError(""); setRetry(value => value + 1); }}>Réessayer</button>}
        </div>}
        {notice && <p className="feedback" role="status">{notice}</p>}
        {shoppingError && (page === "Produits" || page === "Commande") && <div className="feedback error" role="alert">{shoppingError}
          <button className="text-button" onClick={() => setShoppingRetry(value => value + 1)}>Réessayer</button>
        </div>}
        {page === "Menus" && <>
          <div className="menu-actions">
            <button className="button primary" onClick={() => { setGenerationError(""); setGeneratingDialog(true); }}><Sparkles size={17} /> Générer des menus</button>
            <details className="meal-filter">
              <summary className="button">Types de repas{categories.length > 0 && ` (${categories.length})`} <ChevronDown size={16} /></summary>
              <fieldset className="surface"><legend className="sr-only">Types de repas</legend>
                {mealCategories.map(name => <label key={name}><input type="checkbox" checked={categories.includes(name)}
                  onChange={event => {
                    const checked = event.target.checked;
                    setCategories(values => checked ? [...values, name] : values.filter(value => value !== name));
                  }} />{name}</label>)}
                {categories.length > 0 && <button type="button" className="text-button" onClick={() => setCategories([])}>Afficher tous les types</button>}
              </fieldset>
            </details>
          </div>
          <div className="filters">
            <div className="filter-fields">
              <select aria-label="Type de cuisson" value={cooking} onChange={event => setCooking(event.target.value as CookingMethod | "")}>
                <option value="">Type de cuisson</option>{cookingMethods.map(method => <option key={method}>{method}</option>)}
              </select>
              <select aria-label="Calories par portion" value={calories} onChange={event => setCalories(event.target.value)}><option value="">Calories</option><option value="500">≤ 500 kcal</option><option value="650">≤ 650 kcal</option></select>
              <select aria-label="Temps total" value={time} onChange={event => setTime(event.target.value)}><option value="">Durée</option><option value="25">≤ 25 min</option><option value="40">≤ 40 min</option></select>
              <label className="veg"><input type="checkbox" checked={vegetarian} onChange={event => setVegetarian(event.target.checked)} /> Végétarien</label>
            </div>
          </div>
          {weeklyError && <p className="error" role="status">Impossible de charger les suggestions. Nouvelle tentative dans quelques instants.</p>}
          {weekly?.enabled && preparingWeek && weekly.recipes.length < weeklyMenuCount && <p className="muted small" role="status">
            Préparation des suggestions de la semaine ({weekly.recipes.length}/{weeklyMenuCount}).
          </p>}
          <div className="cards">
            {visibleRecipes.map((recipe, i) => <article className="surface card" key={recipe.title + i}>
              <button type="button" className="recipe-visual" aria-label={`Voir la recette de ${recipe.title}`}
                onClick={() => setRecipeDetail({ recipe, moment: recipe.moment, portions: defaultPortions })}>
                {recipe.image && readyImages.has(recipe.image) ? <Image className="recipe-image" src={recipe.image} width={600} height={400} alt="" unoptimized />
                  : <span className="recipe-fallback"><Utensils size={24} /> Voir la recette</span>}
                {recipeCooking(recipe) === "Bosch Cookit" && <span className="cookit-badge"><span className="cookit-robot" aria-hidden="true" /> Cookit</span>}
              </button>
              <div className="card-content"><span className="tag">{recipeCategory(recipe)}</span><h2>{recipe.title}</h2>
                <p className="muted small">{recipe.calories === null ? "Calories non renseignées" : `${recipe.calories} kcal / portion`} · {recipe.minutes} min</p>
                <button className="button soft full" disabled={busy} onClick={() => selectRecipe(recipe)} aria-label={`Ajouter ${recipe.title}`}><Plus size={16} /> Ajouter</button>
              </div>
            </article>)}
          </div>
          {!visibleRecipes.length && weekly && (!weekly.enabled || !preparingWeek || weekly.recipes.length > 0) &&
            <p className="empty">{(categories.length || cooking || calories || time || vegetarian) ? "Aucun menu ne correspond à ces filtres." : "Aucune suggestion pour cette semaine."}</p>}
        </>}

        {page === "Produits" && <>
          <label className="search"><Search size={20} /><span className="sr-only">Rechercher un produit</span><input type="search" maxLength={100} value={search} onChange={event => { setCataloguePage(1); setSearch(event.target.value); }} placeholder="Lait, pommes, lessive…" /></label>
          {verification && !showVerification && <button type="button" className="button" onClick={() => setShowVerification(true)}>Saisir le code Auchan</button>}
          {demo && <p className="muted small">Catalogue de démonstration</p>}
          {catalogueError && <p className="feedback error" role="alert">{catalogueError}
            <button type="button" className="text-button" onClick={() => setCatalogueRetry(value => value + 1)}>Réessayer</button>
          </p>}
          <p className="muted small results" aria-live="polite">{catalogueBusy && !demo ? "Recherche en cours…" : `${products.length} produit${products.length !== 1 ? "s" : ""}`}</p>
          <div className="cards">
            {products.map(product => {
              const isFavorite = Boolean(favoriteFor(product));
              return <article className="surface card product-card" key={productIdentity(product)}>
              {product.image ? <Image className="product-image" src={product.image} width={340} height={340} alt={product.name + " " + product.format} unoptimized={product.image.startsWith("https://")} />
                : <div className="recipe-fallback"><ShoppingBasket size={26} /></div>}
              <button type="button" className="icon-button favorite-button" aria-pressed={isFavorite} disabled={!shopping || shoppingBusy}
                aria-label={`Favori : ${product.name}, ${product.format}`} onClick={() => void toggleFavorite(product)}>
                <Star size={19} fill={isFavorite ? "currentColor" : "none"} />
              </button>
              <div className="card-content"><h2>{product.name}</h2><p className="muted small">{product.format}</p>
                {product.auchanShipping
                  ? <p className="muted small">Expédition séparée{product.auchanShipping.delivery && ` · ${product.auchanShipping.delivery}`}
                    {product.auchanShipping.seller && ` · Vendu par ${product.auchanShipping.seller}`}</p>
                  : product.id.startsWith("auchan-") && <p className="muted small">Avec ta livraison {liveCatalogue?.store ?? "Auchan"}</p>}
                <p className="product-price">{product.cents === null ? "Prix non renseigné" : euro(product.cents)} <span className="muted small">{product.unitPrice}</span></p>
                <button className="button soft full" disabled={busy} aria-label={`Ajouter ${product.name}, ${product.format}`} onClick={() => {
                  const id = basket.products.find(item => sameProduct(item, product))?.id ?? product.id;
                  adjust(id, 1, { ...product, units: 1 });
                }}><Plus size={16} /> Ajouter</button>
              </div>
              </article>;
            })}
          </div>
          {nextCataloguePage && !catalogueBusy && !catalogueError &&
            <button type="button" className="button" onClick={() => setCataloguePage(nextCataloguePage)}>Charger plus de produits</button>}
          {!products.length && !catalogueBusy && !catalogueError && <p className="empty">
            {liveCatalogue && search.trim().length < 2
              ? "Saisis au moins deux caractères pour chercher dans le catalogue."
              : catalogue?.source === "auchan" ? "Aucun produit livrable dans les résultats consultés."
              : "Aucun produit ne correspond à cette recherche."}
          </p>}
        </>}

        {page === "Commande" && <>
          <div className="heading"><div><h1>Vérifier la commande</h1><p>Semaine du {weekLabel(week)}</p></div></div>
          <div className="surface order-box"><h2>Liste consolidée</h2>
            {!count && <p className="muted">Ton panier est vide.</p>}
            {ingredients.length > 0 && <><h3>Ingrédients des menus</h3><ul>{ingredients.map(item =>
              <li key={item.name + item.unit}><span>{item.name}</span><strong>{quantity(item.quantity)} {item.unit}</strong></li>)}</ul></>}
            {basket.products.length > 0 && <><h3>Produits ajoutés</h3><ul>{basket.products.map(item =>
              <li key={item.id}><span>{item.name} · {item.format}{item.auchanShipping && " · Expédition séparée"}</span><strong>× {item.units}</strong></li>)}</ul></>}
            {sampleTotal > 0 && <p className="muted small">Produits de démonstration {euro(sampleTotal)}. Ingrédients et livraison sans prix vérifié.</p>}
            {carrefourTotal > 0 && <p className="muted small">Produits Carrefour · {euro(carrefourTotal)} aux prix relevés lors de l’ajout. Hors ingrédients et livraison.</p>}
            {auchanTotal > 0 && <p className="muted small">Livraison des courses Auchan · {euro(auchanTotal)} aux prix relevés lors de l’ajout. Hors ingrédients et frais.</p>}
            {auchanShippingTotal > 0 && <p className="muted small">Expédition Auchan séparée · {euro(auchanShippingTotal)} aux prix relevés lors de l’ajout. Hors frais d’expédition.</p>}
          </div>
          <div className="surface order-box"><h2>{basket.validated ? "Panier validé" : "Validation de la semaine"}</h2>
            <p className="muted">Télécharge la liste après validation. Quand les courses sont faites, confirme l’achat pour retrouver les repas dans À cuisiner.</p>
            <div className="order-actions">
              <button className="button primary" disabled={busy || !count || basket.validated} onClick={() => void save({ ...basket, validated: true }, "Panier de la semaine validé.")}><Check size={17} /> Valider le panier</button>
              <button className="button" disabled={!basket.validated} onClick={exportBasket}><ArrowDownToLine size={17} /> Télécharger la liste</button>
              {basket.validated && <button className="button" disabled={busy} onClick={markPurchased}><ShoppingBag size={17} /> Confirmer l’achat</button>}
            </div>
          </div>
          <section className="surface order-box">
            <h2>Historique des commandes</h2>
            {shopping && shopping.orders.length === 0 && <p className="muted">Aucun achat confirmé.</p>}
            {shopping?.orders.map(order => <details className="order-history" key={order.id}>
              <summary>{purchaseDate.format(new Date(order.date))} <span className="muted small">· semaine du {weekLabel(order.week)}</span></summary>
              <ul>
                {order.meals.map(meal => <li key={meal.id}><span>{meal.recipe.title}</span><strong>{meal.portions} portions</strong></li>)}
                {order.products.map(product => <li key={product.id}><span>{product.name} · {product.format}</span><strong>× {product.units}</strong></li>)}
              </ul>
            </details>)}
            {shopping?.nextOffset != null && <button className="button" disabled={shoppingBusy} onClick={() => void loadMoreOrders()}>Voir les commandes précédentes</button>}
          </section>
        </>}
        {page === "À cuisiner" && <>
          <div className="surface order-box">
            <h2>Repas à faire</h2>
            {!toCook.length && <p className="muted">{basket.purchases.length ? "Tous les repas de cette semaine ont été réalisés." : "Confirme d’abord un achat dans l’onglet Commande."}</p>}
            {toCook.length > 0 && <ul>{toCook.map(({ purchase, meal }) =>
              <li key={purchase.id + meal.id}>
                <button className="text-button recipe-link" onClick={() => setRecipeDetail(meal)}>{meal.recipe.title}<span className="muted small">{meal.moment} · {meal.portions} portions</span></button>
                <label className="done-check"><input type="checkbox" checked={false} disabled={busy} onChange={() => void finishRecipe(purchase.id, meal.id)} aria-label={`Marquer ${meal.recipe.title} comme réalisé`} /> Réalisé</label>
              </li>)}</ul>}
          </div>
          {basket.purchases.some(purchase => purchase.products.length) && <details className="surface order-box">
            <summary>Produits achetés</summary>
            {basket.purchases.filter(purchase => purchase.products.length).map(purchase => <div key={purchase.id}>
              <h3>{new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Europe/Paris" }).format(new Date(purchase.date))}</h3>
              <ul>{purchase.products.map(product => <li key={product.id}><span>{product.name} · {product.format}</span><strong>× {product.units}</strong></li>)}</ul>
            </div>)}
          </details>}
        </>}
      </section>
    </main>

    {recipeDetail && <Modal title={recipeDetail.recipe.title} onClose={() => setRecipeDetail(null)}>
      <div className="recipe-detail">
        <p className="muted">{recipeCategory(recipeDetail.recipe)} · {recipeDetail.portions} portions · {recipeDetail.recipe.minutes} min
          {recipeCooking(recipeDetail.recipe) && ` · ${recipeCooking(recipeDetail.recipe)}`}</p>
        <h3>Ingrédients</h3>
        <ul>{ingredientsFor([recipeDetail]).map(item => <li key={item.name + item.unit}>{quantity(item.quantity)} {item.unit} · {item.name}</li>)}</ul>
        <h3>Préparation</h3>
        {recipeDetail.recipe.steps?.length ? <ol>{recipeDetail.recipe.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
          : <p>Cette recette ne contient pas d’étapes de préparation.</p>}
        {(() => {
          const mealId = recipeDetail.id;
          if (!mealId) return null;
          const purchase = basket.purchases.find(item => item.meals.some(meal => meal.id === mealId && !meal.done));
          return purchase && <button className="button primary full" disabled={busy} onClick={() => void finishRecipe(purchase.id, mealId)}><Check size={17} /> Marquer comme réalisé</button>;
        })()}
      </div>
    </Modal>}
    {mobileCart && <Modal title="Panier de la semaine" className="mobile-cart" onClose={() => setMobileCart(false)}>{panel}</Modal>}
    {selected && <Modal title={basket.meals.some(meal => meal.id === selected.id) ? "Modifier le repas" : "Ajouter au panier"} onClose={() => { if (!pending) setSelected(null); }}>
      <form className="dialog-form" onSubmit={saveMeal}>
        <p>{selected.recipe.title}</p>
        <div className="form-row">
          <label>Moment du repas<select value={selected.moment} onChange={event => setSelected({ ...selected, moment: event.target.value as Moment })}>
            {moments.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Portions<input type="number" min="1" max="20" required value={selected.portions || ""} onChange={event => setSelected({ ...selected, portions: Number(event.target.value) })} /></label>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        {loginRequired && <button type="button" className="button" onClick={reconnect}>Se reconnecter</button>}
        <button className="button primary full" disabled={busy}>Enregistrer dans la semaine</button>
      </form>
    </Modal>}
    {generatingDialog && <Modal title="Générer des menus" onClose={() => { if (!generating) setGeneratingDialog(false); }}>
      <form className="dialog-form" onSubmit={generateMenus}>
        <p className="muted">Codex utilise les filtres sélectionnés. La génération utilise le compte ChatGPT connecté à Frigolo.</p>
        <label>Ingrédients à éviter<input value={exclusions} onChange={event => setExclusions(event.target.value)} maxLength={180} placeholder="Par exemple, champignons et olives" disabled={generating} /></label>
        {generationError && <p role="alert" className="error">{generationError}</p>}
        {generating && <p role="status">Codex prépare tes recettes…</p>}
        <button className="button primary full" disabled={generating}><Sparkles size={17} /> {generating ? "Génération en cours" : "Suggérer trois menus"}</button>
      </form>
    </Modal>}
    {verification && showVerification && <Modal title="Connexion Auchan" onClose={() => {
      if (!verificationBusy) setShowVerification(false);
    }}>
      <form className="dialog-form" onSubmit={verifyAuchan}>
        <p>Auchan demande un code de vérification pour reprendre la recherche.</p>
        <label>Code à six chiffres<input name="code" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" maxLength={6} required autoFocus disabled={verificationBusy} /></label>
        {verificationError && <p className="error" role="alert">{verificationError}</p>}
        <button className="button primary full" disabled={verificationBusy}>{verificationBusy ? "Vérification…" : "Valider le code"}</button>
      </form>
    </Modal>}
  </div>;
}
