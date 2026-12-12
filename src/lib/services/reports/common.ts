// Company-wide reports: who may see which report, the common filter bar, and the
// people a report covers. Scope is enforced here on the server (spec §11.3):
// reports.all sees the company, reports.team only ctx.actor.teamIds, and the
// payroll report follows the payroll module's own salary-visibility rules.
import "server-only";
import type { Gender, EmployeeStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { fail, NO_ACCESS } from "@/lib/services/org-common";
import { canSeeCompanyPay, payrollAccess, SALARY_HIDDEN } from "@/lib/services/payroll/common";
import type { FilterOptions, ReportDef, ReportFilters } from "./types";

// ─── Access ────────────────────────────────────────────────────────────────

export type ReportAccess = {
  /** Rows the person may see in people reports. */
  scope: "all" | "team" | null;
  /**
   * Payroll report: "full" = totals and per-person rows, "totals" = company totals only
   * (the auditor: read-only registers, never individual pay), null = no payroll report.
   */
  payroll: "full" | "totals" | null;
  /** Why the payroll report is closed, in plain words (null when open). */
  payrollBlocked: string | null;
};

export function reportAccess(ctx: AppContext): ReportAccess {
  const scope = can(ctx.roles, "reports.all") ? "all" : can(ctx.roles, "reports.team") ? "team" : null;
  const pa = payrollAccess(ctx);
  let payroll: ReportAccess["payroll"] = null;
  let payrollBlocked: string | null = null;
  if (!can(ctx.roles, "reports.payroll")) payrollBlocked = "The salary register is for the MD, HR and payroll. Ask HR Admin if you need it.";
  else if (pa.salaryHidden) payrollBlocked = SALARY_HIDDEN;
  else if (!canSeeCompanyPay(pa)) payrollBlocked = "You don't have access to company payroll. Ask HR Admin if you need it.";
  else {
    // Read-only auditors get totals; anyone who also runs, views or approves payroll gets the register.
    const auditorOnly = ctx.roles.includes("AUDITOR") && !ctx.roles.some((r) => r === "MD" || r === "HR_ADMIN" || r === "PAYROLL_ADMIN");
    payroll = auditorOnly ? "totals" : "full";
  }
  return { scope, payroll, payrollBlocked };
}

/** Can this person open the report at all? */
export function canOpenReport(a: ReportAccess, def: ReportDef): boolean {
  return def.needsPayroll ? a.payroll !== null : a.scope !== null;
}

/** Failure for a report the person can't open (403 with the reason). */
export function reportDenied(a: ReportAccess, def: ReportDef) {
  return fail(403, def.needsPayroll ? (a.payrollBlocked ?? NO_ACCESS) : NO_ACCESS);
}

// ─── Dates ─────────────────────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Today in IST as YYYY-MM-DD. */
export function istToday(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}
export const dbDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
export const isoOf = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export function addDaysIso(iso: string, n: number): string {
  return new Date(dbDate(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);
}
export function monthEndIso(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
export function addMonthsIso(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
/** "10 Dec 2026". */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTHS[m - 1]} ${y}`;
}
/** "December 2026". */
export function fmtMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS_LONG[m - 1]} ${y}`;
}
export function fmtRange(from: string, to: string): string {
  return from === to ? fmtDate(from) : `${fmtDate(from)} to ${fmtDate(to)}`;
}

// ─── Numbers ───────────────────────────────────────────────────────────────

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const num1 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });

export const fmtCount = (n: number) => inr.format(n);
export const fmtDays = (n: number) => num1.format(Math.round(n * 10) / 10);
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

/** ₹38.42 L / ₹1.20 Cr / ₹45,000 for tiles. */
export function rupeesShort(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return `${n < 0 ? "-" : ""}₹${inr.format(a)}`;
}

// ─── Filters ───────────────────────────────────────────────────────────────

export type SearchParams = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
const id = (v: string | undefined) => (v && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : undefined);

