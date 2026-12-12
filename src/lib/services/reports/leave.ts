// Leave report (spec §11.4 Leave: Leave balance, Leave taken). Balances come from the leave
// module's stored LeaveBalance rows (kept current by the leave module on every request,
// accrual and approval); usage comes from approved request days.
import "server-only";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { currentLeaveYear } from "@/lib/services/leave/common";
import { dbDate, fmtCount, fmtDate, fmtDays, fmtRange, isoOf, peopleInScope, r2, scopeLabel, type ReportAccess } from "./common";
import type { ReportColumn, ReportData, ReportFilters, ReportRow } from "./types";

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Waiting",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
  CANCELLED: "Cancelled",
  PARTIALLY_CANCELLED: "Partly cancelled",
};
const PORTION: Record<string, string> = { FULL: "", FIRST_HALF: " (first half)", SECOND_HALF: " (second half)" };

export async function leaveReport(ctx: AppContext, a: ReportAccess, f: ReportFilters): Promise<Omit<ReportData, "filtersUsed" | "key" | "title">> {
  const T = ctx.tenant.id;
  const year = currentLeaveYear(ctx, f.to);
  const people = await peopleInScope(ctx, a, f, { from: f.from, to: f.to });
  const ids = people.map((p) => p.id);
  const byId = new Map(people.map((p) => [p.id, p]));
  const status = f.status ?? "PENDING";

  const [types, balances, usedDays, requests] = await Promise.all([
    prisma.leaveType.findMany({ where: { tenantId: T, deletedAt: null }, select: { id: true, code: true, name: true, category: true, isPaid: true, sortOrder: true }, orderBy: [{ sortOrder: "asc" }, { code: "asc" }] }),
    ids.length ? prisma.leaveBalance.findMany({ where: { tenantId: T, leaveYear: year, employeeId: { in: ids } }, select: { employeeId: true, leaveTypeId: true, available: true, pending: true, used: true } }) : Promise.resolve([]),
    ids.length
      ? prisma.leaveRequestDay.groupBy({
          by: ["employeeId", "leaveTypeId"],
          where: { tenantId: T, employeeId: { in: ids }, approved: true, status: "ACTIVE", isOff: false, date: { gte: dbDate(f.from), lte: dbDate(f.to) } },
          _sum: { countedDays: true },
        })
      : Promise.resolve([]),
    ids.length
      ? prisma.leaveRequest.findMany({
          where: {
            tenantId: T,
            employeeId: { in: ids },
            kind: "APPLY",
            ...(status === "PENDING"
              ? { status: "PENDING" }
              : { ...(status !== "ALL" ? { status: status as "APPROVED" | "REJECTED" } : {}), fromDate: { lte: dbDate(f.to) }, toDate: { gte: dbDate(f.from) } }),
          },
          select: { id: true, employeeId: true, leaveTypeId: true, fromDate: true, toDate: true, fromPortion: true, toPortion: true, days: true, status: true, createdAt: true, approvalRequestId: true },
          orderBy: [{ fromDate: "asc" }],
          take: 2000,
        })
      : Promise.resolve([]),
  ]);
  const typeById = new Map(types.map((t) => [t.id, t]));

  // Who each waiting request sits with: the waiting approvers at the lowest step.
  const waitingOn = new Map<string, string>();
  const reqIds = requests.filter((r) => r.status === "PENDING" && r.approvalRequestId).map((r) => r.approvalRequestId!);
  if (reqIds.length) {
    const steps = await prisma.approvalStep.findMany({ where: { tenantId: T, requestId: { in: reqIds }, status: "WAITING" }, select: { requestId: true, order: true, approverEmployeeId: true } });
    const names = new Map((await prisma.employee.findMany({ where: { tenantId: T, id: { in: [...new Set(steps.map((s) => s.approverEmployeeId))] } }, select: { id: true, fullName: true } })).map((e) => [e.id, e.fullName]));
    const byReq = new Map<string, typeof steps>();
    for (const s of steps) byReq.set(s.requestId, [...(byReq.get(s.requestId) ?? []), s]);
    for (const [rid, list] of byReq) {
      const low = Math.min(...list.map((s) => s.order));
      waitingOn.set(rid, [...new Set(list.filter((s) => s.order === low).map((s) => names.get(s.approverEmployeeId) ?? "Approver"))].join(" or "));
    }
  }

  // ── Balances ──
  const balTypes = types.filter((t) => balances.some((b) => b.leaveTypeId === t.id));
  const balBy = new Map(balances.map((b) => [`${b.employeeId}|${b.leaveTypeId}`, b]));
  const balanceRows: ReportRow[] = people
    .filter((p) => balances.some((b) => b.employeeId === p.id))
    .map((p) => {
      const row: ReportRow = { name: p.name, code: p.code, department: p.department, branch: p.branch };
      let pending = 0;
      for (const t of balTypes) {
        const b = balBy.get(`${p.id}|${t.id}`);
        row[`bal_${t.code}`] = b ? r2(Number(b.available)) : null;
        pending += b ? Number(b.pending) : 0;
      }
      row.pending = r2(pending);
      return row;
    });

  // ── Usage in the period ──
  const usedBy = new Map<string, Map<string, number>>();
  for (const u of usedDays) {
    const m = usedBy.get(u.employeeId) ?? new Map<string, number>();
    m.set(u.leaveTypeId, (m.get(u.leaveTypeId) ?? 0) + Number(u._sum.countedDays ?? 0));
    usedBy.set(u.employeeId, m);
  }
  const usedTypes = types.filter((t) => usedDays.some((u) => u.leaveTypeId === t.id));
  const isLop = (id: string) => {
    const t = typeById.get(id);
    return !!t && (t.category === "LOP" || !t.isPaid);
  };
  const totals: ReportRow = { name: "Total" };
  let paidTotal = 0;
  let lopTotal = 0;
  const usageRows: ReportRow[] = [];
  for (const p of people) {
    const m = usedBy.get(p.id);
    if (!m) continue;
    const row: ReportRow = { name: p.name, code: p.code, department: p.department, branch: p.branch };
    let paid = 0;
    let lop = 0;
    for (const t of usedTypes) {
      const v = r2(m.get(t.id) ?? 0);
      row[`used_${t.code}`] = v || null;
      totals[`used_${t.code}`] = r2(Number(totals[`used_${t.code}`] ?? 0) + v);
      if (isLop(t.id)) lop += v;
      else paid += v;
    }
    row.paid = r2(paid);
    row.lop = r2(lop);
    paidTotal += paid;
    lopTotal += lop;
    usageRows.push(row);
  }
  totals.paid = r2(paidTotal);
  totals.lop = r2(lopTotal);
  usageRows.sort((x, y) => Number(y.paid) + Number(y.lop) - (Number(x.paid) + Number(x.lop)) || String(x.name).localeCompare(String(y.name)));

  // ── Requests ──
  const requestRows: ReportRow[] = requests.map((r) => {
    const p = byId.get(r.employeeId);
    const t = typeById.get(r.leaveTypeId);
    const from = isoOf(r.fromDate)!;
    const to = isoOf(r.toDate)!;
    return {
      name: p?.name ?? "Unknown",
      code: p?.code ?? "",
      department: p?.department ?? null,
      type: t ? `${t.name} (${t.code})` : "Leave",
      dates: from === to ? `${fmtDate(from)}${PORTION[r.fromPortion]}` : `${fmtDate(from)}${PORTION[r.fromPortion]} to ${fmtDate(to)}${PORTION[r.toPortion]}`,
      from,
      days: r2(Number(r.days)),
      status: STATUS_LABEL[r.status] ?? r.status,
      applied: isoOf(r.createdAt),
      waitingOn: r.status === "PENDING" ? (r.approvalRequestId ? (waitingOn.get(r.approvalRequestId) ?? "—") : "—") : null,
    };
  });
  const pendingCount = requests.filter((r) => r.status === "PENDING").length;
  const pendingAll = status === "PENDING" ? pendingCount : ids.length ? await prisma.leaveRequest.count({ where: { tenantId: T, employeeId: { in: ids }, kind: "APPLY", status: "PENDING" } }) : 0;

  const personCols: ReportColumn[] = [
    { key: "name", label: "Employee", sub: { key: "code", label: "Employee code" } },
    { key: "department", label: "Department", wide: true },
  ];
  const statusLabel = status === "PENDING" ? "waiting for approval" : status === "ALL" ? "in the period" : `${STATUS_LABEL[status]?.toLowerCase()} in the period`;

  return {
    periodLabel: fmtRange(f.from, f.to),
    scopeLabel: scopeLabel(a, people.length),
    tiles: [
      { label: "People who took leave", value: fmtCount(usageRows.length), hint: `of ${fmtCount(people.length)} in this report`, tone: "primary" },
      { label: "Paid leave days", value: fmtDays(paidTotal), tone: "info" },
      { label: "LOP days", value: fmtDays(lopTotal), hint: "Unpaid leave", tone: lopTotal ? "danger" : undefined },
      { label: "Waiting for approval", value: fmtCount(pendingAll), hint: pendingAll === 1 ? "request" : "requests", tone: pendingAll ? "warning" : undefined },
    ],
    tables: [
      {
        key: "usage",
        title: "Leave taken in the period",
        description: "Approved days by leave type. Week offs and holidays inside a leave aren't counted.",
        columns: [
          ...personCols,
          ...usedTypes.map((t): ReportColumn => ({ key: `used_${t.code}`, label: t.code, kind: "decimal" })),
          { key: "paid", label: "Paid days", kind: "decimal" },
          { key: "lop", label: "LOP days", kind: "decimal" },
        ],
        rows: usageRows,
        totals: usageRows.length ? totals : undefined,
        empty: `No approved leave between ${fmtRange(f.from, f.to)}.`,
      },
      {
        key: "balances",
        title: `Balances for leave year ${year}${ctx.tenant.leaveYearStartMonth === 1 ? "" : `–${String((year + 1) % 100).padStart(2, "0")}`}`,
        description: "Days available today, by leave type. Pending is the total days in requests not yet decided.",
        columns: [
          ...personCols,
          ...balTypes.map((t): ReportColumn => ({ key: `bal_${t.code}`, label: t.code, kind: "decimal" })),
          { key: "pending", label: "Pending days", kind: "decimal" },
        ],
        rows: balanceRows,
        empty: "No leave balances yet for these people. Balances appear once a leave policy is assigned.",
      },
      {
        key: "requests",
        title: status === "PENDING" ? "Requests waiting for approval" : "Leave requests",
        description: status === "PENDING" ? "Every request still waiting, whatever its dates." : `Requests ${statusLabel}.`,
        columns: [
          ...personCols,
          { key: "type", label: "Leave type" },
          { key: "dates", label: "Dates" },
          { key: "days", label: "Days", kind: "decimal" },
          { key: "status", label: "Status" },
          { key: "applied", label: "Applied on", kind: "date", wide: true },
          ...(status === "PENDING" || status === "ALL" ? [{ key: "waitingOn", label: "Waiting on", wide: true } as ReportColumn] : []),
        ],
        rows: requestRows,
        empty: status === "PENDING" ? "No leave requests are waiting. You're all caught up." : `No leave requests ${statusLabel}.`,
      },
    ],
    notes: usedTypes.length || balTypes.length ? [`Leave type codes: ${[...new Map([...usedTypes, ...balTypes].map((t) => [t.code, t.name])).entries()].map(([c, n]) => `${c} = ${n}`).join(", ")}.`] : [],
  };
}
