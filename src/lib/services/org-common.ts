// Shared helpers for the Organization / master-data services (spec §4.2, §4.3).
// Service functions take `(ctx, input)`, check permissions, scope every query
// to ctx.tenant.id, validate with zod and write an audit entry. They return a
// plain Result object so server actions and a JSON API can both use them.
import { z } from "zod";
import { Prisma, type EmployeeStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { can, type Permission } from "@/lib/rbac";
import type { AppContext } from "@/lib/auth/session";

export type FieldErrors = Record<string, string[]>;

export type Result<T = undefined> =
  | { ok: true; data: T; message?: string }
  | { ok: false; status: 400 | 403 | 404 | 409; error: string; fieldErrors?: FieldErrors };

export function ok<T>(data: T, message?: string): Result<T> {
  return { ok: true, data, message };
}

export function fail(status: 400 | 403 | 404 | 409, error: string, fieldErrors?: FieldErrors): { ok: false; status: 400 | 403 | 404 | 409; error: string; fieldErrors?: FieldErrors } {
  return { ok: false, status, error, fieldErrors };
}

export const NO_ACCESS = "You don't have access to do this. Ask HR Admin if you need it.";
export const NOT_FOUND = "We couldn't find that record. It may have been removed; refresh and try again.";

/** Returns a failure when the actor lacks the permission, otherwise null. */
export function denied(ctx: AppContext, perm: Permission | Permission[]) {
  const okay = Array.isArray(perm) ? perm.some((p) => can(ctx.roles, p)) : can(ctx.roles, perm);
  return okay ? null : fail(403, NO_ACCESS);
}

/** Employees who count towards headcount and pickers. */
export const ACTIVE_STATUSES: EmployeeStatus[] = ["ACTIVE", "ON_NOTICE", "INVITED"];

/** Zod parse to Result. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): { ok: true; data: z.output<S> } | ReturnType<typeof fail> {
  const r = schema.safeParse(input ?? {});
  if (r.success) return { ok: true, data: r.data };
  const fieldErrors = z.flattenError(r.error).fieldErrors as FieldErrors;
  const first = Object.values(fieldErrors).flat()[0] ?? r.error.issues[0]?.message ?? "Some details need fixing.";
  return fail(400, Object.keys(fieldErrors).length > 1 ? "Some details need fixing. Check the highlighted fields." : first, fieldErrors);
}

// ─── Zod building blocks (accept both form strings and JSON values) ────────

const trimOrNull = (v: unknown) => {
  if (v === undefined || v === null) return null;
  if (typeof v === "string") {
    const t = v.trim();
    return t === "" ? null : t;
  }
  return v;
};

export const zReq = (label: string, max = 120) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : v),
    z.string({ error: `Enter ${label}` }).min(1, `Enter ${label}`).max(max, `${capital(label)} can be up to ${max} characters`),
  );

export const zOpt = (max = 200) => z.preprocess(trimOrNull, z.string().max(max, `Can be up to ${max} characters`).nullable());

/** Optional, upper-cased, format-checked identifier (PAN, TAN, GSTIN…). */
export const zOptId = (pattern: RegExp, message: string) =>
  z.preprocess((v) => {
    const t = trimOrNull(v);
    return typeof t === "string" ? t.toUpperCase().replace(/\s+/g, "") : t;
  }, z.string().regex(pattern, message).nullable());

/** Code: upper-case letters, digits, dash, underscore, slash. */
const codeBase = z
  .string()
  .max(20, "Code can be up to 20 characters")
  .regex(/^[A-Z0-9][A-Z0-9\-_/]*$/, "Use letters, numbers and - _ / only");
const upperOrNull = (v: unknown) => {
  const t = trimOrNull(v);
  return typeof t === "string" ? t.toUpperCase() : t;
};

export const zCode = (label = "a code") => z.preprocess(upperOrNull, z.string({ error: `Enter ${label}` }).pipe(codeBase));

export const zOptCode = () => z.preprocess(upperOrNull, codeBase.nullable());

export const zInt = (label: string, min: number, max: number) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
    z
      .number({ error: `Enter ${label}` })
      .int(`${capital(label)} must be a whole number`)
      .min(min, `${capital(label)} must be between ${min} and ${max}`)
      .max(max, `${capital(label)} must be between ${min} and ${max}`),
  );

