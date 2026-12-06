import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

const shop = "https://www.auchan.fr";
const account = "https://compte.auchan.fr";
const { AUCHAN_SESSION_DIR: directory, AUCHAN_CREDENTIALS_FILE: credentialsFile,
  AUCHAN_SEED_COOKIE_FILE: seedFile, AUCHAN_SELLER_ID: sellerId,
  AUCHAN_CHROMIUM_PATH: chromiumPath = "/usr/bin/chromium" } = process.env;
const interactive = process.argv.includes("--interactive");
const emit = status => console.log(JSON.stringify({ status }));
const shutdown = new AbortController();
process.once("SIGTERM", () => shutdown.abort());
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
    for (const value of [email, password]) {
      if (typeof value !== "string" || !value || /[\r\n\x00]/.test(value)) throw Error();
    }
    return { email, password };
  } finally { await file.close(); }
}

function x11(display, args, input) {
  const result = spawnSync("xdotool", args, {
    env: { ...process.env, DISPLAY: display }, input, stdio: ["pipe", "ignore", "ignore"], timeout: 5000,
  });
  if (result.status !== 0) throw Error();
}

async function connect(port) {
  const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list", { signal: AbortSignal.timeout(3000) })).json();
  const tab = tabs.find(item => item.type === "page");
  if (!tab) throw Error();
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  const closed = () => socket.close();
  shutdown.signal.addEventListener("abort", closed, { once: true });
  await Promise.race([once(socket, "open"), delay(4000).then(() => { throw Error(); })]);
  let id = 0;
  async function send(method, params = {}) {
    const requestId = ++id;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        socket.removeEventListener("message", receive);
      };
      const receive = event => {
        const response = JSON.parse(event.data);
        if (response.id !== requestId) return;
        cleanup();
        if (response.error || response.result?.exceptionDetails) reject(Error());
        else resolve(response.result);
      };
      const timer = setTimeout(() => { cleanup(); reject(Error()); }, 3500);
      socket.addEventListener("message", receive);
      try { socket.send(JSON.stringify({ id: requestId, method, params })); }
      catch (error) { cleanup(); reject(error); }
    });
  }
  return {
    close: closed, send,
    evaluate: async expression => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value,
  };
}

async function until(page, expression, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    try { const result = await page.evaluate(expression); if (result) return result; } catch {}
    await delay(350);
  } while (Date.now() < end && !shutdown.signal.aborted);
}

async function click(page, selector, display, index = 0) {
  const point = await page.evaluate(`(() => {
    const items = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(item => item.getClientRects().length && !item.disabled);
    const element = items[${index}];
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    if (!element.contains(document.elementFromPoint(x, y))) return null;
    return [Math.round((screenX + x) * devicePixelRatio), Math.round((screenY + outerHeight - innerHeight + y) * devicePixelRatio)];
  })()`);
  if (!point) throw Error();
  x11(display, ["mousemove", "--sync", ...point.map(String), "click", "1"]);
}

const loginForm = 'form#kc-form-login';
const codeInputs = 'input[type="text"]';
const isLogged = `location.origin===${JSON.stringify(shop)} && !!document.querySelector(".icon-account.isLogged")`;
const officialForm = `form => form?.method==="post" && new URL(form.action).origin===${JSON.stringify(account)} &&
  new URL(form.action).pathname.startsWith("/auth/realms/auchan.fr/login-actions/")`;
const outcome = `(() => {
  if (${isLogged}) return "connected";
  if (location.origin!==${JSON.stringify(account)}) return null;
  const heading = [...document.querySelectorAll("h1,h2")].some(element => /code de v.rification/i.test(element.innerText));
  const error = [...document.querySelectorAll('[role="alert"],.formElement__error,.alert-error,.kc-feedback-text,#input-error,.errorMessage')]
    .map(element => element.innerText).join(" ");
  if (/expir/i.test(error)) return "expired";
  if (heading) return /incorrect|invalide|erron|erreur/i.test(error) ? "invalid" : "code_required";
  if (/erreur technique|r.essayer plus tard|identifiants incorrects/i.test(error)) return "failed";
  return null;
})()`;

async function enterCode(page, display) {
  if (!interactive) return "code_required";
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity, signal: shutdown.signal });
  try {
    const lines = input[Symbol.asyncIterator]();
    emit("code_required");
    for (let attempt = 0; attempt < 3; attempt++) {
      const { value, done } = await lines.next();
      if (done || !/^\d{6}$/.test(value)) return "failed";
      const official = await page.evaluate(`(() => {
        if (location.origin!==${JSON.stringify(account)}) return false;
        const items = [...document.querySelectorAll(${JSON.stringify(codeInputs)})].filter(item=>item.getClientRects().length&&!item.disabled);
        return items.length===6 && items.every(item=>item.form===items[0].form) && (${officialForm})(items[0].form);
      })()`);
      if (!official) return "failed";
      for (let index = 0; index < 6; index++) {
        await click(page, codeInputs, display, index);
        if (attempt) x11(display, ["key", "--clearmodifiers", "ctrl+a"]);
        x11(display, ["type", "--clearmodifiers", "--file", "-"], value[index]);
      }
      // The sixth digit submits this form.
      await delay(900);
      const result = await until(page, `(result => result === "code_required" ? null : result)(${outcome})`, 12000);
      if (result !== "invalid" || attempt === 2) return !result || result === "invalid" ? "failed" : result;
      emit("code_invalid");
    }
    return "failed";
  } finally { input.close(); }
}

