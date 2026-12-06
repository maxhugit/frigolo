import { constants } from "node:fs";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { chromium } from "playwright-core";

const shop = "https://www.auchan.fr";
const account = "https://compte.auchan.fr";
const accountPage = shop + "/client/accueil";
const { AUCHAN_SESSION_DIR: directory, AUCHAN_CREDENTIALS_FILE: credentialsFile,
  AUCHAN_SEED_COOKIE_FILE: seedFile, AUCHAN_SELLER_ID: sellerId,
  AUCHAN_CHROMIUM_PATH: chromiumPath = "/usr/bin/chromium" } = process.env;
process.umask(0o077);

async function optionalRead(path) {
  if (!path) return;
  try { return await readFile(path, "utf8"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

async function save(name, value) {
  const temporary = join(directory, randomUUID());
  try {
    await writeFile(temporary, value, { flag: "wx", mode: 0o600 });
    await rename(temporary, join(directory, name));
  } finally { await rm(temporary, { force: true }); }
}

async function readCredentials() {
  const file = await open(credentialsFile, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.uid !== process.geteuid() || (stat.mode & 0o077) || stat.size > 16384) throw Error();
    const { email, password } = JSON.parse(await file.readFile("utf8"));
    if (typeof email !== "string" || !email || typeof password !== "string" || !password) throw Error();
    return { email, password };
  } finally { await file.close(); }
}

async function login() {
  if (!directory || !sellerId) throw Error();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const state = await optionalRead(join(directory, "browser.json"));
  const browser = await chromium.launch({ executablePath: chromiumPath, timeout: 8000 });
  try {
    const context = await browser.newContext({ storageState: state ? JSON.parse(state) : undefined, serviceWorkers: "block" });
    if (!state) {
      const seed = await optionalRead(seedFile);
      if (seed) {
        const cookies = seed.trim().replace(/^cookie:\s*/i, "").split(/;\s*/).flatMap(pair => {
          const index = pair.indexOf("=");
          return index > 0 ? [{ name: pair.slice(0, index), value: pair.slice(index + 1), url: shop, secure: true }] : [];
        });
        await context.addCookies(cookies);
      }
    }
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(accountPage, { waitUntil: "domcontentloaded", timeout: 10000 });
    if (new URL(page.url()).origin === account) {
      const credentials = await readCredentials();
      const form = page.locator("form#kc-form-login");
      const action = new URL(await form.getAttribute("action") ?? "", page.url());
      if (action.origin !== account || !action.pathname.startsWith("/auth/realms/auchan.fr/login-actions/") ||
          (await form.getAttribute("method"))?.toLowerCase() !== "post") throw Error();
      await form.locator('input[name="username"]').fill(credentials.email);
      await form.locator('input[name="password"]').fill(credentials.password);
      await form.locator('button[type="submit"][name="login"]').click();
      await page.waitForURL(url => url.origin === shop, { timeout: 10000, waitUntil: "domcontentloaded" });
      await page.goto(accountPage, { waitUntil: "domcontentloaded", timeout: 6000 });
    }
    if (new URL(page.url()).origin !== shop || !await page.locator(".icon-account.isLogged").count()) throw Error();
    const cookies = await context.cookies(shop + "/recherche");
    const header = cookies.map(({ name, value }) => name + "=" + value).join("; ");
    if (!header || /[\r\n\x00]/.test(header)) throw Error();

    const result = await fetch(shop + "/recherche?text=lait", {
      headers: { Cookie: header, Accept: "text/html", "X-Requested-With": "XMLHttpRequest" },
      redirect: "manual", signal: AbortSignal.timeout(6000),
    });
    if (!result.ok || !result.headers.get("content-type")?.includes("text/html")) throw Error();
    const offers = (await result.text()).match(/<div\b[^>]*\bdata-seller-id="[^"]+"[^>]*>/g) ?? [];
    if (!offers.some(tag => tag.includes('data-seller-id="' + sellerId + '"') &&
      tag.includes('data-seller-type="GROCERY"') && tag.includes('data-delivery-channel="SHIPPING"'))) throw Error();
    await save("browser.json", JSON.stringify(await context.storageState()));
    await save("session.cookie", header);
  } finally { await browser.close(); }
}

try {
  await login();
  console.log("Session Auchan vérifiée.");
} catch {
  console.error("Session Auchan non renouvelée. Vérifie la connexion et le contexte de livraison.");
  process.exitCode = 1;
}
