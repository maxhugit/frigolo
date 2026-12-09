"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, BookOpen, CalendarDays, Check, ChevronLeft, ChevronRight, Gauge, Leaf, ListFilter, Lock, Moon, Plus, Search, Settings, ShoppingBag, ShoppingBasket, Sparkles, Star, Sun, Utensils } from "lucide-react";
import { z } from "zod";
import { compareProducts, productSorts, sampleProducts, type AuchanVerification, type CatalogueResult, type ProductListing, type ProductSort } from "@/lib/catalogue";
import { automaticMenuWeeks, basketClosure, cookingMethods, emptyBasket, euro, lowCalorieLimit, maxCustomMenusPerRequest, maxMenuInstructionsLength, mealCategories, mealSchema, mondayInParis, mondaySchema, moments, productIdentity, productSearchText, recipeCategory, recipeCooking, recipeMoment, recipeSchema, relativeWeekLabel, sameProduct, shiftWeek, suggestionSchema, weeklyMenuCount, weekLabel, type Basket, type CookingMethod, type Meal, type MealCategory, type Moment, type Product, type Recipe, type ShoppingHistory, type Suggestion, type Versioned } from "@/lib/domain";

import { Commandes, type OrderBasketSelection } from "./commandes";
import { BasketRow } from "./basket-row";
import { CookingPlanner } from "./cooking-planner";
import { Modal } from "./modal";
import { RecipePersonalization } from "./recipe-personalization";
import { RecipeDetails } from "./recipe-details";
import { frigoloTabs, type FrigoloTab } from "@/lib/navigation";
import { releases } from "@/lib/releases";
import { themeStorageKey } from "@/lib/theme";
import { sameRecipe } from "@/lib/recipe-personalization";
type RecipeDetail = Pick<Meal, "moment" | "portions"> & { recipe: Suggestion; week: string };
const mealDraftKey = "frigolo-meal-draft";
const mealDraftSchema = z.object({ week: mondaySchema, meal: mealSchema, editing: z.boolean().optional() });
const lowCalorieLabel = `Léger (≤ ${lowCalorieLimit} kcal par portion)`;
const emptyMenuFilters = { categories: [] as MealCategory[], cooking: "" as CookingMethod | "", calories: "", time: "", vegetarian: false };
type MenuFilters = typeof emptyMenuFilters;
const auchanStatusLabels = {
  checking: "Vérification Auchan…",
  connected: "Auchan connecté",
  expired: "Auchan à reconnecter",
  unconfigured: "Auchan non configuré",
  unavailable: "Auchan indisponible",
} as const;

function requiresLogin(response: Response) {
  return response.type === "opaqueredirect" || response.status === 401 || response.status === 403;
}

function recipeSelectionKey(recipe: Recipe) {
  return JSON.stringify([recipe.title, recipe.ingredients, recipe.steps ?? []]);
}

function toggleTheme() {
  const root = document.documentElement;
  const theme = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = theme;
  try { localStorage.setItem(themeStorageKey, theme); } catch {}
}

function BasketPanel({ basket, week, pending, images, editMeal, editProduct, remove, navigate, error }: {
  basket: Basket; week: string; pending: boolean; images?: Record<string, string>; error: string;
  editMeal: (meal: Meal) => void; editProduct: (product: Product) => void;
  remove: (kind: "meals" | "products", id: string) => void;
  navigate: (page: FrigoloTab) => void;
}) {
  return <>
    <div className="cart-scroll">
      <p className="muted basket-date">{weekLabel(week)}</p>
      {moments.map(moment => {
        const meals = basket.meals.filter(meal => meal.moment === moment);
        if (!meals.length) return null;
        return <section className="cart-group" key={moment}><h3>{moment}</h3>
          <ul className="cart-list">{meals.map(meal => <BasketRow key={meal.id} title={meal.recipe.title}
            detail={`${meal.portions} ${meal.portions === 1 ? "portion" : "portions"}`} recipe image={images?.[meal.id]} pending={pending}
            editLabel={`Régler les portions de ${meal.recipe.title}`} edit={() => editMeal(meal)} remove={() => remove("meals", meal.id)} />)}</ul>
        </section>;
      })}
      <section className="cart-group"><h3>Produits ajoutés</h3>
        {basket.products.length ? <ul className="cart-list">{basket.products.map(product => <BasketRow key={product.id}
          title={product.name} image={product.image} detail={`${product.units} × ${product.format}${product.auchanShipping ? " · Expédition séparée" : ""}`}
          pending={pending} editLabel={`Régler la quantité de ${product.name}, ${product.format}`}
          edit={() => editProduct(product)} remove={() => remove("products", product.id)} />)}</ul> : <p className="muted small">Aucun produit ajouté.</p>}
      </section>
    </div>
    <div className="cart-footer">
      {error && <p className="error small" role="alert">{error}</p>}
      <div className="cart-links">
        <button className="text-button" onClick={() => navigate("Menus")}>Choisir des menus <ArrowRight size={14} /></button>
        <button className="text-button" onClick={() => navigate("Produits")}>Chercher des produits <ArrowRight size={14} /></button>
      </div>
      <button className="button primary full" disabled={pending || !basket.meals.length && !basket.products.length} onClick={() => navigate("Commande")}>Vérifier le panier <ArrowRight size={17} /></button>
    </div>
  </>;
}

