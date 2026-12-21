// Minimum wage check: compares each person's wages (basic + DA, the WAGE components)
// with the rate the company has entered for their state, zone and skill. Rates are
// kept by the company because states revise VDA (usually 1 April and 1 October) and
// the figures differ by zone and scheduled employment.
import "server-only";
import { z } from "zod";
import type { ContractSkill, MinimumWageRate } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { fail, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import { stateName } from "@/lib/constants/india";
import { writeWorkbook, type WCell } from "@/lib/excel/workbook";
import { canSeeCompanyPay, isoDate, MONTH_RE, monthEnd, monthLabel, monthStart, noCompanyAccess, payrollAccess, payrollEmployees, salariesForMonth } from "./common";

export const SKILLS: ContractSkill[] = ["UNSKILLED", "SEMI_SKILLED", "SKILLED", "HIGHLY_SKILLED"];
export const SKILL_NAME: Record<ContractSkill, string> = {
  UNSKILLED: "Unskilled",
  SEMI_SKILLED: "Semi-skilled",
  SKILLED: "Skilled",
  HIGHLY_SKILLED: "Highly skilled",
};

/** Notifications give a monthly rate for 26 working days. */
export const DAYS_PER_MONTH = 26;

export type RateLike = Pick<MinimumWageRate, "stateCode" | "zone" | "skill" | "monthlyPaise" | "dailyPaise" | "effectiveFrom">;

export type RatePick = { monthly: bigint; daily: bigint; zone: string; effectiveFrom: Date; note: string | null };

export function dailyOf(r: Pick<RateLike, "monthlyPaise" | "dailyPaise">): bigint {
  if (r.dailyPaise != null) return r.dailyPaise;
  return (r.monthlyPaise + BigInt(DAYS_PER_MONTH) - BigInt(1)) / BigInt(DAYS_PER_MONTH);
}

/**
 * The rate that applies on a date. A zone's own rate wins; then a whole-state rate.
 * When the state only has zone rates and the branch has no zone, the highest zone is
 * used so a shortfall is never missed.
 */
export function pickRate(rates: RateLike[], stateCode: string, zone: string | null, skill: ContractSkill, on: Date): RatePick | null {
  const live = rates.filter((r) => r.stateCode === stateCode && r.skill === skill && r.effectiveFrom.getTime() <= on.getTime());
  if (!live.length) return null;
  // Latest rate per zone.
  const byZone = new Map<string, RateLike>();
  for (const r of live) {
    const cur = byZone.get(r.zone);
    if (!cur || cur.effectiveFrom.getTime() < r.effectiveFrom.getTime()) byZone.set(r.zone, r);
  }
  const make = (r: RateLike, note: string | null): RatePick => ({ monthly: r.monthlyPaise, daily: dailyOf(r), zone: r.zone, effectiveFrom: r.effectiveFrom, note });
  const z = (zone ?? "").trim();
  if (z && byZone.has(z)) return make(byZone.get(z)!, null);
  if (byZone.has("")) return make(byZone.get("")!, z ? `No rate for zone ${z}, so the state rate is used` : null);
  let top: RateLike | null = null;
  for (const r of byZone.values()) if (!top || r.monthlyPaise > top.monthlyPaise) top = r;
  return make(top!, z ? `No rate for zone ${z}, so the highest zone (${top!.zone}) is used` : `Branch has no zone, so the highest zone (${top!.zone}) is used`);
}

/** The last 1 April or 1 October on or before the date, when most states revise VDA. */
export function lastRevisionDate(today: Date): Date {
  const y = today.getUTCFullYear();
  const oct = Date.UTC(y, 9, 1), apr = Date.UTC(y, 3, 1);
  const t = today.getTime();
  if (t >= oct) return new Date(oct);
  if (t >= apr) return new Date(apr);
  return new Date(Date.UTC(y - 1, 9, 1));
}

/** States whose newest rate starts before the last revision date. */
export function staleStates(rates: RateLike[], states: string[], today: Date): { stateCode: string; latest: Date }[] {
  const cut = lastRevisionDate(today).getTime();
  const out: { stateCode: string; latest: Date }[] = [];
  for (const s of states) {
    const mine = rates.filter((r) => r.stateCode === s && r.effectiveFrom.getTime() <= today.getTime());
    if (!mine.length) continue;
    const latest = mine.reduce((a, r) => (r.effectiveFrom > a ? r.effectiveFrom : a), mine[0].effectiveFrom);
    if (latest.getTime() < cut) out.push({ stateCode: s, latest });
  }
  return out;
}

export type CheckStatus = "BELOW" | "OK" | "NO_SKILL" | "NO_RATE" | "NO_STATE" | "NO_SALARY" | "EXEMPT";

export const STATUS_TEXT: Record<CheckStatus, string> = {
  BELOW: "Below minimum",
  OK: "Meets minimum",
  NO_SKILL: "Skill not set",
  NO_RATE: "No rate entered",
  NO_STATE: "No branch or site",
  NO_SALARY: "No salary",
  EXEMPT: "Not covered",
};

export type EmployeeCheck = {
  employeeId: string;
  code: string;
  name: string;
  designation: string | null;
  branch: string | null;
  stateCode: string | null;
  zone: string | null;
  skill: ContractSkill | null;
  skillFrom: "employee" | "designation" | null;
  wages: bigint | null;
  minimum: bigint | null;
  shortfall: bigint;
  status: CheckStatus;
  note: string | null;
};

export type WorkerCheck = {
  workerId: string;
  code: string;
  name: string;
  contractorId: string;
  contractor: string;
  site: string | null;
  stateCode: string | null;
  skill: ContractSkill;
  dailyWage: bigint;
  dailyMinimum: bigint | null;
  shortfall: bigint;
  status: CheckStatus;
  note: string | null;
};

export type MinimumWageCheck = {
  month: string;
  monthLabel: string;
  asOn: string;
  employees: EmployeeCheck[];
  workers: WorkerCheck[];
  counts: { below: number; ok: number; unknown: number; exempt: number };
  stale: { stateCode: string; state: string; latest: string }[];
  rateCount: number;
  canManage: boolean;
};

const EXEMPT_TYPE = /apprentice|intern|stipend/i;

/** Runs the check for a month; the rates are those in force on the last day of the month. */
export async function computeMinimumWage(tenantId: string, month: string, today = new Date()): Promise<Omit<MinimumWageCheck, "canManage">> {
  const on = monthEnd(month);
  const start = monthStart(month);
  const [emps, salaries, rates, maps, zones, wageComps, workers] = await Promise.all([
    payrollEmployees(tenantId, month),
    salariesForMonth(tenantId, month),
    prisma.minimumWageRate.findMany({ where: { tenantId } }),
    prisma.minimumWageSkillMap.findMany({ where: { tenantId } }),
    prisma.minimumWageBranchZone.findMany({ where: { tenantId } }),
    prisma.payrollComponent.findMany({ where: { tenantId, kind: "EARNING", labourCodeClass: "WAGE" }, select: { code: true } }),
    prisma.contractWorker.findMany({
      where: { tenantId, startDate: { lte: on }, OR: [{ endDate: null }, { endDate: { gte: start } }], NOT: { status: "LEFT", endDate: null } },
      select: { id: true, code: true, fullName: true, skill: true, dailyWagePaise: true, projectId: true, contractorId: true, contractor: { select: { name: true } } },
      orderBy: { code: "asc" },
    }),
  ]);
  const ids = emps.map((e) => e.id);
  const extra = ids.length
    ? await prisma.employee.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, branchId: true, designationId: true, employmentType: { select: { name: true } } } })
    : [];
  const extraBy = new Map(extra.map((x) => [x.id, x]));
  const wageCodes = new Set(wageComps.map((c) => c.code));
  const empSkill = new Map(maps.filter((m) => m.kind === "EMPLOYEE").map((m) => [m.refId, m.skill]));
  const desigSkill = new Map(maps.filter((m) => m.kind === "DESIGNATION").map((m) => [m.refId, m.skill]));
  const zoneBy = new Map(zones.map((z) => [z.branchId, z.zone]));
  const statesUsed = new Set<string>();

  const employees: EmployeeCheck[] = emps.map((e) => {
    const x = extraBy.get(e.id);
    const stateCode = e.branch?.stateCode ?? null;
    const zone = x?.branchId ? zoneBy.get(x.branchId) ?? null : null;
    const own = empSkill.get(e.id);
    const viaDesig = x?.designationId ? desigSkill.get(x.designationId) : undefined;
    const skill = own ?? viaDesig ?? null;
    const rows = salaries.get(e.id) ?? [];
    const current = rows.length ? rows[rows.length - 1] : null;
    const wages = current ? current.lines.filter((l) => wageCodes.has(l.componentCode)).reduce((a, l) => a + l.monthlyPaise, BigInt(0)) : null;
    const base: EmployeeCheck = {
      employeeId: e.id, code: e.code, name: e.fullName, designation: e.designation?.name ?? null, branch: e.branch?.name ?? null,
      stateCode, zone, skill, skillFrom: own ? "employee" : viaDesig ? "designation" : null, wages, minimum: null, shortfall: BigInt(0), status: "OK", note: null,
    };
    if (stateCode) statesUsed.add(stateCode);
    if (x?.employmentType && EXEMPT_TYPE.test(x.employmentType.name)) return { ...base, status: "EXEMPT", note: `${x.employmentType.name} is paid a stipend, not wages` };
    if (!current || wages == null) return { ...base, status: "NO_SALARY" };
    if (!stateCode) return { ...base, status: "NO_STATE" };
    if (!skill) return { ...base, status: "NO_SKILL" };
    const rate = pickRate(rates, stateCode, zone, skill, on);
    if (!rate) return { ...base, status: "NO_RATE", note: `No ${SKILL_NAME[skill].toLowerCase()} rate for ${stateName(stateCode)}` };
    const short = rate.monthly - wages;
    return { ...base, minimum: rate.monthly, shortfall: short > BigInt(0) ? short : BigInt(0), status: short > BigInt(0) ? "BELOW" : "OK", note: rate.note };
  });

  const projectIds = [...new Set(workers.map((w) => w.projectId).filter((p): p is string => !!p))];
  const projects = projectIds.length
    ? await prisma.project.findMany({ where: { tenantId, id: { in: projectIds } }, select: { id: true, name: true, branchId: true, branch: { select: { stateCode: true } } } })
    : [];
  const projBy = new Map(projects.map((p) => [p.id, p]));
  const workerRows: WorkerCheck[] = workers.map((w) => {
    const p = w.projectId ? projBy.get(w.projectId) : undefined;
    const stateCode = p?.branch?.stateCode ?? null;
    const base: WorkerCheck = {
      workerId: w.id, code: w.code, name: w.fullName, contractorId: w.contractorId, contractor: w.contractor.name, site: p?.name ?? null,
      stateCode, skill: w.skill, dailyWage: w.dailyWagePaise, dailyMinimum: null, shortfall: BigInt(0), status: "OK", note: null,
    };
    if (stateCode) statesUsed.add(stateCode);
    if (!stateCode) return { ...base, status: "NO_STATE", note: p ? "The site has no branch, so its state is unknown" : "No site set" };
    const rate = pickRate(rates, stateCode, p?.branchId ? zoneBy.get(p.branchId) ?? null : null, w.skill, on);
    if (!rate) return { ...base, status: "NO_RATE", note: `No ${SKILL_NAME[w.skill].toLowerCase()} rate for ${stateName(stateCode)}` };
    const short = rate.daily - w.dailyWagePaise;
    return { ...base, dailyMinimum: rate.daily, shortfall: short > BigInt(0) ? short : BigInt(0), status: short > BigInt(0) ? "BELOW" : "OK", note: rate.note };
  });

  const all = [...employees.map((e) => e.status), ...workerRows.map((w) => w.status)];
  const order: Record<CheckStatus, number> = { BELOW: 0, NO_RATE: 1, NO_SKILL: 2, NO_STATE: 3, NO_SALARY: 4, OK: 5, EXEMPT: 6 };
  employees.sort((a, b) => order[a.status] - order[b.status] || Number(b.shortfall - a.shortfall) || a.code.localeCompare(b.code));
  workerRows.sort((a, b) => order[a.status] - order[b.status] || Number(b.shortfall - a.shortfall) || a.code.localeCompare(b.code));
  const ref = today.getTime() < on.getTime() ? today : on;
  return {
    month,
    monthLabel: monthLabel(month, true),
    asOn: isoDate(on)!,
    employees,
    workers: workerRows,
    counts: {
      below: all.filter((s) => s === "BELOW").length,
      ok: all.filter((s) => s === "OK").length,
      unknown: all.filter((s) => s === "NO_RATE" || s === "NO_SKILL" || s === "NO_STATE").length,
      exempt: all.filter((s) => s === "EXEMPT").length,
    },
    stale: staleStates(rates, [...statesUsed], ref).map((s) => ({ stateCode: s.stateCode, state: stateName(s.stateCode), latest: isoDate(s.latest)! })),
    rateCount: rates.length,
  };
}

