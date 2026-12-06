import { db } from "./database";
import type { AuchanTransfer } from "./auchan-cart";

let activeWeek: string | undefined;

export function beginTransfer(week: string) {
  if (activeWeek) return false;
  activeWeek = week;
  return true;
}

export function endTransfer() {
  activeWeek = undefined;
}

export function transferIsActive(week: string) {
  return activeWeek === week;
}

export function pendingTransfer(week: string): AuchanTransfer | null {
  const row = db().prepare("SELECT content FROM auchan_transfers WHERE week = ?").get(week);
  return row ? JSON.parse(String(row.content)) as AuchanTransfer : null;
}

export function recordTransfer(week: string, revision: number, transfer: AuchanTransfer) {
  const inserted = db().prepare(`INSERT INTO auchan_transfers (week, content)
    SELECT week, ? FROM baskets WHERE week = ? AND revision = ?`).run(JSON.stringify(transfer), week, revision);
  if (!inserted.changes) throw Error("La liste a changé. Actualise la commande avant de transférer.");
}
