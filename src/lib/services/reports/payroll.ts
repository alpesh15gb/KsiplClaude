// Salary register summary (spec §11.4 Payroll register). Only for people the payroll module
// lets see company pay (payrollAccess / canSeeCompanyPay): an HR Admin whose salary access is
// off never gets here. The read-only auditor gets company totals only, never per-person
// rows, and the filter bar doesn't narrow those totals (a one-person branch would show pay).
import "server-only";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { monthLabel, toRupees } from "@/lib/services/payroll/common";
import { getRun } from "@/lib/services/payroll/run";
import { fmtCount, fmtMonth, peopleInScope, r2, rupeesShort, scopeLabel, type ReportAccess } from "./common";
import type { ReportColumn, ReportData, ReportFilters, ReportRow } from "./types";

const PAY_ACTION: Record<string, string> = { PAY: "Pay", HOLD_PROCESSING: "Fully on hold", HOLD_PAYOUT: "Payment on hold", PAID_OUTSIDE: "Paid outside bank file" };

/** The month the report opens on: the one asked for, else the latest worked-out payroll. */
export async function payrollMonth(ctx: AppContext, f: ReportFilters): Promise<string> {
  if (f.monthGiven) return f.month;
  const latest = await prisma.payrollRun.findFirst({ where: { tenantId: ctx.tenant.id, runType: "REGULAR", computedAt: { not: null } }, orderBy: { month: "desc" }, select: { month: true } });
  return latest?.month ?? f.month;
}

export function hasPeopleFilter(f: ReportFilters) {
  return !!(f.legalEntityId || f.branchId || f.departmentId || f.employmentTypeId);
}

