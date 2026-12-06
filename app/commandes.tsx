"use client";

import { ArrowDownToLine, ArrowLeft, ArrowRight, Check, ListChecks, Send, ShoppingBag, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AuchanVerification, CatalogueResult, ProductListing } from "@/lib/catalogue";
import { euro, ingredientKey, ingredientsFor, quantity, weekLabel, type Order, type Product, type Versioned } from "@/lib/domain";

type Ingredient = ReturnType<typeof ingredientsFor>[number];
type Action = "purchase" | "validate" | "send" | "ingredient";
type Props = {
  week: string;
  sessionVersion: number;
  onBasket: (week: string, value: Versioned) => void;
  onCook: (week: string) => void;
  onVerification: (verification: AuchanVerification) => void;
  onLogin: () => void;
};
const checksKey = "frigolo:liste-de-courses:";
const purchaseDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Europe/Paris" });
const count = (amount: number, label: string, plural = label + "s") => amount + " " + (amount === 1 ? label : plural);
const matches = (response: Response) => response.type === "opaqueredirect" || response.status === 401 || response.status === 403;

function estimate(order: Order) {
  const products = [...order.products, ...order.ingredientProducts.map(item => item.product)];
  const known = products.filter(product => product.cents !== null);
  const knownTotal = known.reduce((sum, item) => sum + (item.cents ?? 0) * item.units, 0);
  const incomplete = known.length < products.length || ingredientsFor(order.meals).length !== order.ingredientProducts.length;
  if (typeof order.purchase?.totalCents === "number") return { amount: euro(order.purchase.totalCents), label: "Total payé" };
  if (!known.length) return { amount: "—", label: "Prix à renseigner" };
  return { amount: euro(knownTotal), label: incomplete ? "Sous-total connu" : "Estimation hors livraison" };
}

function OrderDialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} aria-label={title} onCancel={event => { event.preventDefault(); close(); }}>
    <div className="dialog-heading"><h2>{title}</h2><button className="icon-button" onClick={close} aria-label="Fermer"><X size={18} /></button></div>
    {children}
  </dialog>;
}

function IngredientPicker({ ingredient, assigned, sessionVersion, choose, onVerification, onLogin }: {
  ingredient: Ingredient; assigned?: Product; sessionVersion: number; choose: (product: Product | null) => void;
  onVerification: Props["onVerification"]; onLogin: Props["onLogin"];
}) {
  const [text, setText] = useState(ingredient.name);
  const [results, setResults] = useState<ProductListing[]>([]);
  const [page, setPage] = useState(1);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [units, setUnits] = useState(assigned?.units ?? 1);
  const [feedback, setFeedback] = useState("");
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
          setResults(previous => page === 1 ? result.products : [...new Map([...previous, ...result.products].map(item => [item.id, item])).values()]);
          setNextPage(result.source === "auchan" ? result.nextPage : null);
          setFeedback(result.products.length ? "" : "Aucun produit trouvé.");
        }
      } catch {
        if (!controller.signal.aborted) setFeedback("Le catalogue est indisponible.");
      }
    }, 350);
    return () => { controller.abort(); clearTimeout(id); };
  }, [text, page, sessionVersion, onVerification, onLogin]);

  return <div className="dialog-form">
    <p className="muted">Quantité de recette · {quantity(ingredient.quantity)} {ingredient.unit}</p>
    <div className="form-row">
      <label>Rechercher un produit<input type="search" value={text} onChange={event => {
        setText(event.target.value); setPage(1); setResults([]); setNextPage(null);
      }} maxLength={100} /></label>
      <label>Nombre de paquets<input type="number" min={1} max={99} value={units || ""}
        onChange={event => setUnits(Number(event.target.value))} /></label>
    </div>
    {feedback && <p role="status">{feedback}</p>}
    {results.filter(product => product.auchanOffer).map(product =>
      <button key={product.id} className="button order-product-choice" disabled={!Number.isInteger(units) || units < 1 || units > 99}
        onClick={() => choose({ ...product, units })}>
        <span>{product.name} · {product.format}{product.auchanShipping ? " · Expédition séparée" : ""}</span>
        <strong>{product.cents === null ? "Prix non renseigné" : euro(product.cents)}</strong>
      </button>)}
    {nextPage && <button className="button" onClick={() => setPage(nextPage)}>Charger plus de produits</button>}
    {assigned && <button className="text-button" onClick={() => choose(null)}>Retirer l’association</button>}
  </div>;
}

