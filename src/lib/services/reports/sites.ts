// Site labour cost: what each site (project) cost in people for one month.
//  - Employees: each person's cost to company from that month's payroll, split across
//    sites by the hours on their timesheets; with no hours, by their site postings
//    (ProjectMember) in the month; with neither, "Not linked to a site".
//  - Contract labour: the muster days times the daily wage, plus overtime and the
//    principal employer's PF and ESI share, by the worker's site.
//  - Site expenses: approved and paid expense claims spent for the site that month.
// It shows pay, so only people who may open the salary register see it. The auditor
// gets the company total only: a site with one person would show that person's pay.
import "server-only";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { monthLabel, toRupees } from "@/lib/services/payroll/common";
import { wageRow } from "@/lib/services/contractors/wages";
import { dbDate, fmtCount, fmtMonth, monthEndIso, peopleInScope, r2, rupeesShort, type ReportAccess } from "./common";
import { hasPeopleFilter } from "./payroll";
import type { ReportColumn, ReportData, ReportFilters, ReportRow } from "./types";

const NO_SITE = "__none__";

type Site = { employees: Set<string>; employeeCost: number; hours: number; workers: Set<string>; contractDays: number; contractCost: number; expenses: number };
const blank = (): Site => ({ employees: new Set(), employeeCost: 0, hours: 0, workers: new Set(), contractDays: 0, contractCost: 0, expenses: 0 });

/** Splits `total` across keys by weight; the last share takes the rounding so the parts add up. */
export function splitByWeight(total: number, weights: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  const sum = [...weights.values()].reduce((s, w) => s + w, 0);
  if (sum <= 0 || total === 0) return out;
  const keys = [...weights.keys()];
  let left = Math.round(total * 100);
  keys.forEach((k, i) => {
    const share = i === keys.length - 1 ? left : Math.round((Math.round(total * 100) * weights.get(k)!) / sum);
    out.set(k, share / 100);
    left -= share;
  });
  return out;
}

/** Days of [from, to] (inclusive ISO dates) that fall inside the month. */
export function overlapDays(month: string, from: Date, to: Date | null): number {
  const start = dbDate(`${month}-01`).getTime();
  const end = dbDate(monthEndIso(month)).getTime();
  const a = Math.max(start, from.getTime());
  const b = Math.min(end, (to ?? new Date(end)).getTime());
  return b < a ? 0 : Math.round((b - a) / 86_400_000) + 1;
}

