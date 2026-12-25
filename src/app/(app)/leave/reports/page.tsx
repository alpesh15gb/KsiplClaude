import Link from "next/link";
import { ChevronLeft, ChevronRight, FileBarChart } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { Card } from "@/components/ui/card";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { getPayrollLeaveInputs } from "@/lib/services/leave/payroll";
import { employeesFacts } from "@/lib/services/leave/common";
import { endOfMonth, fmtNum, todayIST } from "@/lib/services/leave/engine/dates";
import { SubNav } from "@/components/leave/bits";
import { leaveTabs } from "../_nav";

export const metadata = { title: "Leave reports" };

const monthName = (m: string) => new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const shift = (m: string, n: number) => {
  const d = new Date(`${m}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const ctx = await requireRoute("/leave/reports");
  const sp = await searchParams;
  const tabs = await leaveTabs(ctx);
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : todayIST().slice(0, 7);
  const from = `${month}-01`;
  const to = endOfMonth(from);
  const everyone = can(ctx.roles, "leave.all") || can(ctx.roles, "leave.manage");
  const ids = everyone ? undefined : [...ctx.actor.teamIds];
  const rows = ids && ids.length === 0 ? [] : await getPayrollLeaveInputs(ctx.tenant.id, { from, to, employeeIds: ids });
  const people = await employeesFacts(ctx.tenant.id, rows.map((r) => r.employeeId));
  const codes = [...new Set(rows.flatMap((r) => Object.keys(r.byType)))].sort();
  const sorted = rows.filter((r) => r.lopDays || r.paidLeaveDays).sort((a, b) => b.lopDays - a.lopDays || (people.get(a.employeeId)?.fullName ?? "").localeCompare(people.get(b.employeeId)?.fullName ?? ""));
  const tot = sorted.reduce((a, r) => ({ paid: a.paid + r.paidLeaveDays, lop: a.lop + r.lopDays }), { paid: 0, lop: 0 });
  const csv = ["Employee code,Name,Branch,Paid leave days,LOP days," + codes.join(","), ...sorted.map((r) => { const e = people.get(r.employeeId); return [e?.code, `"${e?.fullName ?? ""}"`, `"${e?.branchName ?? ""}"`, r.paidLeaveDays, r.lopDays, ...codes.map((c) => r.byType[c] ?? 0)].join(","); })].join("\n");

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Leave" description="Approved leave and loss of pay for a month, the same numbers payroll uses." />
      <SubNav items={tabs.items} active="/leave/reports" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Link href={`/leave/reports?month=${shift(month, -1)}`} aria-label="Previous month" className="flex size-10 items-center justify-center rounded-[10px] border border-border hover:bg-subtle"><ChevronLeft className="size-4" /></Link>
          <div className="min-w-40 text-center font-semibold">{monthName(month)}</div>
          <Link href={`/leave/reports?month=${shift(month, 1)}`} aria-label="Next month" className="flex size-10 items-center justify-center rounded-[10px] border border-border hover:bg-subtle"><ChevronRight className="size-4" /></Link>
        </div>
        {sorted.length > 0 && (
          <a download={`leave-${month}.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`} className="inline-flex h-10 items-center rounded-[10px] border border-border px-4 text-sm font-medium hover:bg-subtle">Download CSV</a>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Card className="p-4"><div className="text-xs text-fg-muted">People on leave</div><div className="mt-1 text-2xl font-semibold tnum">{sorted.length}</div></Card>
        <Card className="p-4"><div className="text-xs text-fg-muted">Paid leave days</div><div className="mt-1 text-2xl font-semibold tnum">{fmtNum(tot.paid)}</div></Card>
        <Card className="p-4"><div className="text-xs text-fg-muted">Loss of pay days</div><div className="mt-1 text-2xl font-semibold text-danger tnum">{fmtNum(tot.lop)}</div></Card>
      </div>
      {sorted.length === 0 ? (
        <Card><EmptyState icon={FileBarChart} title={`No approved leave in ${monthName(month)}.`} /></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="table-stack overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-subtle text-xs text-fg-muted">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">Employee</th>
                  {codes.map((c) => <th key={c} className="px-3 py-2.5 text-right font-medium">{c}</th>)}
                  <th className="px-3 py-2.5 text-right font-medium">Paid</th>
                  <th className="px-4 py-2.5 text-right font-medium">LOP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sorted.map((r) => {
                  const e = people.get(r.employeeId);
                  return (
                    <tr key={r.employeeId}>
                      <td className="px-4 py-2.5"><div className="font-medium">{e?.fullName}</div><div className="text-xs text-fg-muted">{[e?.code, e?.branchName].filter(Boolean).join(" · ")}</div></td>
                      {codes.map((c) => <td key={c} data-label={c} className="px-3 py-2.5 text-right tnum">{r.byType[c] ? fmtNum(r.byType[c]) : "–"}</td>)}
                      <td data-label="Paid" className="px-3 py-2.5 text-right font-medium tnum">{fmtNum(r.paidLeaveDays)}</td>
                      <td data-label="LOP" className={`px-4 py-2.5 text-right font-medium tnum ${r.lopDays ? "text-danger" : "text-fg-muted"}`}>{r.lopDays ? fmtNum(r.lopDays) : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
