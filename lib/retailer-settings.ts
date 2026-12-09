import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { dataDirectory } from "./database";

const disabled = z.object({ disabled: z.literal(true) });
const secret = z.string().min(1).max(2048).regex(/^[^\r\n\x00]+$/);
export const auchanCredentials = z.object({
  email: z.string().trim().max(254).pipe(z.email()),
  password: secret,
});
export const carrefourCredentials = z.object({
  url: z.string().trim().max(500).refine(value => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.port && !url.username && !url.password && !url.search && !url.hash &&
        (url.hostname === "carrefour.fr" || url.hostname.endsWith(".carrefour.fr"));
    } catch { return false; }
  }),
  facilityId: z.string().trim().regex(/^[a-z0-9-]{1,60}$/i),
  serviceType: z.enum(["LAD", "DRIVE"]),
  storeName: z.string().trim().min(1).max(120),
  token: secret.regex(/^[A-Za-z0-9._~+\/=-]+$/).optional(),
});

function directory() {
  return join(dataDirectory(), "enseignes");
}

export function auchanCredentialsFile() {
  return join(directory(), "auchan.json");
}

function readSettings<T>(filename: string, schema: z.ZodType<T>) {
  try { return schema.parse(JSON.parse(readFileSync(filename, "utf8"))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function writeSettings(filename: string, value: object) {
  const dir = directory();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temporary = join(dir, randomUUID());
  try {
    writeFileSync(temporary, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    renameSync(temporary, filename);
  } finally { rmSync(temporary, { force: true }); }
}

export function readAuchanSettings() {
  return readSettings(auchanCredentialsFile(), z.union([auchanCredentials, disabled]));
}

export function saveAuchanSettings(value: z.infer<typeof auchanCredentials> | null) {
  writeSettings(auchanCredentialsFile(), value ?? { disabled: true });
}

export function readCarrefourSettings() {
  return readSettings(join(directory(), "carrefour.json"), z.union([carrefourCredentials, disabled]));
}

export function saveCarrefourSettings(value: z.infer<typeof carrefourCredentials> | null) {
  writeSettings(join(directory(), "carrefour.json"), value ?? { disabled: true });
}