async function verifyAndSave(page, previous) {
  const { cookies } = await page.send("Network.getCookies", { urls: [shop + "/recherche"] });
  const header = cookies.map(({ name, value }) => name + "=" + value).join("; ");
  if (!header || header.length > 32768 || /[\r\n\x00]/.test(header)) throw Error();
  async function get(path) {
    return fetch(shop + path, { headers: { Cookie: header, Accept: "text/html", "X-Requested-With": "XMLHttpRequest" },
      redirect: "manual", signal: AbortSignal.timeout(6000) });
  }
  const [profile, results] = await Promise.all([get("/client/accueil"), get("/recherche?text=lait")]);
  if (!profile.ok || !/class="[^"]*\bicon-account\b[^"]*\bisLogged\b/.test(await profile.text()) || !results.ok) throw Error();
  const offers = (await results.text()).match(/<div\b[^>]*\bdata-seller-id="[^"]+"[^>]*>/g) ?? [];
  if (!offers.some(tag => tag.includes('data-seller-id="' + sellerId + '"') &&
    tag.includes('data-seller-type="GROCERY"') && tag.includes('data-delivery-channel="SHIPPING"'))) return "store_mismatch";
  const state = await page.send("Storage.getCookies");
  const isAuchan = hostname => /^\.?([\w-]+\.)*auchan\.fr$/i.test(hostname);
  state.cookies = state.cookies.filter(cookie => isAuchan(cookie.domain) && !cookie.partitionKey)
    .map(({name,value,domain,path,expires,httpOnly,secure,sameSite}) =>
      ({name,value,domain,path,expires,httpOnly,secure,sameSite:sameSite ?? "Lax"}));
  state.origins = previous?.origins?.filter(origin => isAuchan(new URL(origin.origin).hostname)) ?? [];
  await save("browser.json", JSON.stringify(state));
  await save("session.cookie", header);
  return "connected";
}

async function login() {
  if (!directory || !sellerId) throw Error();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const profile = await mkdtemp(join(tmpdir(), "frigolo-auchan-"));
  const screen = spawn("Xvfb", ["-displayfd", "3", "-ac", "-screen", "0", "1280x800x24", "-nolisten", "tcp"],
    { stdio: ["ignore", "ignore", "ignore", "pipe"] });
  screen.on("error", () => {});
  let graphical, page;
  try {
    const screenId = await Promise.race([
      once(screen.stdio[3], "data").then(([data]) => String(data).trim()),
      delay(5000, ""),
    ]);
    if (!/^\d+$/.test(screenId)) throw Error();
    const display = ":" + screenId;
    graphical = spawn(chromiumPath, [
      "--no-sandbox", "--no-first-run", "--no-default-browser-check", "--disable-dev-shm-usage",
      "--user-data-dir=" + profile, "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
      "--start-maximized", shop + "/",
    ], { env: { ...process.env, DISPLAY: display }, stdio: "ignore" });
    graphical.on("error", () => {});
    let port;
    for (let attempt = 0; attempt < 30 && !port; attempt++) {
      port = (await optionalRead(join(profile, "DevToolsActivePort")))?.split("\n")[0];
      if (!port) await delay(200);
    }
    if (!/^\d+$/.test(port ?? "")) throw Error();
    page = await connect(port);
    const saved = await optionalRead(join(directory, "browser.json"));
    const previous = saved ? JSON.parse(saved) : null;
    const seed = await optionalRead(seedFile);
    const cookies = previous ? previous.cookies : seed?.trim().replace(/^cookie:\s*/i, "").split(/;\s*/).flatMap(pair => {
      const index = pair.indexOf("=");
      return index > 0 ? [{ name: pair.slice(0, index), value: pair.slice(index + 1), url: shop, secure: true }] : [];
    });
    if (cookies?.length) {
      await page.send("Network.setCookies", { cookies: cookies.map(({ name, value, url, domain, path, expires, httpOnly, secure, sameSite }) =>
        ({ name, value, url, domain, path, ...(expires > 0 ? { expires } : {}), httpOnly, secure, sameSite })) });
      // Reload the initial tab through Chromium's keyboard shortcut.
      x11(display, ["key", "--clearmodifiers", "ctrl+r"]);
    }
    if (!await until(page, `location.origin===${JSON.stringify(shop)} && document.readyState==="complete"`)) throw Error();
    if (await page.evaluate(isLogged)) return await verifyAndSave(page, previous);
    const reject = "#onetrust-reject-all-handler";
    if (await page.evaluate(`!!document.querySelector("${reject}")?.getClientRects().length`)) {
      await click(page, reject, display);
      await delay(500);
    }
    await click(page, 'button[data-title="Me connecter"][data-href="/client/panel"]', display);
    if (!await until(page, `location.origin===${JSON.stringify(account)} &&
      (${officialForm})(document.querySelector(${JSON.stringify(loginForm)}))`)) throw Error();
    const { email, password } = await readCredentials();
    for (const [name, value] of [["username", email], ["password", password]]) {
      const selector = loginForm + ' input[name="' + name + '"]';
      await click(page, selector, display);
      x11(display, ["key", "--clearmodifiers", "ctrl+a"]);
      x11(display, ["type", "--clearmodifiers", "--file", "-"], value);
      const digest = await page.evaluate(`(async () => {
        const input = document.querySelector(${JSON.stringify(selector)});
        if (input !== document.activeElement) return null;
        const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.value));
        return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, "0")).join("");
      })()`);
      if (digest !== createHash("sha256").update(value).digest("hex")) throw Error();
    }
    await click(page, loginForm + ' button[type="submit"][name="login"]', display);
    let status = await until(page, outcome, 16000);
    if (status === "code_required") status = await enterCode(page, display);
    return status === "connected" ? await verifyAndSave(page, previous) : status ?? "failed";
  } finally {
    page?.close();
    graphical?.kill();
    screen.kill();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

try {
  const status = await login();
  emit(status);
  if (status !== "connected") process.exitCode = 1;
} catch {
  emit("failed");
  process.exitCode = 1;
}
