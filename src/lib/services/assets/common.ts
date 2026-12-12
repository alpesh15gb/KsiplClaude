// Shared helpers for the assets services: who may see what, lookups, dates, money.
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { ASSETS_TEAM, ASSETS_VIEW } from "@/lib/modules/assets";
import type { AssetPerson } from "@/shared/assets";

/** The client or a transaction. */
export type Db = Prisma.TransactionClient;

/** HR Admin: add, edit, issue, take back, retire, categories, fulfil requests. */
export const canManageAssets = (ctx: AppContext) => can(ctx.roles, "assets.manage");

/** MD and HR: the whole register, read-only for MD. */
export const canViewRegister = (ctx: AppContext) => canManageAssets(ctx) || can(ctx.roles, ASSETS_VIEW);

/** Supervisors: what their team holds. */
export const canSeeTeamAssets = (ctx: AppContext) => can(ctx.roles, ASSETS_TEAM) && ctx.actor.teamIds.size > 0;

/** May the actor see which assets this employee holds (and their history)? */
export function canSeeEmployeeAssets(ctx: AppContext, employeeId: string): boolean {
  if (canViewRegister(ctx)) return true;
  if (ctx.actor.employeeId === employeeId && can(ctx.roles, "assets.self")) return true;
  return can(ctx.roles, ASSETS_TEAM) && ctx.actor.teamIds.has(employeeId);
}

// ─── Dates ─────────────────────────────────────────────────────────────────

/** "2026-12-24" from a @db.Date value (stored as UTC midnight). */
export const dateKey = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null);

/** UTC-midnight Date for a "YYYY-MM-DD" key. */
export const fromKey = (k: string) => new Date(`${k}T00:00:00.000Z`);

/** Today's IST calendar date as "YYYY-MM-DD". */
export const todayIST = (now = new Date()) => new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "24 Dec 2026" from a date key or an instant (instants are shown in IST). */
export function fmtDate(v: string | Date | null | undefined): string {
  if (!v) return "—";
  const key = typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : todayIST(new Date(v));
  const [y, m, d] = key.split("-");
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** "24 Dec 2026, 3:05 pm" in IST. */
export function fmtDateTime(v: string | Date | null | undefined): string {
  if (!v) return "—";
  const ist = new Date(new Date(v).getTime() + 5.5 * 3600_000);
  const h = ist.getUTCHours();
  const mm = String(ist.getUTCMinutes()).padStart(2, "0");
  return `${fmtDate(ist.toISOString().slice(0, 10))}, ${h % 12 || 12}:${mm} ${h < 12 ? "am" : "pm"}`;
}

// ─── Money ─────────────────────────────────────────────────────────────────

/** "₹1,25,000" (or "₹1,25,000.50") from paise. */
export function fmtPaise(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "—";
  return `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: paise % 100 ? 2 : 0 }).format(paise / 100)}`;
}

/** "₹12.4 L" / "₹1.2 Cr" for summary cards. */
export function fmtPaiseShort(paise: number): string {
  const r = paise / 100;
  if (r >= 1e7) return `₹${(r / 1e7).toFixed(r >= 1e8 ? 0 : 1)} Cr`;
  if (r >= 1e5) return `₹${(r / 1e5).toFixed(r >= 1e6 ? 0 : 1)} L`;
  return fmtPaise(paise);
}

// ─── Lookups ───────────────────────────────────────────────────────────────

export async function people(tenantId: string, ids: (string | null | undefined)[], db: Db = prisma): Promise<Map<string, AssetPerson>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return new Map();
  const rows = await db.employee.findMany({
    where: { tenantId, id: { in: uniq } },
    select: { id: true, fullName: true, code: true, designation: { select: { name: true } } },
  });
  return new Map(rows.map((r) => [r.id, { id: r.id, name: r.fullName, code: r.code, designation: r.designation?.name ?? null }]));
}

export async function userNames(tenantId: string, ids: (string | null | undefined)[], db: Db = prisma): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return new Map();
  const rows = await db.user.findMany({ where: { tenantId, id: { in: uniq } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function branchNames(tenantId: string, ids: (string | null | undefined)[], db: Db = prisma): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return new Map();
  const rows = await db.branch.findMany({ where: { tenantId, id: { in: uniq } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

export const unknownPerson = (id: string): AssetPerson => ({ id, name: "Someone who has left", code: "", designation: null });

/** Lucide icon names a category may use (kept to ones the asset screens import). */
export const CATEGORY_ICONS = ["laptop", "smartphone", "sim", "car", "wrench", "hard-hat", "ruler", "monitor", "printer", "armchair", "box"] as const;
export type CategoryIcon = (typeof CATEGORY_ICONS)[number];
