import Link from "next/link";
import { Download } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { run } from "@/lib/services/tasks/result";
import { reportFilters } from "@/lib/services/tasks/qs";
import { misReport } from "@/lib/services/tasks/qs-more";
import { formatMinutes, istDateKey } from "@/lib/services/tasks/core";
import { FilterBar, FilterSelect, QsTabs } from "@/components/tasks/qs-views";
import { TimesheetEmpty } from "@/components/tasks/timesheet-week";
import { formatAmountShort } from "@/shared/qs";

export const metadata = { title: "QS monthly MIS" };

const MONTH = /^\d{4}-\d{2}$/;
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
function months(today: string) {
  const out: string[] = [];
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  for (let i = 0; i < 18; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}
const amt = (c: { count: number; amountPaise: number }) => (c.count ? `${c.count} · ${formatAmountShort(c.amountPaise)}` : "");

export default async function QsMisPage({ searchParams }: { searchParams: Promise<{ month?: string; project?: string }> }) {
  const ctx = await requirePermission(["timesheet.self", "timesheet.team"]);
  const sp = await searchParams;
  const today = istDateKey(new Date());
  const month = sp.month && MONTH.test(sp.month) ? sp.month : today.slice(0, 7);
  const projectId = sp.project?.slice(0, 40) || null;
  const [filters, r] = await Promise.all([reportFilters(ctx), run(() => misReport(ctx, { month, projectId }))]);
  const q = new URLSearchParams({ month, ...(projectId ? { project: projectId } : {}) }).toString();

  return (
    <div>
      <PageHeader
        title="Monthly MIS"
        description={`Bills raised, certified and paid, work orders issued and what's still open, per project, for ${monthName(month)}.`}
        actions={
          r.ok ? (
            <a href={`/timesheets/qs/mis/export?${q}`} className={buttonVariants({ variant: "secondary" })}>
              <Download /> Download Excel
            </a>
          ) : null
        }
      />
      <QsTabs active="/timesheets/qs/mis" />
      <FilterBar action="/timesheets/qs/mis" reset={!!(projectId || sp.month)}>
        <FilterSelect label="Month" name="month" value={month} options={months(today).map((m) => ({ value: m, label: monthName(m) }))} />
        <FilterSelect label="Project" name="project" value={projectId ?? ""} options={[{ value: "", label: "All projects" }, ...filters.projects.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))]} />
      </FilterBar>

      {!r.ok ? (
        <TimesheetEmpty title={r.error} />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="RA bills raised to client" count={r.data.total.raRaised.count} paise={r.data.total.raRaised.amountPaise} />
            <Tile label="RA bills certified" count={r.data.total.raCertified.count} paise={r.data.total.raCertified.amountPaise} />
            <Tile label="Payment received" count={r.data.total.raReceived.count} paise={r.data.total.raReceived.amountPaise} />
            <Tile label="RA bills still open" count={r.data.total.raOpen.count} paise={r.data.total.raOpen.amountPaise} note="today" />
            <Tile label="Contractor and supplier bills in" count={r.data.total.subReceived.count} paise={r.data.total.subReceived.amountPaise} />
            <Tile label="Contractor bills certified" count={r.data.total.subCertified.count} paise={r.data.total.subCertified.amountPaise} />
            <Tile label="Contractor bills paid" count={r.data.total.subPaid.count} paise={r.data.total.subPaid.amountPaise} />
            <Tile label="Contractor bills pending" count={r.data.total.subOpen.count} paise={r.data.total.subOpen.amountPaise} note="today" />
          </div>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Plain label="Work orders issued" value={amt(r.data.total.woIssued) || "0"} />
            <Plain label="Measurements recorded · reports sent" value={`${r.data.total.measurementsRecorded} · ${r.data.total.reportsSent}`} />
            <Plain label="Meetings held · action points open" value={`${r.data.total.meetingsHeld} · ${r.data.total.openPoints}${r.data.total.overduePoints ? ` (${r.data.total.overduePoints} late)` : ""}`} />
            <Plain label={r.data.showCost ? "QS hours · staff cost" : "QS hours"} value={`${formatMinutes(r.data.total.minutes)}${r.data.showCost ? ` · ${formatAmountShort(r.data.total.costPaise)}` : ""}`} />
          </div>

          <Card className="overflow-hidden">
            <CardHeader title="Project-wise" description="Counts and amounts for the month; open and overdue are as of today" />
            <Table stack>
              <THead>
                <tr>
                  <TH>Project</TH>
                  <TH className="text-right">RA raised</TH>
                  <TH className="text-right">RA certified</TH>
                  <TH className="text-right">Received</TH>
                  <TH className="text-right">RA open</TH>
                  <TH className="text-right">Contractor bills in</TH>
                  <TH className="text-right">Certified</TH>
                  <TH className="text-right">Paid</TH>
                  <TH className="text-right">Pending</TH>
                  <TH className="text-right">WO issued</TH>
                  <TH className="text-right">Overdue</TH>
                  <TH className="text-right">{r.data.showCost ? "Hours · cost" : "Hours"}</TH>
                </tr>
              </THead>
              <TBody>
                {r.data.rows.map((p) => (
                  <TR key={p.project.id}>
                    <TD>
                      <Link href={`/timesheets/qs?project=${p.project.id}`} className="font-medium hover:text-primary">
                        {p.project.name}
                      </Link>
                      <div className="text-xs text-fg-muted">
                        {p.project.code}
                        {p.project.client ? ` · ${p.project.client}` : ""}
                      </div>
                    </TD>
                    <TD label="RA raised" className="text-right tnum">{amt(p.raRaised)}</TD>
                    <TD label="RA certified" className="text-right tnum">{amt(p.raCertified)}</TD>
                    <TD label="Received" className="text-right tnum">{amt(p.raReceived)}</TD>
                    <TD label="RA open" className="text-right tnum">{amt(p.raOpen)}</TD>
                    <TD label="Contractor bills in" className="text-right tnum">{amt(p.subReceived)}</TD>
                    <TD label="Certified" className="text-right tnum">{amt(p.subCertified)}</TD>
                    <TD label="Paid" className="text-right tnum">{amt(p.subPaid)}</TD>
                    <TD label="Pending" className="text-right tnum">{amt(p.subOpen)}</TD>
                    <TD label="WO issued" className="text-right tnum">{amt(p.woIssued)}</TD>
                    <TD label="Overdue" className={`text-right tnum ${p.overdueItems ? "font-medium text-danger" : ""}`}>
                      {p.overdueItems || ""}
                      {p.overduePoints ? <div className="text-xs text-fg-muted">{p.overduePoints} late actions</div> : null}
                    </TD>
                    <TD label="Hours" className="text-right tnum">
                      {p.minutes ? formatMinutes(p.minutes) : ""}
                      {r.data.showCost && p.costPaise ? <div className="text-xs text-fg-muted">{formatAmountShort(p.costPaise)}</div> : null}
                    </TD>
                  </TR>
                ))}
                {!r.data.rows.length && (
                  <tr>
                    <td colSpan={12} className="px-4 py-10 text-center text-sm text-fg-muted">
                      Nothing moved in {monthName(month)}.
                    </td>
                  </tr>
                )}
              </TBody>
            </Table>
          </Card>
          <p className="mt-3 text-xs text-fg-muted">
            A bill counts in the month it reached the stage (for example &quot;Certified&quot;). Amounts use the certified figure once there is one.
            {r.data.showCost ? ` Staff cost is salary (${r.data.costBasis === "GROSS" ? "monthly gross" : "CTC"}) ÷ standard hours, for QS time logged in the month.` : ""}
          </p>
        </>
      )}
    </div>
  );
}

function Tile({ label, count, paise, note }: { label: string; count: number; paise: number; note?: string }) {
  return (
    <div className="rounded-[10px] border border-border bg-surface p-4 shadow-card">
      <div className="text-xs text-fg-muted">
        {label}
        {note ? ` (${note})` : ""}
      </div>
      <div className="mt-1 text-[22px] leading-7 font-semibold tnum">{paise ? formatAmountShort(paise) : "₹0"}</div>
      <div className="text-xs text-fg-muted tnum">{count} {count === 1 ? "bill" : "bills"}</div>
    </div>
  );
}
function Plain({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[10px] border border-border bg-surface p-4 shadow-card">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="mt-1 text-base font-semibold tnum">{value}</div>
    </div>
  );
}
