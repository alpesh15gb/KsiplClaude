import Link from "next/link";
import { requirePermission } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { listItems, registerLookups } from "@/lib/services/tasks/qs";
import { formatMinutes } from "@/lib/services/tasks/core";
import { FilterBar, FilterSelect, KindChip, QsTabs, StagePill } from "@/components/tasks/qs-views";
import { QsItemButton } from "@/components/tasks/qs-register";
import { formatShortDate } from "@/components/tasks/shared";
import { QS_KINDS, QS_KIND_DEFS, formatAmountShort, isQsKind, qsStages } from "@/shared/qs";

export const metadata = { title: "QS register" };

type Search = { project?: string; kind?: string; stage?: string; open?: string; q?: string; owner?: string; overdue?: string };

export default async function QsRegisterPage({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await requirePermission(["timesheet.self", "timesheet.team"]);
  const sp = await searchParams;
  const kind = isQsKind(sp.kind) ? sp.kind : "";
  const open = sp.open === "closed" || sp.open === "all" ? sp.open : "open";
  const filter = { projectId: sp.project?.slice(0, 40) || null, kind: kind || null, stage: kind ? sp.stage?.slice(0, 30) || null : null, open, q: sp.q?.slice(0, 80) || null, ownerId: sp.owner?.slice(0, 40) || null, overdue: sp.overdue === "1" } as const;
  const [rows, lookups] = await Promise.all([listItems(ctx, filter), registerLookups(ctx)]);
  const filtered = !!(filter.projectId || filter.kind || filter.q || filter.ownerId || filter.overdue || open !== "open");
  const totalAmount = rows.reduce((s, r) => s + (r.amountPaise ?? 0), 0);

  return (
    <div>
      <PageHeader title="QS register" description="Every bill, work order, measurement, program, report and meeting, with its stage and the hours booked on it." actions={<QsItemButton lookups={lookups} defaultKind={kind || undefined} defaultProjectId={filter.projectId ?? undefined} />} />
      <QsTabs active="/timesheets/qs/register" />
      <FilterBar action="/timesheets/qs/register" reset={filtered}>
        <FilterSelect label="Project" name="project" value={filter.projectId ?? ""} options={[{ value: "", label: "All projects" }, ...lookups.projects.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))]} />
        <FilterSelect label="Type" name="kind" value={kind} options={[{ value: "", label: "All types" }, ...QS_KINDS.filter((k) => !QS_KIND_DEFS[k].itemOptional).map((k) => ({ value: k, label: QS_KIND_DEFS[k].short }))]} />
        {kind && <FilterSelect label="Stage" name="stage" value={filter.stage ?? ""} options={[{ value: "", label: "Any stage" }, ...qsStages(kind).map((s) => ({ value: s.key, label: s.label }))]} />}
        <FilterSelect label="Show" name="open" value={open} options={[{ value: "open", label: "Open" }, { value: "closed", label: "Finished" }, { value: "all", label: "All" }]} className="min-w-28" />
        <FilterSelect label="Looks after it" name="owner" value={filter.ownerId ?? ""} options={[{ value: "", label: "Anyone" }, ...lookups.people.map((p) => ({ value: p.id, label: p.name }))]} />
        <label className="flex min-w-48 flex-col gap-1 text-[13px] font-medium">
          Search
          <input type="search" name="q" defaultValue={filter.q ?? ""} placeholder="Number, name or party" className="h-10 rounded-[6px] border border-input bg-surface px-3 text-sm font-normal" />
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" name="overdue" value="1" defaultChecked={filter.overdue} className="size-4" /> Overdue only
        </label>
      </FilterBar>

      <p className="mb-2 text-sm text-fg-muted">
        {rows.length} {rows.length === 1 ? "item" : "items"}
        {totalAmount ? ` · ${formatAmountShort(totalAmount)} in total` : ""}
        {rows.length >= 500 ? " · showing the first 500, narrow the filter to see more" : ""}
      </p>
      <Card className="overflow-hidden">
        <Table stack>
          <THead>
            <tr>
              <TH>Item</TH>
              <TH>Type</TH>
              <TH>Project</TH>
              <TH>Stage</TH>
              <TH className="text-right">Amount</TH>
              <TH>Due</TH>
              <TH>Looks after it</TH>
              <TH className="text-right">Hours</TH>
            </tr>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.id}>
                <TD>
                  <Link href={`/timesheets/qs/${r.id}`} className="font-medium hover:text-primary">
                    {r.label}
                  </Link>
                  {r.party && <div className="text-xs text-fg-muted">{r.party}</div>}
                  {r.workOrder && <div className="text-xs text-fg-muted">Against {r.workOrder.label}</div>}
                </TD>
                <TD label="Type">
                  <KindChip kind={r.kind} />
                </TD>
                <TD label="Project">{r.project?.name ?? ""}</TD>
                <TD label="Stage">
                  <StagePill label={r.stageLabel} done={r.done} overdue={r.overdue} />
                  {r.stuckDays !== null && <div className="mt-0.5 text-xs font-medium text-warning">{r.stuckDays} days at this stage</div>}
                </TD>
                <TD label="Amount" className="text-right tnum">
                  {r.amountPaise ? formatAmountShort(r.amountPaise) : ""}
                  {r.certifiedPaise ? <div className="text-xs text-fg-muted">{formatAmountShort(r.certifiedPaise)} certified</div> : null}
                  {r.billing && r.billing.valuePaise !== null ? (
                    <div className={`text-xs ${r.billing.overBilled ? "font-medium text-danger" : "text-fg-muted"}`}>
                      {formatAmountShort(r.billing.billedPaise)} billed{r.billing.overBilled ? ", past value" : `, ${formatAmountShort(r.billing.balancePaise)} left`}
                    </div>
                  ) : null}
                </TD>
                <TD label="Due" className="tnum">
                  {r.dueDate ? formatShortDate(r.dueDate, true) : ""}
                </TD>
                <TD label="Looks after it">{r.owner?.name ?? ""}</TD>
                <TD label="Hours" className="text-right tnum">
                  {r.minutes ? formatMinutes(r.minutes) : ""}
                  {r.lastWorked && <div className="text-xs text-fg-muted">last {formatShortDate(r.lastWorked)}</div>}
                </TD>
              </TR>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-sm text-fg-muted">
                  {filtered ? "Nothing matches these filters." : "The register is empty. Add the bills, work orders and reports your team is working on."}
                </td>
              </tr>
            )}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}
