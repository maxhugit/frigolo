import { db } from "./database";
import { z } from "zod";

export const menuPortions = z.number().int().min(1).max(20);
export const catalogueEnseignes = z.enum(["auchan", "carrefour"]);

function setting(name: string) {
  return db().prepare("SELECT value FROM application_settings WHERE name = ?").get(name)?.value;
}

function saveSetting(name: string, value: string) {
  db().prepare("INSERT OR REPLACE INTO application_settings (name, value) VALUES (?, ?)").run(name, value);
}

export function useHabitualProducts() {
  return setting("habitual_products") !== "0";
}

export function setHabitualProducts(enabled: boolean) {
  saveSetting("habitual_products", enabled ? "1" : "0");
}

export function defaultMenuPortions() {
  return menuPortions.safeParse(Number(setting("menu_portions"))).data ?? 4;
}

export function setDefaultMenuPortions(value: number) {
  saveSetting("menu_portions", String(value));
}

export function catalogueEnseigne() {
  return catalogueEnseignes.safeParse(setting("catalogue_enseigne")).data;
}

export function setCatalogueEnseigne(value: z.infer<typeof catalogueEnseignes>) {
  saveSetting("catalogue_enseigne", value);
}
