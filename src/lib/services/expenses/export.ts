// Expenses as Excel for accounts: every claim spent in a month, totals by site and kind, and
// advances and site cash that are still open.
import "server-only";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { writeWorkbook, type WCell } from "@/lib/excel/workbook";
import { fail, NO_ACCESS, ok, type Result } from "@/lib/services/org-common";
import { MONTH_RE, monthEnd, monthLabel, monthStart } from "@/lib/services/payroll/common";
import { ADVANCE_KIND_LABEL, ADVANCE_STATUS_LABEL, CATEGORY_LABEL, CLAIM_STATUS_LABEL, expenseAccess, rupeesOf, siteCashBalance } from "./index";

const VIA = { PAYROLL: "Payroll", SITE_CASH: "Site cash", OUTSIDE: "Paid by accounts" } as const;

export async function expensesWorkbook(ctx: AppContext, month: string): Promise<Result<{ file: Buffer; name: string }>> {
  if (!expenseAccess(ctx).view) return fail(403, NO_ACCESS);
  if (!MONTH_RE.test(month)) return fail(400, "Pick a month");
  const T = ctx.tenant.id;
  const [claims, advances] = await Promise.all([
    prisma.expenseClaim.findMany({ where: { tenantId: T, spentOn: { gte: monthStart(month), lte: monthEnd(month) } }, orderBy: [{ spentOn: "asc" }, { createdAt: "asc" }] }),
    prisma.employeeAdvance.findMany({ where: { tenantId: T, status: { in: ["APPROVED", "PAID"] } }, orderBy: { createdAt: "asc" } }),
  ]);
  const empIds = [...new Set([...claims.map((c) => c.employeeId), ...advances.map((a) => a.employeeId)])];
  const emps = new Map((await prisma.employee.findMany({ where: { tenantId: T, id: { in: empIds } }, select: { id: true, code: true, fullName: true } })).map((e) => [e.id, e]));
  const siteIds = [...new Set([...claims.map((c) => c.projectId), ...advances.map((a) => a.projectId)].filter((x): x is string => !!x))];
  const sites = new Map((await prisma.project.findMany({ where: { tenantId: T, id: { in: siteIds } }, select: { id: true, code: true, name: true } })).map((p) => [p.id, p]));
  const siteName = (id: string | null) => (id ? (sites.get(id)?.name ?? "") : "");

  const counted = claims.filter((c) => c.status !== "REJECTED");
  const bySite = new Map<string, Map<string, number>>();
  for (const c of counted) {
    const s = siteName(c.projectId) || "No site";
    const m = bySite.get(s) ?? new Map<string, number>();
    m.set(c.category, (m.get(c.category) ?? 0) + rupeesOf(c.amountPaise));
    bySite.set(s, m);
  }
  const cats = Object.keys(CATEGORY_LABEL) as (keyof typeof CATEGORY_LABEL)[];
  const used = cats.filter((k) => [...bySite.values()].some((m) => m.has(k)));
  const siteRows: WCell[][] = [...bySite.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([s, m]) => [s, ...used.map((k) => m.get(k) ?? ""), used.reduce((t, k) => t + (m.get(k) ?? 0), 0)]);
  if (siteRows.length) siteRows.push([{ v: "Total", style: "bold" }, ...used.map((k) => ({ v: counted.filter((c) => c.category === k).reduce((t, c) => t + rupeesOf(c.amountPaise), 0), style: "bold" as const })), { v: counted.reduce((t, c) => t + rupeesOf(c.amountPaise), 0), style: "bold" }]);

  const advRows: WCell[][] = [];
  for (const a of advances) {
    const bal = a.kind === "SITE_CASH" && a.status === "PAID" ? await siteCashBalance(T, a.id, a.amountPaise) : null;
    advRows.push([
      emps.get(a.employeeId)?.code ?? "", emps.get(a.employeeId)?.fullName ?? "", ADVANCE_KIND_LABEL[a.kind], siteName(a.projectId), rupeesOf(a.amountPaise),
      a.paidOn ?? "", ADVANCE_STATUS_LABEL[a.status], bal ? rupeesOf(bal.spent) : "", bal ? rupeesOf(bal.left) : "", a.reason,
    ]);
  }

  const file = writeWorkbook({
    title: `Expenses ${monthLabel(month, true)}`,
    sheets: [
      {
        name: "Claims",
        columns: [
          { header: "Date spent", kind: "date", width: 12 }, { header: "Employee ID", kind: "code", width: 12 }, { header: "Name", width: 24 }, { header: "Site", width: 20 },
          { header: "Kind", width: 22 }, { header: "Amount", width: 11 }, { header: "Description", width: 40 }, { header: "Bill", width: 6 },
          { header: "Status", width: 20 }, { header: "Paid through", width: 16 }, { header: "Paid month", width: 11 }, { header: "Reference", width: 16 },
        ],
        rows: claims.map((c) => [
          c.spentOn, emps.get(c.employeeId)?.code ?? "", emps.get(c.employeeId)?.fullName ?? "", siteName(c.projectId), CATEGORY_LABEL[c.category], rupeesOf(c.amountPaise),
          c.description, c.receiptSize ? "Yes" : { v: "No", style: "problem" }, c.status === "REJECTED" ? { v: CLAIM_STATUS_LABEL[c.status], style: "muted" } : CLAIM_STATUS_LABEL[c.status],
          c.paidVia ? VIA[c.paidVia] : "", c.paidMonth ?? "", c.paidRef ?? "",
        ]),
      },
      { name: "By site", columns: [{ header: "Site", width: 24 }, ...used.map((k) => ({ header: CATEGORY_LABEL[k], width: 14 })), { header: "Total", width: 12 }], rows: siteRows },
      {
        name: "Open advances",
        columns: [
          { header: "Employee ID", kind: "code", width: 12 }, { header: "Name", width: 24 }, { header: "Kind", width: 14 }, { header: "Site", width: 20 }, { header: "Amount", width: 11 },
          { header: "Paid on", kind: "date", width: 12 }, { header: "Status", width: 18 }, { header: "Spent", width: 11 }, { header: "Left", width: 11 }, { header: "Reason", width: 36 },
        ],
        rows: advRows,
      },
    ],
  });
  return ok({ file, name: `expenses-${month}.xlsx` });
}
