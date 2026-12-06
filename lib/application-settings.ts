import { db } from "./database";

export function useHabitualProducts() {
  const saved = db().prepare("SELECT value FROM application_settings WHERE name = ?").get("habitual_products");
  return saved?.value !== "0";
}

export function setHabitualProducts(enabled: boolean) {
  db().prepare("INSERT OR REPLACE INTO application_settings (name, value) VALUES (?, ?)")
    .run("habitual_products", enabled ? "1" : "0");
}