/** Common filter bar from the query string, with safe defaults (this month in IST). */
export function parseFilters(sp: SearchParams, def: ReportDef, now = new Date()): ReportFilters {
  const today = istToday(now);
  const monthRaw = one(sp.month);
  const month = monthRaw && ISO_MONTH.test(monthRaw) ? monthRaw : today.slice(0, 7);
  let from = one(sp.from);
  let to = one(sp.to);
  if (!from || !ISO_DATE.test(from)) from = `${today.slice(0, 7)}-01`;
  if (!to || !ISO_DATE.test(to)) to = today;
  if (from > to) [from, to] = [to, from];
  // A report covers at most about two years, so a typo can't ask for decades.
  if (dbDate(to).getTime() - dbDate(from).getTime() > 731 * 86_400_000) from = addDaysIso(to, -731);
  const status = one(sp.status);
  return {
    from,
    to,
    month,
    monthGiven: !!monthRaw && ISO_MONTH.test(monthRaw),
    legalEntityId: id(one(sp.entity)),
    branchId: id(one(sp.branch)),
    departmentId: id(one(sp.dept)),
    employmentTypeId: id(one(sp.type)),
    status: def.statuses?.some((s) => s.value === status) ? status : def.statuses?.[0]?.value,
  };
}

/** The same filters back as a query string (for export links and "Clear"). */
export function filtersToQuery(f: ReportFilters, def: ReportDef, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams();
  if (def.period === "month") {
    if (f.monthGiven) q.set("month", f.month);
  } else {
    q.set("from", f.from);
    q.set("to", f.to);
  }
  if (f.legalEntityId) q.set("entity", f.legalEntityId);
  if (f.branchId) q.set("branch", f.branchId);
  if (f.departmentId) q.set("dept", f.departmentId);
  if (f.employmentTypeId) q.set("type", f.employmentTypeId);
  if (f.status && def.statuses && f.status !== def.statuses[0].value) q.set("status", f.status);
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Choices for the filter bar. A supervisor only sees the branches and departments their team is in. */
export async function filterOptions(ctx: AppContext, a: ReportAccess): Promise<FilterOptions> {
  const T = ctx.tenant.id;
  const team = a.scope === "team" ? [...ctx.actor.teamIds] : null;
  const used = team
    ? await prisma.employee.findMany({ where: { tenantId: T, id: { in: team } }, select: { legalEntityId: true, branchId: true, departmentId: true, employmentTypeId: true } })
    : null;
  const pick = <K extends "legalEntityId" | "branchId" | "departmentId" | "employmentTypeId">(k: K) =>
    used ? { id: { in: [...new Set(used.map((u) => u[k]).filter((x): x is string => !!x))] } } : {};
  const [entities, branches, departments, types] = await Promise.all([
    prisma.legalEntity.findMany({ where: { tenantId: T, ...pick("legalEntityId") }, select: { id: true, name: true, tradeName: true }, orderBy: { name: "asc" } }),
    prisma.branch.findMany({ where: { tenantId: T, ...pick("branchId") }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ where: { tenantId: T, ...pick("departmentId") }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.employmentType.findMany({ where: { tenantId: T, ...pick("employmentTypeId") }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return {
    legalEntities: entities.map((e) => ({ value: e.id, label: e.tradeName || e.name })),
    branches: branches.map((b) => ({ value: b.id, label: b.name })),
    departments: departments.map((d) => ({ value: d.id, label: d.name })),
    employmentTypes: types.map((t) => ({ value: t.id, label: t.name })),
  };
}

/** Filters in words: ["Branch: Pune HO", "Department: QS"]. */
export function describeFilters(f: ReportFilters, o: FilterOptions, def: ReportDef): string[] {
  const label = (list: { value: string; label: string }[], v?: string) => (v ? (list.find((x) => x.value === v)?.label ?? "Unknown") : null);
  const out: string[] = [];
  const e = label(o.legalEntities, f.legalEntityId);
  const b = label(o.branches, f.branchId);
  const d = label(o.departments, f.departmentId);
  const t = label(o.employmentTypes, f.employmentTypeId);
  if (e) out.push(`Legal entity: ${e}`);
  if (b) out.push(`Branch: ${b}`);
  if (d) out.push(`Department: ${d} (with sub-departments)`);
  if (t) out.push(`Employment type: ${t}`);
  if (def.statuses && f.status) out.push(`Show: ${def.statuses.find((s) => s.value === f.status)?.label ?? f.status}`);
  return out;
}

// ─── People in scope ───────────────────────────────────────────────────────

export type Person = {
  id: string;
  code: string;
  name: string;
  gender: Gender | null;
  status: EmployeeStatus;
  joined: string | null;
  exited: string | null;
  legalEntity: string | null;
  branch: string | null;
  stateCode: string | null;
  department: string | null;
  designation: string | null;
  designationLevel: number | null;
  employmentType: string | null;
  managerId: string | null;
};

const PERSON_SELECT = {
  id: true,
  code: true,
  fullName: true,
  gender: true,
  status: true,
  dateOfJoining: true,
  dateOfExit: true,
  reportingManagerId: true,
  legalEntity: { select: { name: true, tradeName: true } },
  branch: { select: { name: true, stateCode: true } },
  department: { select: { name: true } },
  designation: { select: { name: true, level: true } },
  employmentType: { select: { name: true } },
} satisfies Prisma.EmployeeSelect;

/** The department and every department under it. */
async function departmentTree(tenantId: string, rootId: string): Promise<string[]> {
  const all = await prisma.department.findMany({ where: { tenantId }, select: { id: true, parentId: true } });
  const out = new Set([rootId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of all) {
      if (d.parentId && out.has(d.parentId) && !out.has(d.id)) {
        out.add(d.id);
        grew = true;
      }
    }
  }
  return [...out];
}

/**
 * Everyone the report may show: the person's scope (company or team), the filter bar,
 * and, when `between` is given, only people employed at some point in that window
 * (joined by its end, not left before its start). Drafts never count.
 */
export async function peopleInScope(ctx: AppContext, a: ReportAccess, f: ReportFilters, between?: { from: string; to: string }): Promise<Person[]> {
  if (!a.scope) return [];
  const T = ctx.tenant.id;
  if (a.scope === "team" && ctx.actor.teamIds.size === 0) return [];
  const depts = f.departmentId ? await departmentTree(T, f.departmentId) : null;
  const and: Prisma.EmployeeWhereInput[] = [];
  if (between) {
    and.push({ OR: [{ dateOfJoining: null }, { dateOfJoining: { lte: dbDate(between.to) } }] });
    and.push({ OR: [{ dateOfExit: null }, { dateOfExit: { gte: dbDate(between.from) } }] });
  }
  const rows = await prisma.employee.findMany({
    where: {
      tenantId: T,
      status: { not: "DRAFT" },
      ...(a.scope === "team" ? { id: { in: [...ctx.actor.teamIds] } } : {}),
      ...(f.legalEntityId ? { legalEntityId: f.legalEntityId } : {}),
      ...(f.branchId ? { branchId: f.branchId } : {}),
      ...(depts ? { departmentId: { in: depts } } : {}),
      ...(f.employmentTypeId ? { employmentTypeId: f.employmentTypeId } : {}),
      ...(and.length ? { AND: and } : {}),
    },
    select: PERSON_SELECT,
    orderBy: [{ fullName: "asc" }],
  });
  return rows.map((e) => ({
    id: e.id,
    code: e.code,
    name: e.fullName,
    gender: e.gender,
    status: e.status,
    joined: isoOf(e.dateOfJoining),
    exited: isoOf(e.dateOfExit),
    legalEntity: e.legalEntity ? e.legalEntity.tradeName || e.legalEntity.name : null,
    branch: e.branch?.name ?? null,
    stateCode: e.branch?.stateCode ?? null,
    department: e.department?.name ?? null,
    designation: e.designation?.name ?? null,
    designationLevel: e.designation?.level ?? null,
    employmentType: e.employmentType?.name ?? null,
    managerId: e.reportingManagerId,
  }));
}

export function scopeLabel(a: ReportAccess, people: number): string {
  const n = `${fmtCount(people)} ${people === 1 ? "person" : "people"}`;
  return a.scope === "all" ? `Whole company · ${n}` : `Your team · ${n}`;
}
