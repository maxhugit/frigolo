import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

let database: DatabaseSync | undefined;

export function dataDirectory() {
  return resolve(/* turbopackIgnore: true */ process.env.FRIGOLO_DATA_DIR || "data");
}

export function db() {
  if (!database) {
    const dir = dataDirectory();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    database = new DatabaseSync(resolve(dir, "frigolo.sqlite"));
    database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS baskets (
        week TEXT PRIMARY KEY, revision INTEGER NOT NULL, content TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cooking_progress (
        purchase_id TEXT NOT NULL, meal_id TEXT NOT NULL, content TEXT NOT NULL,
        PRIMARY KEY(purchase_id, meal_id)
      );
      CREATE TABLE IF NOT EXISTS direct_cooking_meals (
        id TEXT PRIMARY KEY, week TEXT NOT NULL, content TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archived_orders (
        id TEXT PRIMARY KEY, week TEXT NOT NULL, archived_at TEXT NOT NULL, postponed_to TEXT, content TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS archived_orders_by_week ON archived_orders (week);
      CREATE TABLE IF NOT EXISTS weekly_menus (
        week TEXT PRIMARY KEY, completed_batches INTEGER NOT NULL, content TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS custom_weekly_menu_batches (
        id INTEGER PRIMARY KEY, week TEXT NOT NULL, content TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS custom_weekly_menu_batches_by_week ON custom_weekly_menu_batches (week, id);
      CREATE TABLE IF NOT EXISTS recipe_images (
        id TEXT PRIMARY KEY, week TEXT NOT NULL, recipe TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', retry_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS recipe_images_by_week ON recipe_images (week, status);
      CREATE TABLE IF NOT EXISTS favorite_products (
        key TEXT PRIMARY KEY, content TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS auchan_transfers (
        week TEXT PRIMARY KEY, content TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS order_offer_checks (
        week TEXT NOT NULL, line_key TEXT NOT NULL, revision INTEGER NOT NULL,
        checked_at INTEGER NOT NULL, content TEXT NOT NULL, PRIMARY KEY (week, line_key)
      );
      CREATE TABLE IF NOT EXISTS application_settings (
        name TEXT PRIMARY KEY, value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS shopping_aisle_cache (
        product TEXT PRIMARY KEY, aisle TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ingredient_preferences (
        ingredient_key TEXT NOT NULL, source_id TEXT NOT NULL, week TEXT NOT NULL,
        chosen INTEGER NOT NULL, observed_at TEXT NOT NULL, content TEXT NOT NULL,
        PRIMARY KEY (ingredient_key, source_id)
      );
    `);
    if (Number(database.prepare("PRAGMA user_version").get()?.user_version) < 2) {
      database.exec("BEGIN IMMEDIATE");
      try {
        if (Number(database.prepare("PRAGMA user_version").get()?.user_version) < 2) {
          database.exec("DELETE FROM ingredient_preferences; PRAGMA user_version = 2");
        }
        database.exec("COMMIT");
      } catch (reason) {
        database.exec("ROLLBACK");
        database.close();
        database = undefined;
        throw reason;
      }
    }
  }
  return database;
}
