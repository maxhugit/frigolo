"use client";

import { ArrowDownToLine, ArrowLeft, ArrowRight, Check, ListChecks, Minus, Plus, Send, ShoppingBag, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AuchanVerification, CatalogueResult, ProductListing } from "@/lib/catalogue";
import { euro, quantity, weekLabel, type Order, type Product, type ShoppingLine, type Versioned } from "@/lib/domain";

import { makeShoppingPlan, packageCount, packageSize, remaining } from "@/lib/shopping-plan";

type Action = "purchase" | "prepare" | "suggest" | "send" | "edit";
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
  const list = order.shoppingPlan?.filter(line => !line.skipped);
  const products = list ? list.flatMap(line => line.product ? [line.product] : []) : [...order.products, ...order.ingredientProducts.map(item => item.product)];
  const known = products.filter(product => product.cents !== null);
  const knownTotal = known.reduce((sum, item) => sum + (item.cents ?? 0) * item.units, 0);
  const incomplete = known.length < products.length || (list ? list.length !== products.length : order.meals.length > 0);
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

function LinePicker({ line, sessionVersion, choose, onVerification, onLogin }: {
  line: ShoppingLine; sessionVersion: number; choose: (changes: Pick<ShoppingLine, "product" | "stock" | "skipped">) => void;
  onVerification: Props["onVerification"]; onLogin: Props["onLogin"];
}) {
  const [text, setText] = useState(line.product?.name ?? line.label);
  const [results, setResults] = useState<ProductListing[]>([]);
  const [page, setPage] = useState(1);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [units, setUnits] = useState("");
  const [stock, setStock] = useState(String(line.stock ?? 0));
  const stockAmount = Number(stock);
  const validStock = Number.isFinite(stockAmount) && stockAmount >= 0 && stockAmount <= (line.need?.quantity ?? 0);
  function pick(product: Product | null) {
    const needed = line.need ? Math.max(0, line.need.quantity - stockAmount) : null;
    const size = line.need && product ? packageSize(product.format, line.need.unit) : null;
    const packs = units ? Number(units) : size && needed && stockAmount !== (line.stock ?? 0) ? packageCount(needed, size) : product?.units ?? 1;
    choose({ product: product && packs >= 1 && packs <= 99 ? { ...product, units: packs } : null, stock: line.need ? stockAmount : undefined, skipped: needed === 0 });
  }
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
    {line.need && <label>Déjà en stock ({line.need.unit})<input type="number" min={0} max={line.need.quantity}
      step="any" value={stock} onChange={event => setStock(event.target.value)} /></label>}
    <div className="form-row">
      <label>Rechercher un produit<input type="search" value={text} onChange={event => {
        setText(event.target.value); setPage(1); setResults([]); setNextPage(null);
      }} maxLength={100} /></label>
      <label>Nombre de paquets<input type="number" min={1} max={99} value={units} placeholder="Auto"
        onChange={event => setUnits(event.target.value)} /></label>
    </div>
    {line.need && <button className="button" disabled={!validStock} onClick={() => pick(line.product)}>Enregistrer le stock</button>}
    {feedback && <p role="status">{feedback}</p>}
    {results.filter(product => product.auchanOffer).map(product => {
      const size = line.need ? packageSize(product.format, line.need.unit) : null;
      const packs = units ? Number(units) : size ? packageCount(remaining({ ...line, stock: stockAmount }), size) : 1;
      return <button key={product.id} className="button order-product-choice" disabled={!validStock || !Number.isInteger(packs) || packs < 1 || packs > 99}
        onClick={() => choose({ product: { ...product, units: packs }, stock: line.need ? stockAmount : undefined, skipped: false })}>
        <span>{packs} × {product.name} · {product.format}{product.auchanShipping ? " · Expédition séparée" : ""}</span>
        <strong>{product.cents === null ? "Prix non renseigné" : euro(product.cents)}</strong>
      </button>;
    })}
    {nextPage && <button className="button" onClick={() => setPage(nextPage)}>Charger plus de produits</button>}

  </div>;
}

