"use client";

import { KeyRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

type Enseigne = "auchan" | "carrefour";
type Data = {
  auchan: { store: string | null; saved: boolean; email: string };
  carrefour: { url: string; facilityId: string; serviceType: "LAD" | "DRIVE"; storeName: string; hasToken: boolean } | null;
  catalogue: Enseigne;
};
const labels = { auchan: "Auchan", carrefour: "Carrefour" };
const path = "/api/administration/enseignes";

export function Enseignes() {
  const [data, setData] = useState<Data | null>(null);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<Enseigne | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(path, { redirect: "manual", cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw Error();
      setData(await response.json() as Data);
    }).catch(() => { if (!controller.signal.aborted) setError("Impossible de charger les enseignes."); });
    return () => controller.abort();
  }, []);

  async function save(payload: object, message: string, form?: HTMLFormElement) {
    if (pending) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(path, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), redirect: "manual",
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw Error(result?.error ?? "Impossible d’enregistrer cette modification.");
      form?.reset();
      setData(result as Data);
      if ("credentials" in payload) setRevision(value => value + 1);
      setConfirm(null);
      setNotice(message);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Impossible d’enregistrer cette modification."); }
    finally { setPending(false); }
  }

  function submit(enseigne: Enseigne, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const { token, ...fields } = Object.fromEntries(new FormData(form));
    const credentials = typeof token === "string" && token.trim() ? { ...fields, token: token.trim() } : fields;
    void save({ enseigne, credentials }, `Configuration ${labels[enseigne]} enregistrée.`, form);
  }

  function controls(enseigne: Enseigne, saved: boolean) {
    return confirm === enseigne ? <div className="admin-enseigne-actions">
      <p>Supprimer la connexion {labels[enseigne]} de Frigolo ?</p>
      <button className="button" type="button" disabled={pending} onClick={() => setConfirm(null)}>Garder la connexion</button>
      <button className="button order-clear-cart" type="button" disabled={pending}
        onClick={() => void save({ enseigne, credentials: null }, `Connexion ${labels[enseigne]} supprimée.`)}>Confirmer la suppression</button>
    </div> : <div className="admin-enseigne-actions">
      <button className="button primary" type="submit" disabled={pending}><KeyRound size={16} aria-hidden="true" /> Enregistrer {labels[enseigne]}</button>
      {saved && <button className="button" type="button" disabled={pending} onClick={() => setConfirm(enseigne)}>Supprimer la connexion</button>}
    </div>;
  }

  return <>
    {notice && <p className="feedback" role="status">{notice}</p>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {!data && !error && <p role="status">Chargement…</p>}
    {data && <>
      {data.auchan.store && data.auchan.saved && data.carrefour && <section className="surface admin-card">
        <label className="admin-switch">Enseigne du catalogue <select value={data.catalogue} disabled={pending}
          onChange={event => {
            const choice = event.target.value as Enseigne;
            void save({ enseigne: "catalogue", choice }, `L’onglet Produits utilisera le catalogue ${labels[choice]}.`);
          }}><option value="auchan">Auchan</option><option value="carrefour">Carrefour</option></select></label>
      </section>}
      <form className="surface admin-card admin-enseigne" key={`auchan-${revision}`} onSubmit={event => submit("auchan", event)}>
        <div className="admin-enseigne-heading"><h3>Auchan</h3><span className="muted small">{data.auchan.saved ? "Connexion configurée" : "À configurer"}</span></div>
        <p className="muted small">{data.auchan.store ? `Magasin de livraison · ${data.auchan.store}`
          : "Le magasin de livraison Auchan doit être renseigné sur Unraid pour utiliser cette connexion."}</p>
        <label>Adresse e-mail Auchan<input type="email" name="email" autoComplete="section-auchan username" required maxLength={254} defaultValue={data.auchan.email} /></label>
        <label>Mot de passe Auchan<input type="password" name="password" autoComplete="section-auchan current-password" required maxLength={2048} /></label>
        <p className="muted small">Après l’enregistrement, lance une recherche dans Produits pour ouvrir la nouvelle session. Auchan peut demander un code de vérification.</p>
        {controls("auchan", data.auchan.saved)}
      </form>
      <form className="surface admin-card admin-enseigne" key={`carrefour-${revision}`} onSubmit={event => submit("carrefour", event)}>
        <div className="admin-enseigne-heading"><h3>Carrefour</h3><span className="muted small">{data.carrefour ? "Accès partenaire configuré" : "À configurer"}</span></div>
        <p className="muted small">Renseigne l’accès Carrefour Agent Connect fourni à Frigolo pour consulter le catalogue.</p>
        <label>URL Agent Connect<input type="url" name="url" required maxLength={500} defaultValue={data.carrefour?.url} /></label>
        <div className="admin-enseigne-fields">
          <label>Nom du magasin<input name="storeName" required maxLength={120} defaultValue={data.carrefour?.storeName} /></label>
          <label>Identifiant du service<input name="facilityId" required maxLength={60} defaultValue={data.carrefour?.facilityId} /></label>
          <label>Mode de retrait<select name="serviceType" defaultValue={data.carrefour?.serviceType ?? "DRIVE"}>
            <option value="DRIVE">Drive</option><option value="LAD">Livraison</option>
          </select></label>
        </div>
        <label>Jeton partenaire<input type="password" name="token" autoComplete="off" maxLength={2048}
          placeholder={data.carrefour?.hasToken ? "Laisser vide pour conserver le jeton de cette URL" : "Si fourni par Carrefour"} /></label>
        {controls("carrefour", Boolean(data.carrefour))}
      </form>
    </>}
  </>;
}