export function Frigolo({ thisWeek, initialWeek, initialTab, release, defaultPortions }: {
  thisWeek: string; initialWeek: string; initialTab: FrigoloTab; release: string; defaultPortions: number;
}) {
  const [week, setWeek] = useState(initialWeek);
  const [currentWeek, setCurrentWeek] = useState(thisWeek);
  const [stored, setStored] = useState<Versioned | null>(null);
  const [basketChanges, setBasketChanges] = useState(0);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState<FrigoloTab>(initialTab);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [auchanStatus, setAuchanStatus] = useState<keyof typeof auchanStatusLabels>("checking");
  const [menuFilters, setMenuFilters] = useState(emptyMenuFilters);
  const [draftFilters, setDraftFilters] = useState<MenuFilters | null>(null);
  const [search, setSearch] = useState("");
  const searchTerm = search.trim();
  const hasSearch = searchTerm.length >= 2;
  const [catalogue, setCatalogue] = useState<CatalogueResult | null>(null);
  const [cataloguePage, setCataloguePage] = useState(1);
  const [catalogueSort, setCatalogueSort] = useState<ProductSort>("relevance");
  const [catalogueBusy, setCatalogueBusy] = useState(false);
  const [catalogueError, setCatalogueError] = useState("");
  const [catalogueRetry, setCatalogueRetry] = useState(0);
  const [shopping, setShopping] = useState<ShoppingHistory | null>(null);
  const [shoppingError, setShoppingError] = useState("");
  const [shoppingBusy, setShoppingBusy] = useState(false);
  const [shoppingRetry, setShoppingRetry] = useState(0);
  const [weeklyMenus, setWeeklyMenus] = useState<{ week: string; recipes: Suggestion[]; customRecipes: Suggestion[]; enabled: boolean; readyImages: string[] } | null>(null);
  const [photoReload, setPhotoReload] = useState(0);
  const [weeklyError, setWeeklyError] = useState(false);
  const [menuInstructions, setMenuInstructions] = useState("");
  const [menuCount, setMenuCount] = useState("3");
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [generatingDialog, setGeneratingDialog] = useState(false);
  const [verification, setVerification] = useState<AuchanVerification | null>(null);
  const [showVerification, setShowVerification] = useState(false);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [verificationError, setVerificationError] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const lastOrder = useRef<OrderBasketSelection | null>(null);
  const [orderSelection, setOrderSelection] = useState<OrderBasketSelection | null | undefined>();
  const [basketTarget, setBasketTarget] = useState<string | null>(null);
  const [orderWeek, setOrderWeek] = useState<string | null>(null);
  const [recipeDetail, setRecipeDetail] = useState<RecipeDetail | null>(null);
  const [personalizing, setPersonalizing] = useState(false);
  const [mealEditor, setMealEditor] = useState<{ week: string; meal: Meal; editing: boolean } | null>(null);
  const [productEditor, setProductEditor] = useState<{ week: string; product: Product; units: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loginRequired, setLoginRequired] = useState(false);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const scrollArea = useRef<HTMLElement>(null);
  const lastWeek = shiftWeek(currentWeek, 4 * 7);
  const basket = stored?.basket ?? emptyBasket();
  const closure = basketClosure(week, currentWeek, basket.purchases.length > 0);
  const canSearchProducts = Boolean(stored && !closure);
  const changeWeek = useCallback((next: string) => {
    if (saving.current || next === week || next < currentWeek && next < week || next > lastWeek) return;
    setOrderWeek(next < currentWeek ? next : null); setStored(null); setWeek(next); setError(""); setNotice("");
  }, [week, currentWeek, lastWeek]);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(mealDraftKey);
      if (saved) {
        const draft = mealDraftSchema.safeParse(JSON.parse(saved));
        sessionStorage.removeItem(mealDraftKey);
        const current = mondayInParis();
        if (draft.success && (draft.data.editing || draft.data.week >= current) && draft.data.week <= shiftWeek(current, 28)) {
          if (draft.data.editing) setOrderWeek(draft.data.week);
          setWeek(draft.data.week);
          setMealEditor({ ...draft.data, editing: Boolean(draft.data.editing) });
        }
      }
    } catch {}
    if ("serviceWorker" in navigator && window.isSecureContext && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    const refreshCurrentWeek = () => setCurrentWeek(mondayInParis());
    window.addEventListener("focus", refreshCurrentWeek);
    const calendarTimer = window.setInterval(refreshCurrentWeek, 60000);
    return () => {
      window.removeEventListener("focus", refreshCurrentWeek);
      window.clearInterval(calendarTimer);
    };
  }, []);

  useEffect(() => {
    if (!pending && week < currentWeek && week !== orderWeek && page !== "À cuisiner" && page !== "Commande") changeWeek(currentWeek);
    if (!pending && week > lastWeek) changeWeek(lastWeek);
  }, [changeWeek, currentWeek, lastWeek, orderWeek, page, pending, week]);

  useEffect(() => {
    scrollArea.current?.scrollTo(0, 0);
  }, [page]);

  useEffect(() => {
    const lifetime = new AbortController();
    let checking = false;
    async function check() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const response = await fetch("/api/auchan/session", {
          cache: "no-store", signal: lifetime.signal, redirect: "manual",
        });
        const { status } = await response.json();
        if (!lifetime.signal.aborted) {
          setAuchanStatus(status === "connected" || status === "expired" || status === "unconfigured" ? status : "unavailable");
        }
      } catch {
        if (!lifetime.signal.aborted) setAuchanStatus("unavailable");
      } finally { checking = false; }
    }
    void check();
    const interval = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      lifetime.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", check);
    };
  }, [catalogueRetry]);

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
          setStored(previous => previous && previous.revision > value.revision ? previous : value);
          setLoginRequired(false);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setError("Impossible de charger le panier de cette semaine."); });
    return () => controller.abort();
  }, [week, retry]);

  useEffect(() => {
    if (page !== "Produits" || !canSearchProducts) return;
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
  }, [page, shoppingRetry, canSearchProducts]);

  useEffect(() => {
    if (page !== "Produits" || !hasSearch || !canSearchProducts) return;
    const controller = new AbortController();
    setCatalogueBusy(true); setCatalogueError("");
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: searchTerm, page: String(cataloguePage), sort: catalogueSort });
        const response = await fetch(`/api/catalogue?${params}`, {
          cache: "no-store", signal: controller.signal, redirect: "manual",
        });
        if (controller.signal.aborted) return;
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
          setCatalogue(result);
        }
      } catch {
        if (!controller.signal.aborted) setCatalogueError("Le catalogue est indisponible.");
      } finally {
        if (!controller.signal.aborted) setCatalogueBusy(false);
      }
    }, 350);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [page, hasSearch, searchTerm, cataloguePage, catalogueSort, catalogueRetry, canSearchProducts]);

  const preparingWeek = automaticMenuWeeks(currentWeek).includes(week);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    setWeeklyError(false);
    async function refresh() {
      try {
        const response = await fetch(`/api/suggestions?week=${encodeURIComponent(week)}`, { signal: controller.signal });
        if (!response.ok) throw Error();
        const { recipes, customRecipes, enabled, imagesEnabled, menusPending, readyImages, pendingImages } = z.object({
          recipes: z.array(suggestionSchema).max(weeklyMenuCount), customRecipes: z.array(suggestionSchema),
          enabled: z.boolean(), imagesEnabled: z.boolean(), menusPending: z.boolean(),
          readyImages: z.array(z.string()), pendingImages: z.boolean(),
        }).parse(await response.json());
        if (controller.signal.aborted) return;
        setWeeklyMenus({ week, recipes, customRecipes, enabled, readyImages });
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

  const addedRecipes = new Set(basket.meals.map(meal => recipeSelectionKey(meal.recipe)));
  const purchasedRecipes = new Map(basket.purchases.flatMap(purchase => purchase.meals).map(meal => [recipeSelectionKey(meal.recipe), meal]));
  const busy = pending || !stored;
  const count = basket.meals.length + basket.products.reduce((total, item) => total + item.units, 0);
  const sourceBasketLocked = Boolean(closure || basket.shoppingPlan || basket.auchanSentAt);
  const headerOrder = page === "Commande" ? orderSelection : null;
  const headerBasketLocked = headerOrder?.locked || ((!headerOrder || headerOrder.week === week) && sourceBasketLocked);
  const headerBasketCount = headerOrder?.count ?? count;
  const headerBasketLabel = headerBasketLocked
    ? `Panier verrouillé, ${headerBasketCount} éléments. ${headerOrder?.archive || closure ? "Ouvrir le détail" : "Ouvrir la liste de courses"}`
    : `Panier, ${headerBasketCount} éléments`;
  const weekly = weeklyMenus?.week === week ? weeklyMenus : null;
  const readyImages = new Set(weekly?.readyImages);
  const recipes = [...(weekly?.customRecipes ?? []), ...(weekly?.recipes ?? [])];
  const suggested = new Set(recipes.map(recipeSelectionKey));
  for (const [key, meal] of purchasedRecipes) {
    if (!suggested.has(key)) recipes.push(meal.recipe);
  }
  function matchingRecipes({ categories, cooking, calories, time, vegetarian }: MenuFilters) {
    return recipes.filter(recipe =>
      (!categories.length || categories.includes(recipeCategory(recipe))) &&
      (!cooking || cooking === recipeCooking(recipe)) &&
      (!calories || recipe.calories !== null && recipe.calories <= Number(calories)) &&
      (!time || recipe.minutes <= Number(time)) && (!vegetarian || recipe.vegetarian)
    );
  }
  const visibleRecipes = matchingRecipes(menuFilters);
  const draftCount = draftFilters ? matchingRecipes(draftFilters).length : 0;
  const activeFilters = Object.values(menuFilters).filter(value => Array.isArray(value) ? value.length > 0 : Boolean(value)).length;
  const query = productSearchText(searchTerm).split(/\s+/).filter(Boolean);
  const favoriteFor = (product: Product) => shopping?.favorites.find(item => sameProduct(item, product));
  const wasPurchased = (product: Product) => shopping?.purchased.some(item => sameProduct(item, product));
  const demo = catalogue?.source === "demo";
  const liveCatalogue = catalogue && catalogue.source !== "demo" ? catalogue : null;
  const nextCataloguePage = catalogue?.source === "auchan" ? catalogue.nextPage : null;
  const isPaginated = cataloguePage > 1 || nextCataloguePage !== null;
  const demoProducts = demo ? sampleProducts.filter(product => {
    const label = productSearchText(`${product.name} ${product.format}`);
    return query.every(word => label.includes(word));
  }).map(product => ({ ...product, units: 1 })) : [];
  const products: ProductListing[] = hasSearch ? [...(liveCatalogue?.products ?? demoProducts)] : [];
  products.sort((a, b) => catalogueSort === "relevance"
    ? Number(Boolean(favoriteFor(b))) - Number(Boolean(favoriteFor(a))) ||
      Number(Boolean(wasPurchased(b))) - Number(Boolean(wasPurchased(a)))
    : compareProducts(a, b, catalogueSort));

  function loadCataloguePage(number: number, searching = hasSearch) {
    setCatalogue(null);
    setCataloguePage(number);
    setCatalogueError("");
    setCatalogueBusy(searching);
    scrollArea.current?.scrollTo(0, 0);
  }

  function changeSearch(value: string) {
    setSearch(value);
    if (value.trim() !== searchTerm) loadCataloguePage(1, value.trim().length >= 2);
  }

  function cataloguePagination(label: string) {
    return <nav className="catalogue-pagination" aria-label={label}>
      <button type="button" className="icon-button" disabled={catalogueBusy || cataloguePage === 1}
        aria-label="Page précédente" onClick={() => loadCataloguePage(cataloguePage - 1)}><ChevronLeft size={18} /></button>
      <span className="muted small" aria-current="page">Page {cataloguePage}</span>
      <button type="button" className="icon-button" disabled={catalogueBusy || nextCataloguePage === null}
        aria-label="Page suivante" onClick={() => { if (nextCataloguePage !== null) loadCataloguePage(nextCataloguePage); }}><ChevronRight size={18} /></button>
    </nav>;
  }

  const navigate = useCallback((next: FrigoloTab) => {
    if (next === "Commande" && page !== next) setOrderSelection(undefined);
    if (next === "Produits" && page !== next) setCataloguePage(1);
    const url = new URL(window.location.href);
    if (next === "Menus") url.searchParams.delete("onglet");
    else url.searchParams.set("onglet", frigoloTabs[next]);
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
    setPage(next);
    setCartOpen(false);
  }, [page]);
  function reconnect() {
    if (mealEditor) {
      try { sessionStorage.setItem(mealDraftKey, JSON.stringify(mealEditor)); }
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
  async function save(change: Basket | ((source: Basket) => Basket), message = "", target = week) {
    if (saving.current || typeof change !== "function" && !stored) return false;
    saving.current = true;
    setPending(true); setError(""); setNotice(""); setLoginRequired(false);
    try {
      let source = target === week ? stored : null;
      if (!source) {
        const response = await fetch(`/api/semaines?week=${encodeURIComponent(target)}`, { cache: "no-store", redirect: "manual" });
        if (requiresLogin(response)) {
          setLoginRequired(true);
          throw Error("Ta session Frigolo a expiré. Reconnecte-toi pour accéder au panier.");
        }
        if (!response.ok) throw Error("Impossible de charger le panier de cette semaine.");
        source = await response.json() as Versioned;
      }
      const next = typeof change === "function" ? change(source.basket) : change;
      const response = await fetch("/api/semaines", { method: "PUT", redirect: "manual", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ week: target, revision: source.revision, basket: next }) });
      if (requiresLogin(response)) {
        setLoginRequired(true);
        setError("Ta session Frigolo a expiré. Reconnecte-toi pour enregistrer le panier.");
        return false;
      }
      if (response.status === 409) {
        const fresh = await response.json() as Versioned;
        if (target === week) setStored(fresh);
        setBasketChanges(value => value + 1);
        setError("Le panier a été modifié sur un autre appareil. Il a été actualisé. Tu peux refaire ta modification.");
        return false;
      }
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw Error(result?.error || "Impossible d’enregistrer le panier.");
      }
      const updated = await response.json() as Versioned;
      if (target === week) setStored(updated);
      setBasketChanges(value => value + 1);
      setNotice(message);
      return true;
    } catch (reason) {
      setError(reason instanceof TypeError ? "Impossible de joindre Frigolo. Vérifie ta connexion et réessaie."
        : reason instanceof Error ? reason.message : "Impossible d’enregistrer le panier.");
      return false;
    } finally { saving.current = false; setPending(false); }
  }
  function adjust(productId: string, delta: number, addition?: Product) {
    if (busy || sourceBasketLocked) return;
    const previous = basket.products.find(item => item.id === productId);
    let list = basket.products;
    if (previous) list = list.map(item => item.id === productId ? {
      ...(addition && /^(auchan|carrefour)-/.test(addition.id) ? addition : item), units: item.units + delta,
    } : item).filter(item => item.units > 0);
    else if (addition) list = [...list, addition];
    void save({ ...basket, products: list, validated: false }, delta > 0 ? "Produit ajouté au panier." : "");
  }
  function selectRecipe(recipe: Suggestion) {
    if (busy || sourceBasketLocked || addedRecipes.has(recipeSelectionKey(recipe))) return;
    setError("");
    setMealEditor({ week, editing: false, meal: { id: crypto.randomUUID(), recipe: recipeSchema.parse(recipe), moment: recipeMoment(recipe), portions: defaultPortions } });
  }
  function showPersonalizedRecipe(recipe: Suggestion) {
    if (!recipeDetail) return;
    const target = recipeDetail.week;
    setWeeklyMenus(previous => {
      if (previous?.week !== target || [...previous.recipes, ...previous.customRecipes].some(item => sameRecipe(item, recipe))) return previous;
      return { ...previous, customRecipes: [recipe, ...previous.customRecipes] };
    });
    setRecipeDetail({ ...recipeDetail, recipe, moment: recipeMoment(recipe) });
    setPersonalizing(false);
    setPhotoReload(value => value + 1);
    setNotice("Variante enregistrée dans les menus de la semaine.");
  }
  function editMeal(target: string, meal: Meal) {
    setError("");
    setMealEditor({ week: target, meal, editing: true });
  }
  function editProduct(target: string, product: Product) {
    setError("");
    setProductEditor({ week: target, product, units: String(product.units) });
  }
  function removeBasketItem(target: string, kind: "meals" | "products", id: string) {
    void save(source => kind === "meals"
      ? { ...source, meals: source.meals.filter(meal => meal.id !== id), validated: false }
      : { ...source, products: source.products.filter(product => product.id !== id), validated: false }, "", target);
  }
  async function saveMeal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mealEditor) return;
    const { meal, editing, week: target } = mealEditor;
    const saved = await save(source => {
      const exists = source.meals.some(item => item.id === meal.id);
      if (editing && !exists) throw Error("Ce repas a été retiré du panier.");
      if (!editing && !exists && source.meals.some(item => recipeSelectionKey(item.recipe) === recipeSelectionKey(meal.recipe))) {
        throw Error("Ce repas est déjà dans le panier de cette semaine.");
      }
      const meals = exists ? source.meals.map(item => item.id === meal.id ? { ...item, moment: meal.moment, portions: meal.portions } : item)
        : [...source.meals, meal];
      return { ...source, meals, validated: false };
    }, "Repas enregistré dans la semaine.", target);
    if (saved) setMealEditor(null);
  }
  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!productEditor) return;
    const { product, units, week: target } = productEditor;
    const amount = Number(units);
    if (!Number.isInteger(amount) || amount < 1 || amount > 99) return;
    const saved = await save(source => {
      if (!source.products.some(item => item.id === product.id)) throw Error("Ce produit a été retiré du panier.");
      return { ...source, products: source.products.map(item => item.id === product.id ? { ...item, units: amount } : item), validated: false };
    }, "Quantité enregistrée.", target);
    if (saved) setProductEditor(null);
  }
  async function generateMenus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requestedCount = Number(menuCount);
    if (generating || !Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > maxCustomMenusPerRequest) return;
    const { categories, cooking, calories, time, vegetarian } = menuFilters;
    setGenerating(true); setGenerationError(""); setNotice("");
    try {
      const result = await fetch("/api/suggestions", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ week, moment: null, categories, cooking: cooking || null,
          maxCalories: calories ? Number(calories) : null, maxMinutes: time ? Number(time) : null, vegetarian,
          count: requestedCount, instructions: menuInstructions }) });
      const value = await result.json();
      if (!result.ok) throw Error(value.error || "La génération a échoué.");
      const recipes = z.array(suggestionSchema).length(requestedCount).parse(value.recipes);
      setPhotoReload(value => value + 1);
      setGeneratingDialog(false);
      setNotice(recipes.length === 1 ? "Une suggestion ajoutée à cette semaine." : `${recipes.length} suggestions ajoutées à cette semaine.`);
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
  const selectOrderWeek = useCallback((target: string) => {
    if (saving.current) return;
    setOrderWeek(target);
    if (target === week) return;
    setStored(null); setWeek(target); setError(""); setNotice("");
  }, [week]);
  const handleOrderSelection = useCallback((selection: OrderBasketSelection | null) => {
    if (selection) lastOrder.current = selection;
    setOrderSelection(selection);
  }, []);
  const openCooking = useCallback((target: string) => {
    selectOrderWeek(target);
    setError(""); setNotice(""); navigate("À cuisiner");
  }, [navigate, selectOrderWeek]);
  const refreshBasketAfterCooking = useCallback(() => {
    setRetry(value => value + 1);
    setBasketChanges(value => value + 1);
  }, []);
  const clearBasketTarget = useCallback(() => setBasketTarget(null), []);
  function openBasket() {
    if (headerBasketLocked) {
      setBasketTarget(headerOrder?.id ?? basket.purchases.at(-1)?.id ?? "semaine-" + week);
      navigate("Commande");
      return;
    }
    if (headerOrder) selectOrderWeek(headerOrder.week);
    setError("");
    setRetry(value => value + 1);
    setCartOpen(true);
  }
  const handleOrderBasket = useCallback((target: string, value: Versioned) => {
    if (target === week) setStored(previous => ({ ...value, mealImages: previous?.mealImages }));
  }, [week]);
  const handleOrderLogin = useCallback(() => {
    setLoginRequired(true);
    setError("Ta session Frigolo a expiré. Reconnecte-toi pour accéder aux commandes.");
  }, []);
  const handleOrderVerification = useCallback((value: AuchanVerification) => {
    setVerification(value); setVerificationError(""); setShowVerification(true);
  }, []);

  const panel = <BasketPanel basket={basket} week={week} pending={busy} images={stored?.mealImages} error={mealEditor || productEditor ? "" : error}
    editMeal={meal => editMeal(week, meal)} editProduct={product => editProduct(week, product)} navigate={navigate}
    remove={(kind, id) => removeBasketItem(week, kind, id)} />;

  return <div className="app">
    <header className="top"><div className="top-inner">
      <button className="brand" onClick={() => navigate("Menus")}><Image src="/icon-192.png?v=2" width={39} height={39} alt="" unoptimized />Frigolo</button>
      <div className="header-controls">
        {page !== "Commande" && page !== "À cuisiner" && <div className="week-controls">
          <button className="icon-button" disabled={pending || week <= currentWeek} aria-label="Semaine précédente" onClick={() => changeWeek(shiftWeek(week, -7))}><ChevronLeft size={17} /></button>
          <button type="button" className="week-display" aria-label="Revenir à cette semaine" title="Revenir à cette semaine"
            disabled={pending || week === currentWeek} onClick={() => changeWeek(currentWeek)}>
            <CalendarDays size={16} />
            <span className="week-period" aria-live="polite">
              <strong>{relativeWeekLabel(week, currentWeek)}</strong>
              <span>{weekLabel(week)}</span>
            </span>
          </button>
          <button className="icon-button" disabled={pending || week >= lastWeek} aria-label="Semaine suivante" onClick={() => changeWeek(shiftWeek(week, 7))}><ChevronRight size={17} /></button>
        </div>}
        <button type="button" className="button header-basket" disabled={pending || page === "Commande" && orderSelection === undefined}
          data-locked={headerBasketLocked || undefined} aria-label={headerBasketLabel} title={headerBasketLabel}
          aria-haspopup={headerBasketLocked ? undefined : "dialog"} onClick={openBasket}>
          {headerBasketLocked ? <Lock size={18} aria-hidden="true" /> : <ShoppingBasket size={18} aria-hidden="true" />}
          <span className="basket-count" aria-hidden="true">{headerBasketCount}</span>
        </button>
        <button type="button" className="icon-button theme-toggle" onClick={toggleTheme}>
          <span className="theme-show-light"><Moon size={18} aria-hidden="true" /><span className="sr-only">Activer le mode sombre</span></span>
          <span className="theme-show-dark"><Sun size={18} aria-hidden="true" /><span className="sr-only">Activer le mode clair</span></span>
        </button>
      </div>
    </div></header>
    <nav className="nav" aria-label="Sections"><div className="nav-inner">
      {([["Menus", BookOpen], ["Produits", Search], ["Commande", ShoppingBag], ["À cuisiner", Utensils]] as const).map(([name, Icon]) =>
        <button key={name} aria-current={page === name ? "page" : undefined} onClick={() => navigate(name)}><Icon size={17} />{name}</button>)}
    </div></nav>

    <main className="app-content" ref={scrollArea} tabIndex={0} aria-label={page}>
      <div className={page === "Commande" ? "layout orders-page" : "layout"}>
      <section className="main-panel" aria-label={page}>
        {error && !mealEditor && !productEditor && <div className="feedback error" role="alert">{error}
          {loginRequired ? <button className="text-button" onClick={reconnect}>Se reconnecter</button>
            : !stored && <button className="text-button" onClick={() => { setError(""); setRetry(value => value + 1); }}>Réessayer</button>}
        </div>}
        {notice && <p className="feedback" role="status">{notice}</p>}
        {shoppingError && page === "Produits" && canSearchProducts && <div className="feedback error" role="alert">{shoppingError}
          <button className="text-button" onClick={() => setShoppingRetry(value => value + 1)}>Réessayer</button>
        </div>}
        {page === "Menus" && <>
          <div className="menu-actions">
            <button className="button primary" disabled={Boolean(closure) || week > lastWeek} onClick={() => { setGenerationError(""); setGeneratingDialog(true); }}><Sparkles size={17} /> Générer des menus</button>
            <button type="button" className="button" aria-haspopup="dialog" onClick={() => setDraftFilters(menuFilters)}>
              <ListFilter size={17} /> Filtrer{activeFilters > 0 && <span className="basket-count" aria-label={`${activeFilters} filtres actifs`}>{activeFilters}</span>}
            </button>
          </div>
          {closure && <p className="muted small" role="status">{closure}</p>}
          {weeklyError && <p className="error" role="status">Impossible de charger les suggestions. Nouvelle tentative dans quelques instants.</p>}
          {weekly?.enabled && preparingWeek && weekly.recipes.length < weeklyMenuCount && <p className="muted small" role="status">
            Préparation des suggestions de la semaine ({weekly.recipes.length}/{weeklyMenuCount}).
          </p>}
          <div className="cards">
            {visibleRecipes.map((recipe, i) => {
              const light = recipe.calories !== null && recipe.calories <= lowCalorieLimit;
              const key = recipeSelectionKey(recipe);
              const bought = purchasedRecipes.get(key);
              const added = addedRecipes.has(key);
              const status = bought ? "Acheté" : added ? "Déjà ajouté" : "Ajouter";
              const photo = (bought && stored?.mealImages?.[bought.id]) ?? (recipe.image && readyImages.has(recipe.image) ? recipe.image : undefined);
              const indicators = [
                recipe.vegetarian && { label: "Végétarien", icon: Leaf, style: "vegetarian" },
                light && { label: lowCalorieLabel, icon: Gauge, style: "light" },
              ].filter(item => item !== false);
              return <article className="surface card" key={recipe.title + i}>
              <button type="button" className="recipe-visual" aria-label={`Voir la recette de ${recipe.title}`}
                aria-describedby={indicators.length ? `recipe-indicators-${i}` : undefined}
                onClick={() => setRecipeDetail({ recipe, week, moment: recipeMoment(recipe), portions: defaultPortions })}>
                {photo ? <Image className="recipe-image" src={photo} width={600} height={400} alt="" unoptimized />
                  : <span className="recipe-fallback"><Utensils size={24} /> Voir la recette</span>}
                {recipeCooking(recipe) === "Bosch Cookit" && <span className="cookit-badge" title="Bosch Cookit"><span className="cookit-robot" aria-hidden="true" /><span className="cookit-label">Cookit</span></span>}
                {indicators.length > 0 && <span className="recipe-indicators" id={`recipe-indicators-${i}`}>
                  {indicators.map(({ label, icon: Icon, style }) => <span className={`recipe-indicator ${style}`} title={label} key={style}>
                    <Icon size={16} aria-hidden="true" /><span className="sr-only">{label}</span>
                  </span>)}
                </span>}
              </button>
              <div className="card-content"><div className="menu-tags"><span className="tag">{recipeCategory(recipe)}</span>
                {recipe.personalized && <span className="tag recipe-personalized-tag">Personnalisé</span>}</div><h2>{recipe.title}</h2>
                <p className="muted small">{recipe.calories === null ? "Calories non renseignées" : `${recipe.calories} kcal / portion`} · {recipe.minutes} min</p>
                <button type="button" className={`button soft full${bought || added ? " recipe-added" : ""}`}
                  disabled={Boolean(bought) || added || busy || sourceBasketLocked} onClick={() => selectRecipe(recipe)}
                  aria-label={bought || added ? `${status} · ${recipe.title}` : `Ajouter ${recipe.title}`}>
                  {bought || added ? <Check size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />} {status}
                </button>
              </div>
            </article>;
            })}
          </div>
          {!visibleRecipes.length && weekly && (!weekly.enabled || !preparingWeek || weekly.recipes.length > 0) &&
            <p className="empty">{activeFilters ? "Aucun menu ne correspond à ces filtres." : "Aucune suggestion pour cette semaine."}</p>}
        </>}

        {page === "Produits" && <>
          <div className="catalogue-toolbar">
            <label className="search"><Search size={20} /><span className="sr-only">Rechercher un produit</span><input type="search" disabled={!canSearchProducts} maxLength={100} value={canSearchProducts ? search : ""} onChange={event => changeSearch(event.target.value)} placeholder="Lait, pommes, lessive…" /></label>
            <select aria-label="Trier les produits" disabled={!canSearchProducts} value={catalogueSort} onChange={event => {
              setCatalogueSort(event.target.value as ProductSort);
              loadCataloguePage(1);
            }}>
              {Object.entries(productSorts).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>
          </div>
          {closure && <p className="empty" role="status">{closure} Sélectionne une semaine ouverte pour chercher des produits.</p>}
          {canSearchProducts && <>
          {hasSearch && verification && !showVerification && <button type="button" className="button" onClick={() => setShowVerification(true)}>Saisir le code Auchan</button>}
          {demo && <p className="muted small">Catalogue de démonstration</p>}
          {catalogueError && <p className="feedback error" role="alert">{catalogueError}
            <button type="button" className="text-button" onClick={() => setCatalogueRetry(value => value + 1)}>Réessayer</button>
          </p>}
          {hasSearch && <div className="catalogue-results">
            {!catalogueError && <p className="muted small results" aria-live="polite">{catalogueBusy ? "Recherche en cours…" : `${products.length} produit${products.length !== 1 ? "s" : ""}`}</p>}
            {isPaginated && cataloguePagination("Pages de résultats")}
          </div>}
          {!catalogueBusy && catalogue?.source === "auchan" && catalogue.sortScope === "page" &&
            <p className="muted small results">{catalogueSort === "delivery"
              ? "Tri sur cette page selon les délais indiqués par Auchan. Délais inconnus en dernier."
              : "Tri sur cette page."}</p>}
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
                <button className="button soft full" disabled={busy || sourceBasketLocked} aria-label={`Ajouter ${product.name}, ${product.format}`} onClick={() => {
                  const id = basket.products.find(item => sameProduct(item, product))?.id ?? product.id;
                  adjust(id, 1, { ...product, units: 1 });
                }}><Plus size={16} /> Ajouter</button>
              </div>
              </article>;
            })}
          </div>
          {hasSearch && isPaginated && products.length > 0 && !catalogueBusy && !catalogueError &&
            <div className="catalogue-bottom">{cataloguePagination("Pages en bas des résultats")}</div>}
          {!products.length && !catalogueBusy && !catalogueError && <p className="empty">
            {!hasSearch
              ? "Saisis au moins deux caractères pour chercher dans le catalogue."
              : catalogue?.source === "auchan" ? "Aucun produit livrable dans les résultats consultés."
              : "Aucun produit ne correspond à cette recherche."}
          </p>}
          </>}
        </>}

        {page === "Commande" && <Commandes week={week} currentWeek={currentWeek} sessionVersion={catalogueRetry} basketChanges={basketChanges}
          draftBusy={pending} onDraftMeal={editMeal} onDraftProduct={editProduct} onDraftRemove={removeBasketItem}
          initialOrderId={lastOrder.current?.week === week ? lastOrder.current.id : ""}
          onSelection={handleOrderSelection} onWeekSelect={selectOrderWeek} basketTarget={basketTarget} onBasketTargetHandled={clearBasketTarget}
          onBasket={handleOrderBasket} onCook={openCooking} onLogin={handleOrderLogin} onVerification={handleOrderVerification} />}
        {page === "À cuisiner" && <CookingPlanner onChange={refreshBasketAfterCooking} defaultPortions={defaultPortions} />}
      </section>
      </div>
    </main>
    <footer className="app-footer">
      <div className="footer-inner">
        <Link className="footer-admin" href={`/administration?retour=${frigoloTabs[page]}`} aria-label="Ouvrir l’administration" title="Administration"><Settings size={17} aria-hidden="true" /></Link>
        <button type="button" className="text-button app-version" aria-haspopup="dialog"
          onClick={() => setReleaseOpen(true)} title="Journal des mises à jour">Frigolo {release}</button>
        <span className="auchan-status" data-status={auchanStatus} role="status">
          <span aria-hidden="true" />{auchanStatusLabels[auchanStatus]}
        </span>
      </div>
    </footer>

    {draftFilters && <Modal title="Filtrer les menus" className="menu-filter-dialog" onClose={() => setDraftFilters(null)}>
      <form className="menu-filter-form" onSubmit={event => {
        event.preventDefault();
        setMenuFilters(draftFilters);
        setDraftFilters(null);
      }}>
        <fieldset>
          <legend>Types de repas</legend>
          <div className="menu-filter-grid">
            {mealCategories.map(name => <label className="menu-filter-choice" key={name}>
              <input type="checkbox" checked={draftFilters.categories.includes(name)} onChange={event => {
                const categories = event.target.checked ? [...draftFilters.categories, name] : draftFilters.categories.filter(value => value !== name);
                setDraftFilters({ ...draftFilters, categories });
              }} />{name}
            </label>)}
          </div>
        </fieldset>
        <div className="menu-filter-field">
          <label htmlFor="menu-filter-cooking">Type de cuisson</label>
          <select id="menu-filter-cooking" value={draftFilters.cooking}
            onChange={event => setDraftFilters({ ...draftFilters, cooking: event.target.value as MenuFilters["cooking"] })}>
            <option value="">Tous les modes</option>
            {cookingMethods.map(method => <option key={method}>{method}</option>)}
          </select>
        </div>
        <div className="menu-filter-grid">
          <div className="menu-filter-field">
            <label htmlFor="menu-filter-calories">Calories par portion</label>
            <select id="menu-filter-calories" value={draftFilters.calories} onChange={event => setDraftFilters({ ...draftFilters, calories: event.target.value })}>
              <option value="">Sans limite</option><option value={lowCalorieLimit}>≤ {lowCalorieLimit} kcal</option><option value="650">≤ 650 kcal</option>
            </select>
          </div>
          <div className="menu-filter-field">
            <label htmlFor="menu-filter-time">Durée totale</label>
            <select id="menu-filter-time" value={draftFilters.time} onChange={event => setDraftFilters({ ...draftFilters, time: event.target.value })}>
              <option value="">Sans limite</option><option value="25">≤ 25 min</option><option value="40">≤ 40 min</option>
            </select>
          </div>
        </div>
        <label className="menu-filter-choice">
          <input type="checkbox" checked={draftFilters.vegetarian} onChange={event => setDraftFilters({ ...draftFilters, vegetarian: event.target.checked })} />Végétarien
        </label>
        <div className="menu-filter-actions">
          <button type="button" className="text-button" onClick={() => setDraftFilters(emptyMenuFilters)}>Réinitialiser</button>
          <button type="submit" className="button primary" aria-live="polite">Afficher {draftCount} menu{draftCount !== 1 ? "s" : ""}</button>
        </div>
      </form>
    </Modal>}

    {releaseOpen && <Modal title="Journal des mises à jour" onClose={() => setReleaseOpen(false)}>
      <div className="release-notes">
        {releases.map(entry => <section key={entry.version}>
          <h3>Version {entry.version}</h3>
          {entry.date && <p className="muted small">{entry.date}</p>}
          <ul>{entry.changes.map(change => <li key={change}>{change}</li>)}</ul>
        </section>)}
      </div>
    </Modal>}

    {recipeDetail && <Modal title={recipeDetail.recipe.title} className="recipe-menu-dialog" onClose={() => setRecipeDetail(null)}>
      <div className="recipe-detail recipe-menu-scroll">
        {recipeDetail.recipe.personalized && recipeDetail.recipe.image && (
          recipeDetail.week === week && readyImages.has(recipeDetail.recipe.image)
            ? <Image className="recipe-menu-photo" src={recipeDetail.recipe.image} width={600} height={400} alt="" unoptimized />
            : <p className="muted small" role="status">Nouvelle photo en cours de génération.</p>)}
        <RecipeDetails meal={recipeDetail} />
      </div>
      <footer className="recipe-menu-actions">
        <button type="button" className="button primary" aria-haspopup="dialog" onClick={() => setPersonalizing(true)}>
          <Sparkles size={17} aria-hidden="true" /> Personnaliser
        </button>
      </footer>
    </Modal>}
    {recipeDetail && personalizing && <RecipePersonalization original={recipeDetail.recipe} portions={recipeDetail.portions}
      week={recipeDetail.week} closed={basketClosure(recipeDetail.week, currentWeek, recipeDetail.week === week && basket.purchases.length > 0)}
      onClose={() => setPersonalizing(false)} onSaved={showPersonalizedRecipe} />}
    {cartOpen && !sourceBasketLocked && <Modal title="Panier de la semaine" className="cart-dialog" onClose={() => setCartOpen(false)}>
      {stored ? panel : <p className="muted" role="status">{error || "Chargement du panier…"}</p>}
    </Modal>}
    {mealEditor && <Modal title={mealEditor.editing ? "Modifier le repas" : "Ajouter au panier"} onClose={() => { if (!pending) setMealEditor(null); }}>
      <form className="dialog-form" onSubmit={saveMeal}>
        <p>{mealEditor.meal.recipe.title}</p>
        <div className="form-row">
          <label>Moment du repas<select value={mealEditor.meal.moment} onChange={event => setMealEditor({ ...mealEditor, meal: { ...mealEditor.meal, moment: event.target.value as Moment } })}>
            {moments.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Portions<input type="number" autoFocus min="1" max="20" required value={mealEditor.meal.portions || ""} onChange={event => setMealEditor({ ...mealEditor, meal: { ...mealEditor.meal, portions: Number(event.target.value) } })} /></label>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        {loginRequired && <button type="button" className="button" onClick={reconnect}>Se reconnecter</button>}
        <button className="button primary full" disabled={pending || mealEditor.week === week && sourceBasketLocked}>Enregistrer dans la semaine</button>
      </form>
    </Modal>}
    {productEditor && <Modal title="Modifier la quantité" onClose={() => { if (!pending) setProductEditor(null); }}>
      <form className="dialog-form" onSubmit={saveProduct}>
        <p>{productEditor.product.name} <span className="muted small">· {productEditor.product.format}</span></p>
        <label>Quantité<input type="number" autoFocus min="1" max="99" required value={productEditor.units}
          onChange={event => setProductEditor({ ...productEditor, units: event.target.value })} /></label>
        {error && <p role="alert" className="error">{error}</p>}
        {loginRequired && <button type="button" className="button" onClick={reconnect}>Se reconnecter</button>}
        <button className="button primary full" disabled={pending || productEditor.week === week && sourceBasketLocked}>Enregistrer dans la semaine</button>
      </form>
    </Modal>}
    {generatingDialog && <Modal title="Générer des menus" onClose={() => { if (!generating) setGeneratingDialog(false); }}>
      <form className="dialog-form" onSubmit={generateMenus}>
        <p className="muted">Les suggestions s’ajouteront à la semaine du {weekLabel(week)}. Les filtres actifs s’appliquent aussi à la génération.</p>
        <label>Nombre de menus<input type="number" min="1" max={maxCustomMenusPerRequest} value={menuCount}
          onChange={event => setMenuCount(event.target.value)} required disabled={generating} /></label>
        <label>Consignes pour les recettes<textarea rows={4} value={menuInstructions} onChange={event => setMenuInstructions(event.target.value)}
          maxLength={maxMenuInstructionsLength} placeholder="Par exemple, une fondue au comté et au beaufort, sans ail."
          disabled={generating} /></label>
        <p className="muted small">En cas d’allergie, vérifie la recette et les étiquettes des produits avant de cuisiner.</p>
        {generationError && <p role="alert" className="error">{generationError}</p>}
        {generating && <p role="status">Codex prépare tes recettes…</p>}
        <button className="button primary full" disabled={generating}><Sparkles size={17} /> {generating ? "Génération en cours" : "Ajouter des suggestions"}</button>
      </form>
    </Modal>}
    {verification && showVerification && (page !== "Produits" || canSearchProducts) && <Modal title="Connexion Auchan" onClose={() => {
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