export async function minimumWageCheck(ctx: AppContext, month: string): Promise<Result<MinimumWageCheck>> {
  const a = payrollAccess(ctx);
  if (!canSeeCompanyPay(a)) return noCompanyAccess(ctx);
  if (!MONTH_RE.test(month)) return fail(400, "Pick a month");
  const r = await computeMinimumWage(ctx.tenant.id, month);
  return ok({ ...r, canManage: a.run });
}

/** How many people are paid below the minimum in a month (0 when no rates are entered). */
export async function minimumWageBelowCount(tenantId: string, month: string): Promise<number> {
  const any = await prisma.minimumWageRate.count({ where: { tenantId } });
  if (!any) return 0;
  return (await computeMinimumWage(tenantId, month)).counts.below;
}

// ─── Rates and mappings ───────────────────────────────────────────────────

export type RateRow = { id: string; stateCode: string; state: string; zone: string; skill: ContractSkill; monthly: bigint; daily: bigint; dailyEntered: boolean; effectiveFrom: string; source: string | null };

export async function listRates(ctx: AppContext): Promise<Result<RateRow[]>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const rows = await prisma.minimumWageRate.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: [{ stateCode: "asc" }, { zone: "asc" }, { effectiveFrom: "desc" }, { skill: "asc" }] });
  return ok(rows.map((r) => ({
    id: r.id, stateCode: r.stateCode, state: stateName(r.stateCode), zone: r.zone, skill: r.skill, monthly: r.monthlyPaise, daily: dailyOf(r),
    dailyEntered: r.dailyPaise != null, effectiveFrom: isoDate(r.effectiveFrom)!, source: r.source,
  })));
}