export async function payrollReport(ctx: AppContext, a: ReportAccess, f: ReportFilters): Promise<Omit<ReportData, "filtersUsed" | "key" | "title">> {
  const T = ctx.tenant.id;
  const month = f.month; // resolved by payrollMonth() before the report runs
  const totalsOnly = a.payroll === "totals";
  const run = await prisma.payrollRun.findFirst({ where: { tenantId: T, month, runType: "REGULAR" }, select: { id: true } });
  const view = run ? await getRun(ctx, run.id) : null;
  const base = { periodLabel: fmtMonth(month), scopeLabel: totalsOnly ? "Whole company · totals only" : "Whole company" };
  if (!view || !view.ok || !view.data.totals) {
    const why = !run ? `${monthLabel(month, true)} payroll hasn't been started.` : `${monthLabel(month, true)} payroll is started but pay isn't worked out yet.`;
    return { ...base, tiles: [], tables: [{ key: "totals", title: "Totals", columns: [{ key: "item", label: "Item" }], rows: [], empty: why }], notes: [] };
  }
  const rv = view.data;

  // People filters narrow the register; the auditor's totals always cover the whole company.
  const narrow = !totalsOnly && (hasPeopleFilter(f) || a.scope !== "all");
  const ids = narrow ? (await peopleInScope(ctx, a, f)).map((p) => p.id) : null;
  const results = await prisma.payrollResult.findMany({
    where: { tenantId: T, runId: rv.id, ...(ids ? { employeeId: { in: ids } } : {}) },
    select: {
      employeeId: true, employeeCode: true, employeeName: true, department: true, branch: true, paidDays: true, lopDays: true,
      grossPaise: true, deductionsPaise: true, netPaise: true, employerCostPaise: true, pfEePaise: true, esiEePaise: true, ptPaise: true, tdsPaise: true, lwfEePaise: true, payAction: true,
    },
    orderBy: { employeeCode: "asc" },
  });

  const t = { gross: 0, pf: 0, esi: 0, pt: 0, tds: 0, lwf: 0, other: 0, deductions: 0, net: 0, cost: 0, held: 0 };
  const rows: ReportRow[] = [];
  const byDept = new Map<string, { n: number; gross: number; deductions: number; net: number; cost: number }>();
  for (const r of results) {
    const gross = toRupees(r.grossPaise), ded = toRupees(r.deductionsPaise), net = toRupees(r.netPaise), cost = toRupees(r.employerCostPaise);
    const pf = toRupees(r.pfEePaise), esi = toRupees(r.esiEePaise), pt = toRupees(r.ptPaise), tds = toRupees(r.tdsPaise), lwf = toRupees(r.lwfEePaise);
    const other = r2(ded - pf - esi - pt - tds - lwf);
    t.gross += gross; t.pf += pf; t.esi += esi; t.pt += pt; t.tds += tds; t.lwf += lwf; t.other += other; t.deductions += ded; t.net += net; t.cost += cost;
    if (r.payAction !== "PAY") t.held++;
    if (totalsOnly) continue;
    const dk = r.department ?? "No department";
    const d = byDept.get(dk) ?? { n: 0, gross: 0, deductions: 0, net: 0, cost: 0 };
    d.n++; d.gross += gross; d.deductions += ded; d.net += net; d.cost += cost;
    byDept.set(dk, d);
    rows.push({
      name: r.employeeName, code: r.employeeCode, department: r.department, branch: r.branch,
      paidDays: Number(r.paidDays), lopDays: Number(r.lopDays),
      gross, pf, esi, pt, tds, lwf, other, deductions: ded, net, cost,
      pay: PAY_ACTION[r.payAction] ?? r.payAction,
    });
  }
  for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] = r2(t[k]);
  const statutory = r2(t.pf + t.esi + t.pt + t.tds + t.lwf);

  const totalsRows: ReportRow[] = [
    { item: "Gross pay", amount: t.gross },
    { item: "Provident fund (employee)", amount: t.pf },
    { item: "ESI (employee)", amount: t.esi },
    { item: "Professional tax", amount: t.pt },
    { item: "TDS (income tax)", amount: t.tds },
    { item: "Labour welfare fund (employee)", amount: t.lwf },
    { item: "Other deductions (loans, advances, recoveries)", amount: t.other },
    { item: "Total deductions", amount: t.deductions },
    { item: "Net pay", amount: t.net },
    { item: "Cost to company (gross plus employer PF, ESI, LWF)", amount: t.cost },
  ];
  const money = (key: string, label: string, wide = false): ReportColumn => ({ key, label, kind: "money", wide });
  const notes: string[] = [];
  if (rv.isParallel) notes.push("This is a parallel run beside your current payroll. It never reaches employees.");
  if (totalsOnly) notes.push("Your login sees company totals only. Individual pay isn't shown, and the filters don't change these totals.");
  if (t.held) notes.push(`${t.held} ${t.held === 1 ? "person's" : "people's"} pay is on hold or paid outside the bank file; they are still in these totals.`);

  return {
    periodLabel: `${fmtMonth(month)} · ${rv.statusLabel}`,
    scopeLabel: totalsOnly ? base.scopeLabel : narrow ? scopeLabel(a, results.length) : `Whole company · ${fmtCount(results.length)} people`,
    tiles: [
      { label: "Net pay", value: rupeesShort(t.net), hint: `${fmtCount(results.length)} people`, tone: "primary" },
      { label: "Gross pay", value: rupeesShort(t.gross) },
      { label: "Deductions", value: rupeesShort(t.deductions), hint: `Statutory ${rupeesShort(statutory)}` },
      { label: "PF and ESI", value: rupeesShort(r2(t.pf + t.esi)), hint: "Employee share" },
      { label: "PT and TDS", value: rupeesShort(r2(t.pt + t.tds)) },
    ],
    tables: [
      {
        key: "totals",
        title: "Totals",
        columns: [{ key: "item", label: "Item" }, money("amount", "Amount")],
        rows: results.length ? totalsRows : [],
        empty: "No one in this payroll matches these filters.",
      },
      ...(totalsOnly
        ? []
        : [
            {
              key: "departments",
              title: "By department",
              columns: [{ key: "group", label: "Department" }, { key: "n", label: "People", kind: "int" as const }, money("gross", "Gross"), money("deductions", "Deductions"), money("net", "Net pay"), money("cost", "Cost to company", true)],
              rows: [...byDept.entries()].sort((x, y) => y[1].gross - x[1].gross).map(([k, d]) => ({ group: k, n: d.n, gross: r2(d.gross), deductions: r2(d.deductions), net: r2(d.net), cost: r2(d.cost) })),
              totals: { group: "Total", n: results.length, gross: t.gross, deductions: t.deductions, net: t.net, cost: t.cost },
              empty: "No one in this payroll matches these filters.",
            },
            {
              key: "register",
              title: "Salary register",
              description: "One row per person. PAN, bank and Aadhaar details are never included.",
              columns: [
                { key: "name", label: "Employee", sub: { key: "code", label: "Employee code" } },
                { key: "department", label: "Department", wide: true },
                { key: "branch", label: "Branch", wide: true },
                { key: "paidDays", label: "Paid days", kind: "decimal" as const },
                { key: "lopDays", label: "LOP days", kind: "decimal" as const, wide: true },
                money("gross", "Gross"),
                money("pf", "PF"),
                money("esi", "ESI"),
                money("pt", "PT"),
                money("tds", "TDS"),
                money("lwf", "LWF", true),
                money("other", "Other deductions", true),
                money("deductions", "Total deductions"),
                money("net", "Net pay"),
                money("cost", "Cost to company", true),
                { key: "pay", label: "Payment", wide: true },
              ],
              rows,
              totals: rows.length ? { name: "Total", gross: t.gross, pf: t.pf, esi: t.esi, pt: t.pt, tds: t.tds, lwf: t.lwf, other: t.other, deductions: t.deductions, net: t.net, cost: t.cost } : undefined,
              empty: "No one in this payroll matches these filters.",
            },
          ]),
    ],
    notes,
  };
}
