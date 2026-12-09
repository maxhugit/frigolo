"use client";

import { ArrowLeft, BarChart3, Database, Search, Settings, Store, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { euro, productSearchText } from "@/lib/domain";
import { Enseignes } from "./enseignes";

const sections = [
  ["Équivalences", Database],
  ["Statistiques", BarChart3],
  ["Paramètres", Settings],
  ["Enseignes", Store],
] as const;
type Section = typeof sections[number][0];
type AdminData = {
  knowledge: {
    entries: { ingredient: string; unit: string; product: string; purchases: number; lastDate: string }[];
    dates: Record<string, number>;
  };
  statistics: {
    purchases: number; meals: number; totalPaid: number; pricedPurchases: number;
    top: { name: string; format: string; units: number; purchases: number }[];
  };
  habitualProducts: boolean;
  defaultPortions: number;
};
const dateFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" });
const labelDate = (date: string) => dateFormat.format(new Date(date + "T00:00:00Z"));

export function Administration({ back }: { back: string }) {
  const [section, setSection] = useState<Section>("Équivalences");
  const [period, setPeriod] = useState("12");
  const [data, setData] = useState<AdminData | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [search, setSearch] = useState("");
  const [since, setSince] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const affected = Object.entries(data?.knowledge.dates ?? {}).reduce((count, [day, total]) => count + (!since || day >= since ? total : 0), 0);
  const entries = data?.knowledge.entries.filter(entry =>
    productSearchText(entry.ingredient + " " + entry.product).includes(productSearchText(search.trim()))) ?? [];

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/administration?period=${period}`, { cache: "no-store", signal: controller.signal, redirect: "manual" })
      .then(async response => {
        if (!response.ok) throw Error("Impossible de charger l’administration.");
        const value = await response.json() as AdminData;
        if (!controller.signal.aborted) setData(value);
      })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [period, refresh]);

  async function change(method: "PUT" | "DELETE", payload: Record<string, unknown>, message: string) {
    if (pending) return;
    setError(""); setNotice(""); setPending(true);
    try {
      const response = await fetch("/api/administration", {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), redirect: "manual",
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 409) { setConfirm(false); setRefresh(value => value + 1); }
        throw Error(result?.error ?? "Impossible d’enregistrer la modification.");
      }
      setConfirm(false);
      if (method === "PUT") setData(previous => previous && { ...previous, ...result });
      else setData(null);
      setRefresh(value => value + 1);
      setNotice(message);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Impossible d’enregistrer la modification.");
    } finally { setPending(false); }
  }

  function deleteEntries(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirm || !affected) return;
    void change("DELETE", { since: since || null, expected: affected, confirmed: true },
      affected === 1 ? "Une observation supprimée." : `${affected} observations supprimées.`);
  }

  return <div className="app admin-app">
    <header className="top"><div className="admin-top">
      <Link href={back} prefetch={false} className="button"><ArrowLeft size={17} aria-hidden="true" /> Retour à Frigolo</Link>
      <h1>Administration</h1>
    </div></header>
    <div className="admin-layout">
      <nav className="admin-nav" aria-label="Rubriques d’administration">
        {sections.map(([label, Icon]) => <button key={label} type="button" className="button"
          aria-current={section === label ? "page" : undefined} onClick={() => { setSection(label); setConfirm(false); setNotice(""); setError(""); }}>
          <Icon size={18} aria-hidden="true" /> {label}
        </button>)}
      </nav>
      <main className="admin-content" aria-label={section}>
        <h2>{section === "Équivalences" ? "Base de connaissances" : section}</h2>
        {error && <p className="feedback error" role="alert">{error}</p>}
        {notice && <p className="feedback" role="status">{notice}</p>}
        {!data && !error && section !== "Enseignes" && <p role="status">Chargement…</p>}
        {section === "Enseignes" && <Enseignes />}
        {data && section === "Équivalences" && <>
          <div className="surface admin-card">
            <label className="search"><Search size={17} aria-hidden="true" />
              <span className="sr-only">Rechercher un ingrédient ou un produit</span>
              <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Rechercher un ingrédient ou un produit" />
            </label>
            {entries.length ? <div className="admin-table"><table>
              <thead><tr><th>Ingrédient</th><th>Équivalent Auchan</th><th>Achats</th><th>Dernier achat</th></tr></thead>
              <tbody>{entries.map(entry => <tr key={JSON.stringify(entry)}>
                <td>{entry.ingredient} <small className="muted">({entry.unit})</small></td><td>{entry.product}</td>
                <td>{entry.purchases}</td><td>{labelDate(entry.lastDate)}</td>
              </tr>)}</tbody>
            </table></div> : <p className="muted">{search.trim() ? "Aucune équivalence ne correspond à la recherche." : "Les équivalences apparaîtront après confirmation d’un achat."}</p>}
          </div>
          <form className="surface admin-card admin-cleanup" onSubmit={deleteEntries}>
            <h3>Nettoyer la base</h3>
            <label>Supprimer depuis le <input type="date" value={since} disabled={pending || confirm} onChange={event => setSince(event.target.value)} /></label>
            <p className="muted small">Sans date, le nettoyage concerne toutes les observations. L’historique des commandes est conservé.</p>
            {confirm ? <>
              <p role="status">Supprimer {affected} {affected === 1 ? "observation" : "observations"} {since ? `depuis le ${labelDate(since)}` : "de la base"} ?</p>
              <div>
                <button type="button" className="button" disabled={pending} onClick={() => setConfirm(false)}>Annuler</button>
                <button type="submit" className="button order-clear-cart" disabled={pending}><Trash2 size={16} aria-hidden="true" /> Confirmer la suppression</button>
              </div>
            </> : <button type="button" className="button" disabled={!affected || pending} onClick={() => setConfirm(true)}>
              <Trash2 size={16} aria-hidden="true" /> {affected} {affected === 1 ? "observation à supprimer" : "observations à supprimer"}
            </button>}
          </form>
        </>}
        {data && section === "Statistiques" && <>
          <label className="admin-period">Période <select value={period} onChange={event => { setPeriod(event.target.value); setError(""); }}>
            <option value="4">4 dernières semaines</option><option value="12">12 dernières semaines</option><option value="all">Tout l’historique</option>
          </select></label>
          <div className="admin-metrics">
            <div className="surface admin-card"><p>Achats confirmés</p><strong>{data.statistics.purchases}</strong></div>
            <div className="surface admin-card"><p>Menus achetés</p><strong>{data.statistics.meals}</strong></div>
            <div className="surface admin-card"><p>Dépenses renseignées</p><strong>{data.statistics.pricedPurchases ? euro(data.statistics.totalPaid) : "—"}</strong>
              <small className="muted">{data.statistics.pricedPurchases}/{data.statistics.purchases} achats avec un total</small></div>
          </div>
          <div className="surface admin-card">
            <h3>Produits les plus fréquents</h3>
            {data.statistics.top.length ? <div className="admin-table"><table>
              <thead><tr><th>Produit</th><th>Achats</th><th>Unités</th></tr></thead>
              <tbody>{data.statistics.top.map(item => <tr key={JSON.stringify(item)}>
                <td>{item.name} <small className="muted">· {item.format}</small></td><td>{item.purchases}</td><td>{item.units}</td>
              </tr>)}</tbody>
            </table></div> : <p className="muted">Aucun produit acheté sur cette période.</p>}
          </div>
        </>}
        {data && section === "Paramètres" && <>
          <form className="surface admin-card admin-portions" onSubmit={event => {
            event.preventDefault();
            const portions = Number(new FormData(event.currentTarget).get("portions"));
            void change("PUT", { defaultPortions: portions }, "Nombre de personnes enregistré.");
          }}>
            <h3>Menus</h3>
            <label>Nombre de personnes par défaut
              <input key={data.defaultPortions} type="number" name="portions" min={1} max={20} required defaultValue={data.defaultPortions} disabled={pending} />
            </label>
            <p className="muted small">Frigolo propose ce nombre de portions pour les nouveaux menus et les recettes en direct.</p>
            <button type="submit" className="button primary" disabled={pending}>Enregistrer</button>
          </form>
          <div className="surface admin-card">
            <h3>Suggestions Auchan</h3>
            <label className="admin-switch"><input type="checkbox" checked={data.habitualProducts} disabled={pending}
              onChange={event => void change("PUT", { habitualProducts: event.target.checked }, "Paramètre enregistré.")} />
              Privilégier les produits habituels</label>
            <p className="muted small">Frigolo mémorise les équivalences à la confirmation de l’achat. Ce réglage contrôle leur réutilisation dans les suggestions.</p>
          </div>
        </>}
      </main>
    </div>
  </div>;
}
