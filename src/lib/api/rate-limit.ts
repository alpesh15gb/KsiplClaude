// Light in-memory fixed-window limiter for sign-in endpoints. Per server
// process only (fine for one instance; use Redis or the DB when scaling out).
// The auth service has its own DB-backed limits (account lock after 5 wrong
// passwords, 3 OTPs per number per 10 minutes); this one stops floods per IP.
import "server-only";
import { ApiError } from "./http";

type Bucket = { count: number; resetAt: number };
const g = globalThis as unknown as { __hrmsApiRate?: Map<string, Bucket> };
const buckets = (g.__hrmsApiRate ??= new Map<string, Bucket>());

function sweep(now: number) {
  if (buckets.size < 5000) return;
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}

/** Counts one hit; returns seconds to wait when over the limit, else 0. */
export function hit(key: string, limit: number, windowMs: number): number {
  const now = Date.now();
  sweep(now);
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return 0;
  }
  b.count++;
  return b.count > limit ? Math.ceil((b.resetAt - now) / 1000) : 0;
}

function waitText(seconds: number) {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  const m = Math.ceil(seconds / 60);
  return m === 1 ? "a minute" : `${m} minutes`;
}

/** Throws 429 if any of the rules is over its limit. All rules are counted. */
export function enforce(rules: { key: string; limit: number; windowMs: number }[]) {
  const waits = rules.map((r) => hit(r.key, r.limit, r.windowMs));
  const wait = Math.max(...waits);
  if (wait > 0) {
    throw new ApiError(
      429,
      "rate_limited",
      `Too many attempts. Wait ${waitText(wait)} and try again.`,
      undefined,
      { "Retry-After": String(wait) },
    );
  }
}

export const MINUTE = 60_000;