export async function sitesReport(ctx: AppContext, a: ReportAccess, f: ReportFilters): Promise<Omit<ReportData, "filtersUsed" | "key" | "title">> {
  const T = ctx.tenant.id;
  const month = f.month;
  const totalsOnly = a.payroll === "totals";
  const from = dbDate(`${month}-01`);
  const to = dbDate(monthEndIso(month));
  const sites = new Map<string, Site>();
  const site = (id: string | null) => {
    const k = id ?? NO_SITE;
    if (!sites.has(k)) sites.set(k, blank());
    return sites.get(k)!;
  };
  const notes: string[] = [];

  // ── Employees, from the month's payroll ──
  const run = await prisma.payrollRun.findFirst({ where: { tenantId: T, month, runType: "REGULAR" }, select: { id: true, computedAt: true, isParallel: true } });
  const narrow = !totalsOnly && hasPeopleFilter(f);
  const ids = narrow ? (await peopleInScope(ctx, a, f)).map((p) => p.id) : null;
  const results = run?.computedAt
    ? await prisma.payrollResult.findMany({ where: { tenantId: T, runId: run.id, ...(ids ? { employeeId: { in: ids } } : {}) }, select: { employeeId: true, employerCostPaise: true } })
    : [];
  if (!run) notes.push(`${monthLabel(month, true)} payroll hasn't been started, so employee cost is missing. Contract labour and expenses are still shown.`);
  else if (!run.computedAt) notes.push(`${monthLabel(month, true)} payroll isn't worked out yet, so employee cost is missing. Contract labour and expenses are still shown.`);
  else if (run.isParallel) notes.push("Employee cost comes from a parallel payroll run beside your current payroll.");

  const people = results.map((r) => r.employeeId);
  const [entries, postings] = people.length
    ? await Promise.all([
        prisma.timesheetEntry.groupBy({
          by: ["employeeId", "projectId"],
          where: { tenantId: T, employeeId: { in: people }, workDate: { gte: from, lte: to }, projectId: { not: null }, timesheet: { status: { notIn: ["WITHDRAWN", "RETURNED"] } } },
          _sum: { minutes: true },
        }),
        prisma.projectMember.findMany({
          where: { employeeId: { in: people }, project: { tenantId: T }, fromDate: { lte: to }, OR: [{ toDate: null }, { toDate: { gte: from } }] },
          select: { employeeId: true, projectId: true, fromDate: true, toDate: true },
        }),
      ])
    : [[], []];
  const hoursOf = new Map<string, Map<string, number>>();
  for (const e of entries) {
    const m = hoursOf.get(e.employeeId) ?? new Map<string, number>();
    m.set(e.projectId!, (m.get(e.projectId!) ?? 0) + (e._sum.minutes ?? 0));
    hoursOf.set(e.employeeId, m);
  }
  const postedOn = new Map<string, Map<string, number>>();
  for (const p of postings) {
    const days = overlapDays(month, p.fromDate, p.toDate);
    if (!days) continue;
    const m = postedOn.get(p.employeeId) ?? new Map<string, number>();
    m.set(p.projectId, (m.get(p.projectId) ?? 0) + days);
    postedOn.set(p.employeeId, m);
  }
  let byHours = 0;
  let byPosting = 0;
  let unlinked = 0;
  let employeeTotal = 0;
  for (const r of results) {
    const cost = toRupees(r.employerCostPaise);
    employeeTotal += cost;
    const hrs = hoursOf.get(r.employeeId);
    const posts = postedOn.get(r.employeeId);
    const weights = hrs?.size ? hrs : posts?.size ? posts : null;
    if (!weights) {
      unlinked++;
      const s = site(null);
      s.employees.add(r.employeeId);
      s.employeeCost += cost;
      continue;
    }
    if (hrs?.size) byHours++;
    else byPosting++;
    for (const [pid, share] of splitByWeight(cost, weights)) {
      const s = site(pid);
      s.employees.add(r.employeeId);
      s.employeeCost += share;
      if (hrs?.size) s.hours += (hrs.get(pid) ?? 0) / 60;
    }
  }

  // ── Contract labour, from the muster ──
  const musters = await prisma.contractAttendance.findMany({
    where: { tenantId: T, month },
    select: { days: true, otHours: true, worker: { select: { id: true, code: true, fullName: true, dailyWagePaise: true, uan: true, esicIp: true, projectId: true } } },
  });
  let contractTotal = 0;
  for (const m of musters) {
    const w = m.worker;
    const row = wageRow({ id: w.id, code: w.code, name: w.fullName, dailyWage: toRupees(w.dailyWagePaise), uan: w.uan, esicIp: w.esicIp, days: m.days, otHours: Number(m.otHours) }, month);
    if (row.daysWorked <= 0 && row.otHours <= 0) continue;
    const cost = r2(row.gross + row.pfEmployer + row.esiEmployer);
    const s = site(w.projectId);
    s.workers.add(w.id);
    s.contractDays += row.daysWorked;
    s.contractCost += cost;
    contractTotal += cost;
  }

  // ── Site expenses ──
  const spent = await prisma.expenseClaim.groupBy({
    by: ["projectId"],
    where: { tenantId: T, spentOn: { gte: from, lte: to }, status: { in: ["APPROVED", "PAID"] }, projectId: { not: null } },
    _sum: { amountPaise: true },
  });
  let expenseTotal = 0;
  for (const e of spent) {
    const amt = toRupees(e._sum.amountPaise ?? 0);
    site(e.projectId).expenses += amt;
    expenseTotal += amt;
  }

  // ── Rows ──
  const pids = [...sites.keys()].filter((k) => k !== NO_SITE);
  const projects = pids.length ? await prisma.project.findMany({ where: { tenantId: T, id: { in: pids } }, select: { id: true, code: true, name: true, branch: { select: { name: true } } } }) : [];
  const pById = new Map(projects.map((p) => [p.id, p]));
  const rows: ReportRow[] = [...sites.entries()]
    .map(([k, s]) => {
      const p = pById.get(k);
      const total = r2(s.employeeCost + s.contractCost + s.expenses);
      return {
        site: k === NO_SITE ? "Not linked to a site" : (p?.name ?? "Removed site"),
        code: k === NO_SITE ? null : (p?.code ?? null),
        branch: p?.branch?.name ?? null,
        employees: s.employees.size,
        hours: r2(s.hours),
        employeeCost: r2(s.employeeCost),
        workers: s.workers.size,
        contractDays: r2(s.contractDays),
        contractCost: r2(s.contractCost),
        expenses: r2(s.expenses),
        total,
        _none: k === NO_SITE ? 1 : 0,
      };
    })
    .sort((x, y) => x._none - y._none || y.total - x.total)
    .map(({ _none, ...r }) => r);
  employeeTotal = r2(employeeTotal);
  contractTotal = r2(contractTotal);
  expenseTotal = r2(expenseTotal);
  const grand = r2(employeeTotal + contractTotal + expenseTotal);
  const workerCount = musters.filter((m) => m.days.some((d) => d === "P" || d === "H") || Number(m.otHours) > 0).length;

  if (results.length) {
    const how = [byHours && `${fmtCount(byHours)} by timesheet hours`, byPosting && `${fmtCount(byPosting)} by their site posting`, unlinked && `${fmtCount(unlinked)} not linked to any site`].filter(Boolean).join(", ");
    notes.push(`Employee cost is cost to company from payroll, split across sites: ${how}.`);
  }
  if (unlinked) notes.push("To put office and unlinked staff on a site, post them to the site in Organization > Projects, or have them log hours against it.");
  if (musters.length) notes.push("Contract labour cost is wages for the muster days, overtime at double rate, and the employer's PF and ESI share. The contractor's own margin isn't included.");
  if (narrow) notes.push("The people filters narrow employee cost only. Contract labour and expenses always cover every site.");
  if (totalsOnly) notes.push("Your login sees the company totals only. Site rows can show one person's pay, so they aren't shown.");

  const money = (key: string, label: string, wide = false): ReportColumn => ({ key, label, kind: "money", wide });
  const totalsRow = { site: "Total", employees: results.length, hours: r2(rows.reduce((s, r) => s + Number(r.hours ?? 0), 0)), employeeCost: employeeTotal, workers: workerCount, contractDays: r2(rows.reduce((s, r) => s + Number(r.contractDays ?? 0), 0)), contractCost: contractTotal, expenses: expenseTotal, total: grand };
  const realSites = rows.filter((r) => r.site !== "Not linked to a site").length;

  return {
    periodLabel: fmtMonth(month),
    scopeLabel: totalsOnly ? "Whole company · totals only" : `${fmtCount(realSites)} site${realSites === 1 ? "" : "s"}`,
    tiles: [
      { label: "Total labour cost", value: rupeesShort(grand), hint: "Employees, contract labour and site expenses", tone: "primary" },
      { label: "Employees", value: rupeesShort(employeeTotal), hint: `${fmtCount(results.length)} people` },
      { label: "Contract labour", value: rupeesShort(contractTotal), hint: `${fmtCount(workerCount)} workers` },
      { label: "Site expenses", value: rupeesShort(expenseTotal), hint: "Approved and paid claims" },
    ],
    tables: totalsOnly
      ? [
          {
            key: "totals",
            title: "Totals",
            columns: [{ key: "item", label: "Item" }, money("amount", "Amount")],
            rows: grand ? [
              { item: "Employees (cost to company)", amount: employeeTotal },
              { item: "Contract labour", amount: contractTotal },
              { item: "Site expenses", amount: expenseTotal },
              { item: "Total", amount: grand },
            ] : [],
            empty: "Nothing was spent on people this month yet.",
          },
        ]
      : [
          {
            key: "sites",
            title: "By site",
            description: "One row per site. Hours are timesheet hours; contract days count a half day as 0.5.",
            columns: [
              { key: "site", label: "Site", sub: { key: "code", label: "Site code" } },
              { key: "branch", label: "Branch", wide: true },
              { key: "employees", label: "Employees", kind: "int" },
              { key: "hours", label: "Hours", kind: "decimal", wide: true },
              money("employeeCost", "Employee cost"),
              { key: "workers", label: "Contract workers", kind: "int" },
              { key: "contractDays", label: "Contract days", kind: "decimal", wide: true },
              money("contractCost", "Contract labour"),
              money("expenses", "Site expenses", true),
              money("total", "Total"),
            ],
            rows,
            totals: rows.length ? totalsRow : undefined,
            empty: "Nothing was spent on people this month yet.",
          },
        ],
    notes,
  };
}