export function Commandes({ week, sessionVersion, onBasket, onCook, onVerification, onLogin }: Props) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [detail, setDetail] = useState(false);
  const [shopping, setShopping] = useState(false);
  const [checks, setChecks] = useState<string[]>([]);
  const [feedback, setFeedback] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [dialog, setDialog] = useState<"send" | "purchase" | null>(null);
  const [picker, setPicker] = useState<Ingredient | null>(null);
  const selected = orders.find(item => item.id === selectedId);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/commandes", { cache: "no-store", signal: controller.signal, redirect: "manual" })
      .then(async response => {
        if (controller.signal.aborted) return;
        if (matches(response)) { onLogin(); return; }
        if (!response.ok) throw Error();
        const { orders: list } = await response.json() as { orders: Order[] };
        setOrders(list);
        setSelectedId(previous => list.some(item => item.id === previous) ? previous :
          list.find(item => item.week === week && !item.purchase)?.id ?? list[0]?.id ?? "");
      })
      .catch(() => { if (!controller.signal.aborted) setFeedback("Impossible de charger les commandes."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [onLogin, reload, week]);

  useEffect(() => {
    try {
      const restored = JSON.parse(localStorage.getItem(checksKey + selectedId) ?? "[]");
      setChecks(Array.isArray(restored) ? restored.filter(item => typeof item === "string") : []);
    } catch { setChecks([]); }
  }, [selectedId]);

  function select(id: string) {
    setSelectedId(id); setDetail(true); setShopping(false); setFeedback(""); setNotice("");
  }

  async function apply(action: Action, fields: Record<string, unknown> = {}) {
    if (!selected?.revision || pending) return false;
    setPending(true); setFeedback(""); setNotice("");
    try {
      const response = await fetch("/api/commandes", { method: "POST", redirect: "manual",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ week: selected.week, revision: selected.revision, action, ...fields }) });
      if (matches(response)) { onLogin(); return false; }
      const result = await response.json();
      if (result.status === "auchan_code_required") {
        onVerification(result);
        setFeedback("Termine la connexion Auchan, puis relance l’envoi de la commande.");
        return false;
      }
      if (!response.ok) {
        if (response.status === 409) setReload(value => value + 1);
        throw Error(result.error ?? "Impossible d’enregistrer la commande.");
      }
      onBasket(selected.week, result as Versioned);
      if (action === "purchase") {
        const purchase = result.basket.purchases.at(-1);
        setSelectedId(purchase.id);
        setNotice("Achat confirmé. Les recettes ont été ajoutées dans À cuisiner.");
        try { localStorage.setItem(checksKey + purchase.id, JSON.stringify(checks)); } catch {}
      } else if (action === "send") {
        setNotice("Articles ajoutés au panier Auchan. Choisis ensuite le créneau et paie sur Auchan.");
      }
      setReload(value => value + 1);
      return true;
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : "Impossible d’enregistrer la commande.");
      return false;
    } finally { setPending(false); }
  }

  function toggle(key: string) {
    const next = checks.includes(key) ? checks.filter(item => item !== key) : [...checks, key];
    setChecks(next);
    try { localStorage.setItem(checksKey + selectedId, JSON.stringify(next)); } catch {}
  }

  async function confirmPurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = String(data.get("total") ?? "").trim().replace(",", ".");
    if (value && !/^\d{1,5}(\.\d{1,2})?$/.test(value)) {
      setFeedback("Indique un total valide en euros ou laisse le champ vide."); return;
    }
    setDialog(null);
    await apply("purchase", { channel: data.get("channel"), totalCents: value ? Math.round(Number(value) * 100) : null });
  }

  if (loading) return <p className="empty" role="status">Chargement des commandes…</p>;
  if (!selected) return <div className="surface order-box">{feedback ? <><p role="alert">{feedback}</p>
    <button className="button" onClick={() => {setLoading(true); setFeedback(""); setReload(value => value + 1);}}>Réessayer</button></>
    : <p>Aucune commande. Ajoute des menus ou des produits pour préparer tes courses.</p>}</div>;

  const ingredients = ingredientsFor(selected.meals);
  const assignments = new Map(selected.ingredientProducts.map(item => [item.key, item.product]));
  const unassigned = ingredients.filter(item => !assignments.has(ingredientKey(item))).length;
  const price = estimate(selected);
  const groceries: Array<{ key: string; label: string; amount: string; group: string; ingredient?: Ingredient; product?: Product }> = [
    ...ingredients.map(item => ({ key: "ingredient:" + ingredientKey(item), label: item.name, amount: `${quantity(item.quantity)} ${item.unit}`,
      group: "ingredients", ingredient: item, product: assignments.get(ingredientKey(item)) })),
    ...selected.products.map(item => ({ key: "produit:" + item.id, label: item.name, amount: `× ${item.units} · ${item.format}`,
      group: "products", product: item })),
  ];
  const checked = groceries.filter(item => checks.includes(item.key)).length;
  const canSend = selected.products.some(product => product.id.startsWith("auchan-")) || selected.ingredientProducts.length > 0;
  const invalidExtras = selected.products.some(product => !product.id.startsWith("auchan-"));

  function downloadList() {
    if (!selected) return;
    const text = ["Frigolo · " + weekLabel(selected.week), ...groceries.map(item =>
      `${checks.includes(item.key) ? "[x]" : "[ ]"} ${item.label} · ${item.amount}`)].join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = `frigolo-${selected.week}.txt`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <>
    <div className="orders-layout" data-detail={detail ? "true" : "false"}>
      <section className="surface orders-list" aria-label="Commandes de la plus récente à la plus ancienne">
        <ol>{orders.map(order => {
          const value = estimate(order);
          return <li key={order.id}><button className="order-list-button" type="button" onClick={() => select(order.id)}
            aria-current={order.id === selectedId ? "true" : undefined} disabled={pending}>
            <strong>{weekLabel(order.week)}</strong><strong title={value.label}>{value.amount}</strong>
            <span className="muted small">{count(order.meals.length, "menu")} · {count(order.products.length, "produit en plus", "produits en plus")}</span>
            <span className={order.purchase ? "order-state purchased" : "order-state"}>{order.purchase ? "Achetée" : "Non achetée"}</span>
          </button></li>;
        })}</ol>
      </section>
      <section className="surface order-box order-detail" aria-label="Détail de la commande">
        <button type="button" className="text-button orders-back" onClick={() => setDetail(false)} disabled={pending}><ArrowLeft size={16} /> Commandes</button>
        <div className="order-detail-heading">
          <div><h2>{weekLabel(selected.week)}</h2><p className="muted small">{selected.purchase
            ? `Achetée le ${purchaseDate.format(new Date(selected.purchase.date))}${selected.purchase.channel === "store" ? " · En magasin" : selected.purchase.channel === "auchan" ? " · Auchan" : ""}`
            : selected.auchanSentAt ? "Panier transmis à Auchan · achat à confirmer" : "Non achetée"}</p></div>
          <div className="order-total"><strong>{price.amount}</strong><span className="muted small">{price.label}</span></div>
        </div>
        <div className="order-actions">
          <button type="button" className="button" onClick={() => setShopping(!shopping)}
            aria-pressed={shopping}><ListChecks size={17} />{shopping ? "Détail de la commande" : "Liste de courses"}</button>
          {selected.purchase ? selected.meals.length > 0 && <button className="button primary" onClick={() => onCook(selected.week)}>Voir dans À cuisiner <ArrowRight size={16} /></button> : <>
            {!selected.validated && <button className="button primary" disabled={pending} onClick={() => void apply("validate")}><Check size={17} /> Valider le panier</button>}
            {selected.validated && canSend && !invalidExtras && <button className="button primary" disabled={pending} onClick={() => setDialog("send")}><Send size={16} />{selected.auchanSentAt ? "Vérifier le panier Auchan" : "Transmettre à Auchan"}</button>}
            {selected.validated && selected.auchanSentAt && <a className="button" href="https://www.auchan.fr/checkout/cart/" target="_blank" rel="noopener noreferrer">Ouvrir Auchan</a>}
            <button type="button" className="button" disabled={pending} onClick={() => {setFeedback(""); setDialog("purchase");}}><ShoppingBag size={16} /> Confirmer l’achat</button>
          </>}
        </div>
        {selected.validated && !selected.purchase && (invalidExtras || !canSend || unassigned > 0) && <p className="muted small">
          {invalidExtras ? "Remplace les produits hors catalogue Auchan pour transmettre le panier."
            : unassigned ? `${count(unassigned, "ingrédient sans article Auchan", "ingrédients sans article Auchan")}. Sélectionne les conditionnements à transmettre.`
            : "Ajoute un article du catalogue Auchan pour transmettre le panier."}
        </p>}
        {feedback && <p role="alert" className="feedback error">{feedback}</p>}
        {notice && <p role="status" className="feedback">{notice}</p>}
        {shopping && <div className="order-progress"><div className="order-progress-heading"><span className="muted small" role="status">{checked}/{groceries.length} articles cochés</span>
          <button type="button" className="text-button small" onClick={downloadList}><ArrowDownToLine size={15} /> Télécharger</button></div>
          <progress aria-label="Articles cochés" max={groceries.length || 1} value={checked} /></div>}
        {!shopping && selected.meals.length > 0 && <section className="order-section"><h3>Menus</h3><ul>{selected.meals.map(meal =>
          <li key={meal.id}><span>{meal.recipe.title}</span><strong>{count(meal.portions, "portion")}</strong></li>)}</ul></section>}
        {(["ingredients", "products"] as const).map(group => {
          const items = groceries.filter(item => item.group === group);
          if (!items.length) return null;
          return <section className="order-section" key={group}><h3>{group === "ingredients" ? "Ingrédients des menus" : "Produits supplémentaires"}</h3>
            <ul>{items.map(item => <li key={item.key}>
              {shopping ? <label className="order-check"><input type="checkbox" checked={checks.includes(item.key)} onChange={() => toggle(item.key)} />
                <span>{item.label}</span><strong>{item.amount}</strong></label>
                : <><div><span>{item.label}</span> <small className="muted">· {item.amount}</small>
                  {item.ingredient && item.product && <div className="muted small">{item.product.units} × {item.product.name} · {item.product.format}</div>}
                  {!item.ingredient && item.product?.auchanShipping && <div className="muted small">Expédition séparée</div>}</div>
                  {item.ingredient && !selected.purchase ? <button className="text-button small" disabled={pending} onClick={() => setPicker(item.ingredient ?? null)}>
                    {item.product ? "Modifier" : "Choisir un produit"}</button>
                    : item.product?.cents != null && <strong>{euro(item.product.cents * item.product.units)}</strong>}</>}
            </li>)}</ul>
          </section>;
        })}
      </section>
    </div>
    {picker && <OrderDialog title={picker.name} close={() => {if (!pending) setPicker(null);}}>
      <IngredientPicker ingredient={picker} assigned={assignments.get(ingredientKey(picker))} sessionVersion={sessionVersion}
        onVerification={verification => {setPicker(null); onVerification(verification);}} onLogin={onLogin}
        choose={product => {setPicker(null); void apply("ingredient", { selection: { key: ingredientKey(picker), product } });}} />
    </OrderDialog>}
    {dialog === "send" && <OrderDialog title="Transmettre à Auchan" close={() => setDialog(null)}>
      <div className="dialog-form">
        <p>Les articles choisis seront ajoutés à ton panier Auchan. Les quantités déjà présentes comptent pour cette commande.</p>
        {unassigned > 0 && <p>{count(unassigned, "ingrédient", "ingrédients")} à compléter dans le panier Auchan.</p>}
        <p className="muted small">Tu choisiras le créneau et tu paieras sur Auchan.</p>
        <button className="button primary" onClick={() => {setDialog(null); void apply("send");}}>Envoyer au panier Auchan</button>
      </div>
    </OrderDialog>}
    {dialog === "purchase" && <OrderDialog title="Confirmer l’achat" close={() => setDialog(null)}>
      <form className="dialog-form" onSubmit={confirmPurchase}>
        <p>Une fois l’achat confirmé, les recettes seront disponibles dans À cuisiner.</p>
        <label>Où as-tu payé ?<select name="channel" defaultValue={shopping && !selected.auchanSentAt ? "store" : "auchan"}>
          <option value="auchan">Sur Auchan</option><option value="store">En magasin</option></select></label>
        <label>Total payé en euros (facultatif)<input name="total" inputMode="decimal" maxLength={8} placeholder="Ex. 59,40" /></label>
        {feedback && <p role="alert" className="error">{feedback}</p>}
        <button className="button primary" disabled={pending}>Oui, achat effectué</button>
      </form>
    </OrderDialog>}
  </>;
}