const rupeesToPaise = (v: string | number) => BigInt(Math.round(Number(v) * 100));
const money = z.union([z.string(), z.number()]).transform((v) => String(v).trim()).refine((v) => v === "" || (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0), "Enter an amount in rupees");

const rateSchema = z.object({
  id: z.string().optional(),
  stateCode: z.string().trim().min(2, "Pick a state").max(4),
  zone: z.string().trim().max(40).optional().default(""),
  skill: z.enum(["UNSKILLED", "SEMI_SKILLED", "SKILLED", "HIGHLY_SKILLED"]),
  monthly: money.refine((v) => v !== "", "Enter the monthly rate"),
  daily: money.optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date the rate starts"),
  source: z.string().trim().max(200).optional(),
});

function manage(ctx: AppContext) {
  return payrollAccess(ctx).run ? null : fail(403, "Only HR Admin or the payroll admin can change minimum wage rates.");
}

export async function saveRate(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const denied = manage(ctx);
  if (denied) return denied;
  const p = parse(rateSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const d = p.data;
  const data = {
    stateCode: d.stateCode.toUpperCase(),
    zone: d.zone ?? "",
    skill: d.skill,
    monthlyPaise: rupeesToPaise(d.monthly),
    dailyPaise: d.daily ? rupeesToPaise(d.daily) : null,
    effectiveFrom: new Date(`${d.effectiveFrom}T00:00:00.000Z`),
    source: d.source || null,
  };
  const clash = await prisma.minimumWageRate.findFirst({
    where: { tenantId: T, stateCode: data.stateCode, zone: data.zone, skill: data.skill, effectiveFrom: data.effectiveFrom, ...(d.id ? { NOT: { id: d.id } } : {}) },
  });
  if (clash) return fail(409, "That state, zone and skill already has a rate from this date. Edit that one instead.");
  if (d.id) {
    const before = await prisma.minimumWageRate.findFirst({ where: { id: d.id, tenantId: T } });
    if (!before) return fail(404, "That rate isn't there any more.");
    await prisma.minimumWageRate.update({ where: { id: d.id }, data });
    await writeAudit(ctx, "payroll.minwage.rate.update", "MinimumWageRate", d.id, { before: jsonRate(before), after: jsonRate({ ...before, ...data }) });
    return ok({ id: d.id }, "Rate updated.");
  }
  const row = await prisma.minimumWageRate.create({ data: { tenantId: T, ...data, createdById: ctx.user.id } });
  await writeAudit(ctx, "payroll.minwage.rate.create", "MinimumWageRate", row.id, { after: jsonRate(row) });
  return ok({ id: row.id }, "Rate added.");
}

function jsonRate(r: RateLike & { source?: string | null }) {
  return { stateCode: r.stateCode, zone: r.zone, skill: r.skill, monthly: Number(r.monthlyPaise) / 100, daily: r.dailyPaise == null ? null : Number(r.dailyPaise) / 100, effectiveFrom: isoDate(r.effectiveFrom), source: r.source ?? null };
}

export async function deleteRate(ctx: AppContext, id: string): Promise<Result<null>> {
  const denied = manage(ctx);
  if (denied) return denied;
  const before = await prisma.minimumWageRate.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!before) return fail(404, "That rate isn't there any more.");
  await prisma.minimumWageRate.delete({ where: { id } });
  await writeAudit(ctx, "payroll.minwage.rate.delete", "MinimumWageRate", id, { before: jsonRate(before) });
  return ok(null, "Rate removed.");
}