export const zOptInt = (label: string, min: number, max: number) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
    z
      .number()
      .int(`${capital(label)} must be a whole number`)
      .min(min, `${capital(label)} must be between ${min} and ${max}`)
      .max(max, `${capital(label)} must be between ${min} and ${max}`)
      .nullable(),
  );

export const zOptNum = (label: string, min: number, max: number) =>
  z.preprocess(
    (v) => {
      if (v === null || v === undefined) return null;
      const t = typeof v === "string" ? v.replace(/[₹,\s]/g, "") : v;
      return t === "" ? null : Number(t);
    },
    z
      .number({ error: `${capital(label)} must be a number` })
      .min(min, `${capital(label)} must be between ${min} and ${max}`)
      .max(max, `${capital(label)} must be between ${min} and ${max}`)
      .nullable(),
  );

export const zBool = z.preprocess((v) => v === true || v === "on" || v === "true" || v === "1" || v === 1, z.boolean());

export const zIntList = z.preprocess(
  (v) => (v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v]).map((x) => Number(x)),
  z.array(z.number().int()),
);

export const zOptDate = (label = "date") =>
  z.preprocess((v) => {
    const t = trimOrNull(v);
    if (t === null) return null;
    if (t instanceof Date) return t;
    if (typeof t === "string" && /^\d{4}-\d{2}-\d{2}/.test(t)) return new Date(t.slice(0, 10) + "T00:00:00.000Z");
    return t;
  }, z.date({ error: `Enter a valid ${label}` }).nullable());

export const zRefId = z.preprocess(trimOrNull, z.string().max(40).nullable());

function capital(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ─── Indian statutory formats not in constants/india.ts ────────────────────

export const ORG_PATTERNS = {
  /** EPFO establishment code: region (2) + office (3) + 7 digits + 3-digit extension. */
  pfCode: /^[A-Z]{2}[A-Z]{3}[0-9]{7}[0-9]{3}$/,
  /** ESIC employer code: 17 digits. */
  esicEmployer: /^[0-9]{17}$/,
  /** Corporate Identification Number (21 chars) or LLPIN (AAA-9999). */
  cin: /^([LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}|[A-Z]{3}-?[0-9]{4})$/,
};

// ─── Errors from Prisma → friendly messages ─────────────────────────────────

export function prismaFailure(e: unknown, what: string) {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2002") {
      const target = String((e.meta as { target?: string[] | string } | undefined)?.target ?? "");
      const field = target.includes("code") ? "code" : target.includes("name") ? "name" : undefined;
      return fail(409, `Another ${what} already uses this ${field ?? "value"}.`, field ? { [field]: [`Already in use. Pick another ${field}.`] } : undefined);
    }
    if (e.code === "P2003") return fail(409, `This ${what} is used by other records, so it can't be deleted. Deactivate it instead.`);
    if (e.code === "P2025") return fail(404, NOT_FOUND);
  }
  throw e;
}

// ─── Audit (safe outside a request, e.g. scripts and jobs) ──────────────────

export async function writeAudit(
  ctx: AppContext,
  action: string,
  entityType: string,
  entityId: string | null,
  change?: { before?: unknown; after?: unknown; reason?: string },
) {
  const j = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x))));
  const safe = change ? { before: j(change.before), after: j(change.after), reason: change.reason } : undefined;
  let inRequest = true;
  try {
    const { headers } = await import("next/headers");
    await headers();
  } catch {
    inRequest = false;
  }
  if (inRequest) {
    const { audit } = await import("@/lib/auth/session");
    await audit(ctx, action, entityType, entityId, safe);
  } else {
    // No request scope (script or background job): write directly.
    await prisma.auditLog.create({
      data: {
        tenantId: ctx.tenant.id,
        userId: ctx.user.id,
        action,
        entityType,
        entityId,
        beforeJson: safe?.before,
        afterJson: safe?.after,
        reason: safe?.reason,
        channel: "JOB",
      },
    });
  }
}

/** Only the keys that changed, for compact before/after audit values. */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    const x = before[k];
    const y = after[k];
    const same = x instanceof Date && y instanceof Date ? x.getTime() === y.getTime() : stringify(x) === stringify(y);
    if (!same) {
      b[k] = x;
      a[k] = y;
    }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}

function stringify(v: unknown) {
  return JSON.stringify(v ?? null, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
}