type CartGuard = { count: number; fingerprint: string };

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
  const [progress, setProgress] = useState("");
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [guard, setGuard] = useState<CartGuard | null>(null);
  const [picker, setPicker] = useState<ShoppingLine | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const selected = orders.find(item => item.id === selectedId);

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
  useEffect(() => { scroll.current?.scrollTo(0, 0); }, [selectedId, shopping, selected?.auchanSentAt, Boolean(selected?.shoppingPlan)]);

  function select(id: string) {
    setSelectedId(id); setDetail(true); setShopping(false); setFeedback(""); setNotice("");
  }

  async function request(order: Order, action: Action, fields: Record<string, unknown> = {}) {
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
      setGuard({ count: result.count, fingerprint: result.fingerprint });
      return null;
    }
    if (!response.ok) {
      if (response.status === 409 || action === "send") setReload(value => value + 1);
      throw Error(result.error ?? "Impossible d’enregistrer la commande.");
    }
    const value = result as Versioned;
    onBasket(order.week, value);
    return value;
  }

  function update(order: Order, value: Versioned): Order {
    const next = { ...order, revision: value.revision, shoppingPlan: value.basket.shoppingPlan,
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

  function prepare() {
    void run(async initial => {
      let order = initial;
      if (!order.shoppingPlan) {
        const created = await request(order, "prepare");
        if (!created) return;
        order = update(order, created);
      }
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

  function send(confirmation?: string) {
    setGuard(null);
    void run(async order => {
      try {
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
  if (!selected) return <div className="surface order-box">{feedback ? <><p role="alert">{feedback}</p>
    <button className="button" onClick={() => {setLoading(true); setFeedback(""); setReload(value => value + 1);}}>Réessayer</button></>
    : <p>Aucune commande. Ajoute des menus ou des produits pour préparer tes courses.</p>}</div>;

  const plan = selected.shoppingPlan ?? (selected.purchase || selected.auchanSentAt ? makeShoppingPlan(selected) : undefined);
  const groceries = plan?.filter(line => !line.skipped) ?? [];
  const checked = groceries.filter(line => checks.includes(line.key)).length;
  const missing = groceries.filter(line => !line.product || !line.product.id.startsWith("auchan-")).length;
  const stage = selected.purchase ? 3 : selected.auchanSentAt || selected.transferPending ? 2 : plan ? 1 : 0;
  const price = estimate(selected);
  const stateLabel = (order: Order) => order.purchase ? "Achat confirmé" : order.auchanSentAt ? "Transmise" :
    order.transferPending ? "À vérifier" : order.shoppingPlan ? "Liste prête" : "Brouillon";
  const cartUrl = "https://www.auchan.fr/checkout/cart/";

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
      <section className="surface orders-list" tabIndex={0} aria-label="Commandes de la plus récente à la plus ancienne">
        <ol>{orders.map(order => {
          const value = estimate(order);
          return <li key={order.id}><button className="order-list-button" type="button" onClick={() => select(order.id)}
            aria-current={order.id === selectedId ? "true" : undefined} disabled={pending}>
            <strong>{weekLabel(order.week)}</strong><strong title={value.label}>{value.amount}</strong>
            <span className="muted small">{count(order.meals.length, "menu")} · {count(order.products.length, "produit en plus", "produits en plus")}</span>
            <span className={order.purchase ? "order-state purchased" : "order-state"}>{stateLabel(order)}</span>
          </button></li>;
        })}</ol>
      </section>
      <section className="surface order-detail" aria-label="Détail de la commande">
        <header className="order-detail-top">
          <button type="button" className="text-button orders-back" onClick={() => setDetail(false)} disabled={pending}><ArrowLeft size={16} /> Commandes</button>
          <div className="order-detail-heading">
            <div><h2>{weekLabel(selected.week)}</h2><p className="muted small">
              {selected.purchase ? `Achetée le ${purchaseDate.format(new Date(selected.purchase.date))}` :
                `${count(selected.meals.length, "menu")} · ${count(selected.products.length, "produit supplémentaire")}`}
            </p></div><span className={selected.purchase ? "order-state purchased" : "order-state"}>{stateLabel(selected)}</span>
          </div>
          <ol className="order-steps" aria-label="Étapes de la commande">
            {["Commande", "Liste de courses", shopping || selected.purchase?.channel === "store" ? "En magasin" : "Transfert", "Achat"].map((label, index) => {
              const finished = index < stage || stage === 3;
              return <li key={index} data-finished={finished || undefined} aria-current={index === stage && !finished ? "step" : undefined}>
                <span className="order-step-dot" aria-hidden="true">{finished ? <Check size={14} /> : index + 1}</span><span>{label}</span>
              </li>;
            })}
          </ol>
        </header>
        <div className="order-detail-scroll" ref={scroll} tabIndex={0} aria-label="Contenu de la commande">
          {(stage === 0 || stage === 3 && !shopping) && <div className="order-sources">
            {selected.meals.length > 0 && <section className="order-source"><h3>Menus</h3><ul>{selected.meals.map(meal =>
              <li key={meal.id}><span>{meal.recipe.title}</span><small className="muted">{count(meal.portions, "portion")}</small></li>)}</ul></section>}
            {selected.products.length > 0 && <section className="order-source"><h3>Produits supplémentaires</h3><ul>{selected.products.map(product =>
              <li key={product.id}><span>{product.name}</span><small className="muted">{lineAmount({ product })}</small></li>)}</ul></section>}
          </div>}
          {stage === 1 && !shopping && <>
            <h3>Liste de courses proposée</h3>
            {missing > 0 && <p className="muted small">{count(missing, "ligne à associer à un produit Auchan", "lignes à associer à un produit Auchan")}.</p>}
            <ul className="order-edit-list">
              {plan?.map(line => <li key={line.key} data-skipped={line.skipped || undefined}>
                <div className="order-line-heading"><div><strong>{line.product?.name ?? line.label}</strong>
                  {line.product && <p className="muted small">{line.product.format}{line.product.cents !== null ? ` · ${euro(line.product.cents)} l’unité` : ""}</p>}
                  {line.need ? <p className="muted small">{line.label} · {ingredientAmount(line.need.quantity, line.need.unit)}{line.stock ? ` · ${ingredientAmount(line.stock, line.need.unit)} en stock` : ""}</p> :
                    <p className="muted small">Produit supplémentaire</p>}</div>
                  {line.product?.cents != null && !line.skipped && <strong>{euro(line.product.cents * line.product.units)}</strong>}
                </div>
                {line.saving && !line.skipped && <p className="muted small">
                  Ce format économise {euro(line.saving)} par rapport au format suivant trouvé pour ce besoin.
                </p>}
                <div className="order-line-actions">
                  {line.product && !line.skipped && <>
                    <button className="icon-button" disabled={pending || line.product.units <= 1} aria-label={`Réduire ${line.label}`}
                      onClick={() => void edit(line, { product: { ...line.product!, units: line.product!.units - 1 } })}><Minus size={16} /></button>
                    <span>{line.product.units}</span>
                    <button className="icon-button" disabled={pending || line.product.units >= 99} aria-label={`Augmenter ${line.label}`}
                      onClick={() => void edit(line, { product: { ...line.product!, units: line.product!.units + 1 } })}><Plus size={16} /></button>
                  </>}
                  {!line.skipped && <button className="text-button" disabled={pending} onClick={() => setPicker(line)}>
                    {line.need ? "Stock / format" : "Changer de format"}
                  </button>}
                  <button className="text-button" disabled={pending} onClick={() => void edit(line, { skipped: !line.skipped, ...(line.skipped && line.need && remaining(line) === 0 ? { stock: 0 } : {}) })}>
                    {line.skipped ? "Rétablir" : "Retirer"}
                  </button>
                </div>
              </li>)}
            </ul>
          </>}
          {stage === 2 && !shopping && <div className="feedback">
            <h3>{selected.auchanSentAt ? "Panier préparé chez Auchan" : "Transfert à vérifier"}</h3>
            <p>{selected.auchanSentAt ? "Choisis ton créneau et paie sur Auchan Épagny, puis confirme l’achat ici." :
              "Vérifie les quantités chez Auchan avant de confirmer l’achat."}</p>
          </div>}
          {shopping && <><h3>Mode courses</h3><ul className="order-edit-list">{groceries.map(line => <li key={line.key}>
            <label className="order-check"><input type="checkbox" checked={checks.includes(line.key)} onChange={() => toggle(line.key)} />
              <span>{line.product?.name ?? line.label}</span><strong>{lineAmount(line)}</strong></label>
          </li>)}</ul></>}
        </div>
        <div className="order-detail-bottom">
          {feedback && <p role="alert" className="error small">{feedback}</p>}
          {(notice || progress) && <p role="status" className="small">{progress || notice}</p>}
          <div className="order-actions">
            {stage === 0 && <button className="button primary" disabled={pending} onClick={prepare}><Sparkles size={16} /> Préparer la liste de courses</button>}
            {stage === 1 && !shopping && <>
              <div className="order-total"><small className="muted">{price.label}</small><strong>{price.amount}</strong></div>
              {groceries.some(line => line.need && !line.product) && <button className="text-button" disabled={pending} onClick={prepare}>Chercher les formats manquants</button>}
              <button className="button" disabled={pending || !groceries.length} onClick={() => setShopping(true)}><ListChecks size={16} /> Mode courses</button>
              <button className="button primary" disabled={pending || !groceries.length || missing > 0} onClick={() => send()}><Send size={16} /> Transférer à Auchan</button>
            </>}
            {shopping && <>
              <span className="muted small order-total" role="status">{checked}/{groceries.length} lignes dans le chariot</span>
              <button className="button" onClick={downloadList} aria-label="Télécharger la liste"><ArrowDownToLine size={16} /></button>
              <button className="button" onClick={() => setShopping(false)}>{stage === 1 ? "Modifier la liste" : "Détail"}</button>
              {stage === 1 && <button className="button primary" disabled={pending || checked !== groceries.length}
                onClick={() => { setFeedback(""); setPurchaseOpen(true); }}>Confirmer mes achats</button>}
            </>}
            {stage === 2 && !shopping && <>
              <a className="button" href={cartUrl} target="_blank" rel="noopener noreferrer">Ouvrir Auchan</a>
              {selected.transferPending && <button className="button" disabled={pending} onClick={() => send()}>Vérifier le transfert</button>}
              <button className="button primary" disabled={pending} onClick={() => { setFeedback(""); setPurchaseOpen(true); }}>Confirmer l’achat</button>
            </>}
            {stage === 3 && !shopping && <>
              {groceries.length > 0 && <button className="button" onClick={() => setShopping(true)}>Liste de courses</button>}
              {selected.meals.length > 0 && <button className="button primary" onClick={() => onCook(selected.week)}>Voir dans À cuisiner <ArrowRight size={16} /></button>}
            </>}
          </div>
        </div>
      </section>
    </div>
    {picker && <OrderDialog title={picker.label} close={() => setPicker(null)}>
      <LinePicker line={picker} sessionVersion={sessionVersion} onLogin={onLogin}
        onVerification={verification => { setPicker(null); onVerification(verification); }}
        choose={change => { setPicker(null); void edit(picker, change); }} />
    </OrderDialog>}
    {guard && <OrderDialog title="Le panier Auchan n’est pas vide" close={() => setGuard(null)}>
      <div className="dialog-form">
        <p>Ton panier contient déjà {count(guard.count, "ligne")}. Les produits de cette liste s’ajouteront aux articles et aux quantités déjà présents.</p>
        <div className="order-actions"><button className="button" onClick={() => setGuard(null)}>Annuler</button>
          <button className="button primary" onClick={() => send(guard.fingerprint)}>Je transfère quand même</button></div>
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

function lineAmount(line: Pick<ShoppingLine, "need" | "product" | "stock">) {
  if (line.product) return `× ${line.product.units} · ${line.product.format}`;
  if (line.need) return ingredientAmount(Math.max(0, line.need.quantity - (line.stock ?? 0)), line.need.unit);
  return "";
}

function ingredientAmount(value: number, unit: NonNullable<ShoppingLine["need"]>["unit"]) {
  if (value >= 1000 && unit !== "pièce") return `${quantity(value / 1000)} ${unit === "ml" ? "L" : "kg"}`;
  return `${quantity(value)} ${unit}`;
}