const skillOrNone = z.enum(["", "UNSKILLED", "SEMI_SKILLED", "SKILLED", "HIGHLY_SKILLED"]);

/** Sets skill levels for many designations at once; an empty value clears one. */
export async function saveDesignationSkills(ctx: AppContext, input: Record<string, unknown>): Promise<Result<{ changed: number }>> {
  const denied = manage(ctx);
  if (denied) return denied;
  const T = ctx.tenant.id;
  const desigs = await prisma.designation.findMany({ where: { tenantId: T, id: { in: Object.keys(input) } }, select: { id: true } });
  const current = new Map((await prisma.minimumWageSkillMap.findMany({ where: { tenantId: T, kind: "DESIGNATION" } })).map((m) => [m.refId, m.skill]));
  let changed = 0;
  for (const d of desigs) {
    const v = skillOrNone.safeParse(String(input[d.id] ?? ""));
    if (!v.success) return fail(400, "Pick a skill level from the list.");
    const want = v.data || null;
    if ((current.get(d.id) ?? null) === want) continue;
    changed++;
    if (want) await prisma.minimumWageSkillMap.upsert({ where: { tenantId_kind_refId: { tenantId: T, kind: "DESIGNATION", refId: d.id } }, create: { tenantId: T, kind: "DESIGNATION", refId: d.id, skill: want }, update: { skill: want } });
    else await prisma.minimumWageSkillMap.deleteMany({ where: { tenantId: T, kind: "DESIGNATION", refId: d.id } });
    await writeAudit(ctx, "payroll.minwage.skill.designation", "Designation", d.id, { before: { skill: current.get(d.id) ?? null }, after: { skill: want } });
  }
  return ok({ changed }, changed ? `Skill levels saved for ${changed} designation${changed === 1 ? "" : "s"}.` : "Nothing changed.");
}

