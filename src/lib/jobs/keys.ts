// Who may call the scheduled-jobs tick: the secret from the environment, or the
// per-process key the built-in scheduler makes when it starts. No server-only
// import here, because instrumentation.ts uses it too.
import { randomBytes, timingSafeEqual } from "node:crypto";

const G = globalThis as typeof globalThis & { __hrmsJobsKey?: string };

/** The secret an outside scheduler (cron, systemd timer) sends as a Bearer token. */
export function configuredJobsSecret(): string | null {
  // CRON_SECRET is what Vercel Cron sends, so on Vercel one variable is enough.
  const s = process.env.JOBS_SECRET || process.env.ATTENDANCE_JOBS_SECRET || process.env.CRON_SECRET || "";
  return s.length >= 24 ? s : null;
}

/** The built-in scheduler's own key, made once per server process. */
export function internalJobsKey(): string {
  if (!G.__hrmsJobsKey) G.__hrmsJobsKey = randomBytes(32).toString("hex");
  return G.__hrmsJobsKey;
}

function same(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function jobsCallAllowed(authorization: string | null): boolean {
  const got = authorization?.replace(/^Bearer\s+/i, "") ?? "";
  if (!got) return false;
  const secret = configuredJobsSecret();
  if (secret && same(got, secret)) return true;
  return !!G.__hrmsJobsKey && same(got, G.__hrmsJobsKey);
}
