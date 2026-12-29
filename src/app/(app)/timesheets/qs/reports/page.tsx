import Link from "next/link";
import { Download } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { run } from "@/lib/services/tasks/result";
import { reportFilters, workReport } from "@/lib/services/tasks/qs";
import { addDaysKey, formatMinutes, istDateKey, TIMESHEET_STATUS_LABEL, type TimesheetStatusKey } from "@/lib/services/tasks/core";
import { FilterBar, FilterDate, FilterSelect, QsTabs } from "@/components/tasks/qs-views";
import { formatShortDate } from "@/components/tasks/shared";
import { TimesheetEmpty } from "@/components/tasks/timesheet-week";
import { QS_KINDS, QS_KIND_DEFS, formatAmountShort, isQsKind } from "@/shared/qs";

export const metadata = { title: "QS reports" };

type Search = { from?: string; to?: string; project?: string; employee?: string; kind?: string; view?: string };
const KEY = /^\d{4}-\d{2}-\d{2}$/;
const validKey = (v: string | undefined) => (v && KEY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : undefined);
const h = (m: number) => (m ? formatMinutes(m) : "");

export default async function QsReportsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await requirePermission(["timesheet.self", "timesheet.team"]);
  const sp = await searchParams;
  const today = istDateKey(new Date());
  const from = validKey(sp.from) ?? `${today.slice(0, 7)}-01`;
  const to = validKey(sp.to) ?? today;
  const projectId = sp.project?.slice(0, 40) || null;
  const employeeId = sp.employee?.slice(0, 40) || null;
  const kind = isQsKind(sp.kind) ? sp.kind : null;
  const view = sp.view === "employee" || sp.view === "matrix" || sp.view === "lines" || sp.view === "items" ? sp.view : "project";
  const [filters, r] = await Promise.all([reportFilters(ctx), run(() => workReport(ctx, { fromKey: from, toKey: to, projectId, employeeId, kind }))]);

  const qs = (extra: Record<string, string>) => new URLSearchParams({ from, to, ...(projectId ? { project: projectId } : {}), ...(employeeId ? { employee: employeeId } : {}), ...(kind ? { kind } : {}), ...extra }).toString();
  const lastMonthStart = `${addDaysKey(`${today.slice(0, 7)}-01`, -1).slice(0, 7)}-01`;
  const lastMonthEnd = addDaysKey(`${today.slice(0, 7)}-01`, -1);

  return (
    <div>
      <PageHeader
        title="QS reports"
        description={r.ok && !r.data.seesAll ? "Work by project and by person for you and your team, from timesheets." : "Work by project and by person, from timesheets."}
        actions={
          <a href={`/timesheets/qs/reports/export?${qs({})}`} className={buttonVariants({ variant: "secondary" })}>
            <Download /> Download Excel
          </a>
        }
      />
      <QsTabs active="/timesheets/qs/reports" />
      <FilterBar action="/timesheets/qs/reports" reset={!!(projectId || employeeId || kind || sp.from || sp.to)}>
        <input type="hidden" name="view" value={view} />
        <FilterDate label="From" name="from" value={from} />
        <FilterDate label="To" name="to" value={to} />
        <FilterSelect label="Project" name="project" value={projectId ?? ""} options={[{ value: "", label: "All projects" }, ...filters.projects.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))]} />
        <FilterSelect label="Person" name="employee" value={employeeId ?? ""} options={[{ value: "", label: filters.seesAll ? "Everyone" : "Me and my team" }, ...filters.people.map((p) => ({ value: p.id, label: p.name }))]} />
        <FilterSelect label="Type of work" name="kind" value={kind ?? ""} options={[{ value: "", label: "All work" }, ...QS_KINDS.map((k) => ({ value: k, label: QS_KIND_DEFS[k].short }))]} />
      </FilterBar>
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <Link className="text-primary hover:underline" href={`/timesheets/qs/reports?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(qs({ view }))), from: `${today.slice(0, 7)}-01`, to: today })}`}>
          This month
        </Link>
        <span className="text-fg-muted">·</span>
        <Link className="text-primary hover:underline" href={`/timesheets/qs/reports?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(qs({ view }))), from: lastMonthStart, to: lastMonthEnd })}`}>
          Last month
        </Link>
      </div>

      {!r.ok ? (
        <TimesheetEmpty title={r.error} />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Hours logged" value={formatMinutes(r.data.total.minutes)} />
            <Tile label="Approved" value={formatMinutes(r.data.total.approved)} />
            <Tile label="Waiting for approval" value={formatMinutes(r.data.total.pending)} />
            <Tile label="Not submitted yet" value={formatMinutes(r.data.total.draft)} />
          </div>
          {r.data.showCost && (
            <p className="mb-4 text-sm text-fg-muted">
              QS staff cost for this period: <b className="font-semibold text-fg tnum">{formatAmountShort(r.data.totalCostPaise)}</b>, from salary ÷ standard hours.
              {r.data.costMissing.length ? ` No salary on file for ${r.data.costMissing.slice(0, 5).join(", ")}${r.data.costMissing.length > 5 ? ` and ${r.data.costMissing.length - 5} more` : ""}, so their time counts as ₹0.` : ""}
            </p>
          )}
          {Object.keys(r.data.total.byKind).length > 0 && (
            <Card className="mb-4 p-4">
              <div className="mb-2 text-sm font-medium">By type of work</div>
              <ul className="flex flex-col gap-2">
                {r.data.kinds.map((k) => {
                  const m = r.data.total.byKind[k.key] ?? 0;
                  const pct = r.data.total.minutes ? Math.round((m / r.data.total.minutes) * 100) : 0;
                  return (
                    <li key={k.key} className="grid grid-cols-[9rem_1fr_5rem] items-center gap-3 text-sm">
                      <span className="truncate">{k.label}</span>
                      <span className="h-2 overflow-hidden rounded-full bg-subtle">
                        <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                      </span>
                      <span className="text-right font-semibold tnum">{formatMinutes(m)}</span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          <nav aria-label="Report view" className="mb-3 flex flex-wrap gap-1">
            {(
              [
                ["project", "Project-wise"],
                ["employee", "Employee-wise"],
                ["matrix", "Employee × project"],
                ["items", r.data.showCost ? "Cost per bill and item" : "Hours per bill and item"],
                ["lines", "Every line"],
              ] as const
            ).map(([k, label]) => (
              <Link key={k} href={`/timesheets/qs/reports?${qs({ view: k })}`} aria-current={view === k ? "page" : undefined} className={buttonVariants({ variant: view === k ? "primary" : "secondary", size: "sm" })}>
                {label}
              </Link>
            ))}
          </nav>

          {view === "project" && (
            <Card className="overflow-hidden">
              <Table stack>
                <THead>
                  <tr>
                    <TH>Project</TH>
                    <TH className="text-right">People</TH>
                    {r.data.kinds.map((k) => (
                      <TH key={k.key} className="text-right">
                        {k.label}
                      </TH>
                    ))}
                    <TH className="text-right">Approved</TH>
                    {r.data.showCost && <TH className="text-right">Staff cost</TH>}
                    <TH className="text-right">Total</TH>
                  </tr>
                </THead>
                <TBody>
                  {r.data.byProject.map((p) => (
                    <TR key={p.id ?? "none"}>
                      <TD>
                        {p.id ? (
                          <Link className="font-medium hover:text-primary" href={`/timesheets/qs/reports?${qs({ view: "employee", project: p.id })}`}>
                            {p.name}
                          </Link>
                        ) : (
                          <span className="text-fg-muted">{p.name}</span>
                        )}
                      </TD>
                      <TD label="People" className="text-right tnum">
                        {p.people}
                      </TD>
                      {r.data.kinds.map((k) => (
                        <TD key={k.key} label={k.label} className="text-right tnum">
                          {h(p.byKind[k.key] ?? 0)}
                        </TD>
                      ))}
                      <TD label="Approved" className="text-right tnum">
                        {h(p.approved)}
                      </TD>
                      {r.data.showCost && (
                        <TD label="Staff cost" className="text-right tnum">
                          {p.costPaise ? formatAmountShort(p.costPaise) : ""}
                        </TD>
                      )}
                      <TD label="Total" className="text-right font-semibold tnum">
                        {formatMinutes(p.minutes)}
                      </TD>
                    </TR>
                  ))}
                  {!r.data.byProject.length && <EmptyRow cols={4 + r.data.kinds.length} />}
                </TBody>
              </Table>
            </Card>
          )}

          {view === "employee" && (
            <Card className="overflow-hidden">
              <Table stack>
                <THead>
                  <tr>
                    <TH>Person</TH>
                    <TH className="text-right">Projects</TH>
                    {r.data.kinds.map((k) => (
                      <TH key={k.key} className="text-right">
                        {k.label}
                      </TH>
                    ))}
                    <TH className="text-right">Approved</TH>
                    <TH className="text-right">Waiting</TH>
                    {r.data.showCost && <TH className="text-right">Staff cost</TH>}
                    <TH className="text-right">Total</TH>
                  </tr>
                </THead>
                <TBody>
                  {r.data.byEmployee.map((p) => (
                    <TR key={p.id}>
                      <TD>
                        <Link className="font-medium hover:text-primary" href={`/timesheets/qs/reports?${qs({ view: "lines", employee: p.id })}`}>
                          {p.name}
                        </Link>
                        <div className="text-xs text-fg-muted">
                          {p.code}
                          {p.department ? ` · ${p.department}` : ""}
                        </div>
                      </TD>
                      <TD label="Projects" className="text-right tnum">
                        {p.projects}
                      </TD>
                      {r.data.kinds.map((k) => (
                        <TD key={k.key} label={k.label} className="text-right tnum">
                          {h(p.byKind[k.key] ?? 0)}
                        </TD>
                      ))}
                      <TD label="Approved" className="text-right tnum">
                        {h(p.approved)}
                      </TD>
                      <TD label="Waiting" className="text-right tnum">
                        {h(p.pending)}
                      </TD>
                      {r.data.showCost && (
                        <TD label="Staff cost" className="text-right tnum">
                          {p.costPaise ? formatAmountShort(p.costPaise) : ""}
                        </TD>
                      )}
                      <TD label="Total" className="text-right font-semibold tnum">
                        {formatMinutes(p.minutes)}
                      </TD>
                    </TR>
                  ))}
                  {!r.data.byEmployee.length && <EmptyRow cols={5 + r.data.kinds.length} />}
                </TBody>
              </Table>
            </Card>
          )}

          {view === "items" && (
            <Card className="overflow-hidden">
              <Table stack>
                <THead>
                  <tr>
                    <TH>Bill or item</TH>
                    <TH>Project</TH>
                    <TH className="text-right">People</TH>
                    <TH className="text-right">Hours</TH>
                    {r.data.showCost && <TH className="text-right">QS staff cost</TH>}
                  </tr>
                </THead>
                <TBody>
                  {r.data.byItem.map((i) => (
                    <TR key={i.id}>
                      <TD>
                        <Link className="font-medium hover:text-primary" href={`/timesheets/qs/${i.id}`}>
                          {i.label}
                        </Link>
                        {i.party && <div className="text-xs text-fg-muted">{i.party}</div>}
                      </TD>
                      <TD label="Project">{i.project}</TD>
                      <TD label="People" className="text-right tnum">
                        {i.people}
                      </TD>
                      <TD label="Hours" className="text-right font-semibold tnum">
                        {formatMinutes(i.minutes)}
                      </TD>
                      {r.data.showCost && (
                        <TD label="QS staff cost" className="text-right tnum">
                          {i.costPaise ? formatAmountShort(i.costPaise) : ""}
                        </TD>
                      )}
                    </TR>
                  ))}
                  {!r.data.byItem.length && <EmptyRow cols={5} />}
                </TBody>
              </Table>
            </Card>
          )}

          {view === "matrix" && (
            <Card className="overflow-hidden">
              <Table>
                <THead>
                  <tr>
                    <TH className="sticky left-0 bg-subtle">Person</TH>
                    {r.data.matrix.projects.map((p) => (
                      <TH key={p.id || "none"} className="text-right">
                        {p.name}
                      </TH>
                    ))}
                    <TH className="text-right">Total</TH>
                  </tr>
                </THead>
                <TBody>
                  {r.data.matrix.rows.map((row) => (
                    <TR key={row.id}>
                      <TD className="sticky left-0 bg-surface font-medium">{row.name}</TD>
                      {row.cells.map((c, i) => (
                        <TD key={i} className="text-right tnum">
                          {h(c)}
                        </TD>
                      ))}
                      <TD className="text-right font-semibold tnum">{formatMinutes(row.minutes)}</TD>
                    </TR>
                  ))}
                  {!r.data.matrix.rows.length && <EmptyRow cols={2 + r.data.matrix.projects.length} />}
                </TBody>
              </Table>
            </Card>
          )}

          {view === "lines" && (
            <Card className="overflow-hidden">
              <Table stack>
                <THead>
                  <tr>
                    <TH>Date</TH>
                    <TH>Person</TH>
                    <TH>Project</TH>
                    <TH>Type</TH>
                    <TH>Item and what they did</TH>
                    <TH className="text-right">Hours</TH>
                    <TH>Status</TH>
                  </tr>
                </THead>
                <TBody>
                  {r.data.lines.slice(0, 500).map((l) => (
                    <TR key={l.id}>
                      <TD className="tnum">{formatShortDate(l.date)}</TD>
                      <TD label="Person">{l.name}</TD>
                      <TD label="Project">{l.project}</TD>
                      <TD label="Type">{l.workType}</TD>
                      <TD label="Item">
                        <div className="font-medium">{l.item}</div>
                        {(l.stage || l.note) && <div className="text-xs text-fg-muted">{[l.stage ? `Moved to ${l.stage}` : null, l.note].filter(Boolean).join(" · ")}</div>}
                      </TD>
                      <TD label="Hours" className="text-right tnum">
                        {formatMinutes(l.minutes)}
                      </TD>
                      <TD label="Status">{TIMESHEET_STATUS_LABEL[l.status as TimesheetStatusKey] ?? l.status}</TD>
                    </TR>
                  ))}
                  {!r.data.lines.length && <EmptyRow cols={7} />}
                </TBody>
              </Table>
              {r.data.lines.length > 500 && <p className="border-t border-border px-4 py-3 text-sm text-fg-muted">Showing the first 500 of {r.data.lines.length} lines. Download Excel for all of them.</p>}
            </Card>
          )}
        </>
      )}
      <p className="mt-3 text-xs text-fg-muted">
        {formatShortDate(from, true)} to {formatShortDate(to, true)}. Withdrawn timesheets are left out.
      </p>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[10px] border border-border bg-surface p-4 shadow-card">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="mt-0.5 text-[20px] leading-7 font-semibold tnum">{value}</div>
    </div>
  );
}

function EmptyRow({ cols }: { cols: number }) {
  return (
    <tr>
      <td colSpan={cols} className="px-4 py-10 text-center text-sm text-fg-muted">
        No time logged for these filters.
      </td>
    </tr>
  );
}