/** Sets one employee's own skill level, which wins over their designation. Empty clears it. */
export async function saveEmployeeSkill(ctx: AppContext, employeeId: string, skill: string): Promise<Result<null>> {
  const denied = manage(ctx);
  if (denied) return denied;
  const T = ctx.tenant.id;
  const v = skillOrNone.safeParse(skill);
  if (!v.success) return fail(400, "Pick a skill level from the list.");
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, tenantId: T }, select: { id: true } });
  if (!emp) return fail(404, "That person isn't there any more.");
  const before = await prisma.minimumWageSkillMap.findUnique({ where: { tenantId_kind_refId: { tenantId: T, kind: "EMPLOYEE", refId: employeeId } } });
  if (v.data) await prisma.minimumWageSkillMap.upsert({ where: { tenantId_kind_refId: { tenantId: T, kind: "EMPLOYEE", refId: employeeId } }, create: { tenantId: T, kind: "EMPLOYEE", refId: employeeId, skill: v.data }, update: { skill: v.data } });
  else await prisma.minimumWageSkillMap.deleteMany({ where: { tenantId: T, kind: "EMPLOYEE", refId: employeeId } });
  await writeAudit(ctx, "payroll.minwage.skill.employee", "Employee", employeeId, { before: { skill: before?.skill ?? null }, after: { skill: v.data || null } });
  return ok(null, v.data ? `Skill set to ${SKILL_NAME[v.data].toLowerCase()}.` : "Skill now follows the designation.");
}

