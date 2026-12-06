import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

let database: DatabaseSync | undefined;

export function db() {
  if (!database) {
    const dir = resolve(/* turbopackIgnore: true */ process.env.FRIGOLO_DATA_DIR || "data");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    database = new DatabaseSync(resolve(dir, "frigolo.sqlite"));
    database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS baskets (
        week TEXT PRIMARY KEY, revision INTEGER NOT NULL, content TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS weekly_menus (
        week TEXT PRIMARY KEY, completed_batches INTEGER NOT NULL, content TEXT NOT NULL
      );
    `);
  }
  return database;
}
