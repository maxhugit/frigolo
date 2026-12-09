import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { join } from "node:path";
import type { AuchanVerification } from "./catalogue";

type Outcome = "connected" | "failed" | "expired" | "store_mismatch" | AuchanVerification;
type Flow = {
  id: string;
  child: ChildProcessWithoutNullStreams;
  first: Promise<Outcome>;
  notify: (result: Outcome) => void;
  challenge?: AuchanVerification;
  reply?: (result: Outcome) => void;
  timer?: NodeJS.Timeout;
};
let current: Flow | undefined;
let nextAttempt = 0;

export function auchanLoginInProgress() {
  return Boolean(current);
}

export function resetAuchanLoginDelay() {
  nextAttempt = 0;
}

export function startAuchanLogin(config: { sessionDir: string; credentialsFile?: string; seedFile?: string }): Promise<Outcome> {
  if (current) return current.challenge ? Promise.resolve(current.challenge) : current.first;
  if (Date.now() < nextAttempt) return Promise.resolve("failed");
  nextAttempt = Date.now() + 15 * 60_000;
  const child = spawn(process.execPath, [join(process.cwd(), "scripts/auchan-login.mjs"), "--interactive"], {
    detached: true,
    env: { ...process.env, AUCHAN_SESSION_DIR: config.sessionDir, AUCHAN_CREDENTIALS_FILE: config.credentialsFile,
      AUCHAN_SEED_COOKIE_FILE: config.seedFile },
  });
  const first = Promise.withResolvers<Outcome>();
  const flow: Flow = { child, id: randomUUID(), first: first.promise, notify: first.resolve };
  current = flow;
  const messages = createInterface({ input: child.stdout });
  child.stderr.resume();
  child.stdin.on("error", () => {});
  function finish(result: Outcome, terminate = false) {
    if (current !== flow) return;
    clearTimeout(flow.timer);
    current = undefined;
    if (result === "expired") nextAttempt = Date.now();
    flow.notify(result);
    flow.reply?.(result);
    messages.close();
    if (terminate && child.pid) {
      try { process.kill(-child.pid, "SIGTERM"); } catch {}
    }
  }
  flow.timer = setTimeout(() => finish("failed", true), 45_000);
  child.on("error", () => finish("failed", true));
  child.on("close", () => finish("failed", true));
  messages.on("line", line => {
    let status: unknown;
    try { status = JSON.parse(line).status; } catch { return; }
    if (status === "code_required" && !flow.challenge) {
      clearTimeout(flow.timer);
      const expiresAt = Date.now() + 10 * 60_000;
      flow.challenge = { status: "auchan_code_required", id: flow.id, expiresAt };
      flow.timer = setTimeout(() => finish("expired", true), expiresAt - Date.now());
      flow.notify(flow.challenge);
    } else if (status === "code_invalid" && flow.challenge && flow.reply) {
      flow.reply({ ...flow.challenge, error: "Auchan a refusé le code. Vérifie les six chiffres et réessaie." });
      flow.reply = undefined;
    } else if (status === "connected" || status === "failed" || status === "store_mismatch" || status === "expired") {
      finish(status);
    }
  });
  return first.promise;
}

export async function submitAuchanCode(id: string, code: string): Promise<Outcome | "checking"> {
  const flow = current;
  if (!flow?.challenge || flow.id !== id || flow.challenge.expiresAt <= Date.now()) return "expired";
  if (flow.reply) return "checking";
  const reply = Promise.withResolvers<Outcome>();
  flow.reply = reply.resolve;
  flow.child.stdin.write(code + "\n");
  return reply.promise;
}