/** Sets the notified zone for many branches at once; an empty value clears one. */
export async function saveBranchZones(ctx: AppContext, input: Record<string, unknown>): Promise<Result<{ changed: number }>> {
  const denied = manage(ctx);
  if (denied) return denied;
  const T = ctx.tenant.id;
  const branches = await prisma.branch.findMany({ where: { tenantId: T, id: { in: Object.keys(input) } }, select: { id: true } });
  const current = new Map((await prisma.minimumWageBranchZone.findMany({ where: { tenantId: T } })).map((z) => [z.branchId, z.zone]));
  let changed = 0;
  for (const b of branches) {
    const want = String(input[b.id] ?? "").trim().slice(0, 40);
    if ((current.get(b.id) ?? "") === want) continue;
    changed++;
    if (want) await prisma.minimumWageBranchZone.upsert({ where: { tenantId_branchId: { tenantId: T, branchId: b.id } }, create: { tenantId: T, branchId: b.id, zone: want }, update: { zone: want } });
    else await prisma.minimumWageBranchZone.deleteMany({ where: { tenantId: T, branchId: b.id } });
    await writeAudit(ctx, "payroll.minwage.zone", "Branch", b.id, { before: { zone: current.get(b.id) ?? null }, after: { zone: want || null } });
  }
  return ok({ changed }, changed ? `Zones saved for ${changed} branch${changed === 1 ? "" : "es"}.` : "Nothing changed.");
}

/** Designations and branches in use, with their current skill or zone, for the setup sheets. */
export async function minimumWageSetup(ctx: AppContext) {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const T = ctx.tenant.id;
  const [desigs, branches, maps, zones, empSkills] = await Promise.all([
    prisma.designation.findMany({ where: { tenantId: T }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.branch.findMany({ where: { tenantId: T }, select: { id: true, name: true, stateCode: true }, orderBy: { name: "asc" } }),
    prisma.minimumWageSkillMap.findMany({ where: { tenantId: T, kind: "DESIGNATION" } }),
    prisma.minimumWageBranchZone.findMany({ where: { tenantId: T } }),
    prisma.minimumWageSkillMap.findMany({ where: { tenantId: T, kind: "EMPLOYEE" } }),
  ]);
  const skillBy = new Map(maps.map((m) => [m.refId, m.skill]));
  const zoneBy = new Map(zones.map((z) => [z.branchId, z.zone]));
  return ok({
    designations: desigs.map((d) => ({ id: d.id, name: d.name, skill: skillBy.get(d.id) ?? null })),
    branches: branches.map((b) => ({ id: b.id, name: b.name, stateCode: b.stateCode, state: stateName(b.stateCode), zone: zoneBy.get(b.id) ?? "" })),
    employeeSkills: new Map(empSkills.map((m) => [m.refId, m.skill])),
  });
}

// ─── Excel ────────────────────────────────────────────────────────────────

const rs = (p: bigint | null) => (p == null ? "" : Number(p) / 100);

/** The check for a month as an Excel file: employees, contract workers and the rates used. */
export async function minimumWageWorkbook(ctx: AppContext, month: string): Promise<Result<{ file: Buffer; name: string }>> {
  const r = await minimumWageCheck(ctx, month);
  if (!r.ok) return r;
  const rates = await listRates(ctx);
  if (!rates.ok) return rates;
  const c = r.data;
  const flag = (st: CheckStatus): WCell => ({ v: STATUS_TEXT[st], style: st === "BELOW" ? "problem" : st === "OK" ? "ok" : "default" });
  const file = writeWorkbook({
    title: `Minimum wage check ${c.monthLabel}`,
    sheets: [
      {
        name: "Employees",
        columns: [
          { header: "Employee ID", kind: "code", width: 12 }, { header: "Name", width: 26 }, { header: "Designation", width: 20 }, { header: "Branch", width: 18 },
          { header: "State", width: 16 }, { header: "Zone", width: 10 }, { header: "Skill", width: 14 }, { header: "Basic + DA", width: 13 },
          { header: "Minimum", width: 12 }, { header: "Short by", width: 12 }, { header: "Status", width: 18 }, { header: "Note", width: 40 },
        ],
        rows: c.employees.map((e) => [
          e.code, e.name, e.designation ?? "", e.branch ?? "", e.stateCode ? stateName(e.stateCode) : "", e.zone ?? "", e.skill ? SKILL_NAME[e.skill] : "",
          rs(e.wages), rs(e.minimum), e.shortfall > BigInt(0) ? rs(e.shortfall) : "", flag(e.status), e.note ?? "",
        ]),
      },
      {
        name: "Contract workers",
        columns: [
          { header: "Worker ID", kind: "code", width: 10 }, { header: "Name", width: 24 }, { header: "Contractor", width: 22 }, { header: "Site", width: 20 },
          { header: "State", width: 16 }, { header: "Skill", width: 14 }, { header: "Daily wage", width: 12 }, { header: "Daily minimum", width: 13 },
          { header: "Short by", width: 11 }, { header: "Status", width: 18 }, { header: "Note", width: 36 },
        ],
        rows: c.workers.map((w) => [
          w.code, w.name, w.contractor, w.site ?? "", w.stateCode ? stateName(w.stateCode) : "", SKILL_NAME[w.skill],
          rs(w.dailyWage), rs(w.dailyMinimum), w.shortfall > BigInt(0) ? rs(w.shortfall) : "", flag(w.status), w.note ?? "",
        ]),
      },
      {
        name: "Rates",
        columns: [
          { header: "State", width: 18 }, { header: "Zone", width: 10 }, { header: "Skill", width: 14 }, { header: "Monthly", width: 12 },
          { header: "Daily", width: 10 }, { header: "From", kind: "date", width: 12 }, { header: "Source", width: 40 },
        ],
        rows: rates.data.map((x) => [x.state, x.zone, SKILL_NAME[x.skill], rs(x.monthly), rs(x.daily), new Date(`${x.effectiveFrom}T00:00:00.000Z`), x.source ?? ""]),
      },
    ],
  });
  return ok({ file, name: `minimum-wage-${month}.xlsx` });
}
