import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { Card, CardHeader } from "@/components/ui/card";
import { DetailItem, PageHeader } from "@/components/ui/misc";
import { run } from "@/lib/services/tasks/result";
import { itemDetail, registerLookups } from "@/lib/services/tasks/qs";
import { formatMinutes, TIMESHEET_STATUS_LABEL, type TimesheetStatusKey } from "@/lib/services/tasks/core";
import { KindChip, StagePill } from "@/components/tasks/qs-views";
import { QsItemButton, QsStageControl } from "@/components/tasks/qs-register";
import { formatShortDate } from "@/components/tasks/shared";
import { istDateTime } from "@/components/tasks/timesheet-common";
import { TimesheetEmpty } from "@/components/tasks/timesheet-week";
import { BillingPanel, FilesPanel, PointsPanel } from "@/components/tasks/qs-item-extras";
import { formatAmountShort } from "@/shared/qs";

export const metadata = { title: "QS item" };

const back = (
  <Link href="/timesheets/qs/register" className="mb-1 inline-flex min-h-8 items-center gap-1 text-sm text-fg-muted hover:text-primary">
    <ChevronLeft className="size-4" aria-hidden /> QS register
  </Link>
);

export default async function QsItemPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission(["timesheet.self", "timesheet.team"]);
  const { id } = await params;
  const r = await run(() => itemDetail(ctx, id.slice(0, 40)));
  if (!r.ok) {
    return (
      <div>
        <PageHeader back={back} title="QS item" />
        <TimesheetEmpty title={r.error} />
      </div>
    );
  }
  const { item, project, events, entries, byPerson, totalMinutes, points, attachments, billing, workOrder, bills, cost } = r.data;
  const lookups = item.canEdit ? await registerLookups(ctx) : null;
  const costById = new Map((cost?.byPerson ?? []).map((c) => [c.id, c.paise]));
  const auditorOnly = ctx.roles.includes("AUDITOR") && !can(ctx.roles, "timesheet.team");

  return (
    <div>
      <PageHeader
        back={back}
        title={item.label}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <KindChip kind={item.kind} /> {project ? `${project.name} (${project.code})` : ""} <StagePill label={item.stageLabel} done={item.done} overdue={item.overdue} />
          </span>
        }
        actions={
          lookups ? (
            <QsItemButton
              lookups={lookups}
              item={{ id: item.id, projectId: item.projectId, kind: item.kind, refNo: item.refNo, title: item.title, party: item.party, amountPaise: item.amountPaise, certifiedPaise: item.certifiedPaise, stage: item.stage, periodLabel: item.periodLabel, dueDate: item.dueDate, meetingAt: item.meetingAt, ownerEmployeeId: item.ownerEmployeeId, workOrderId: item.workOrderId, notes: item.notes, actionPoints: item.actionPoints }}
            />
          ) : null
        }
      />

      <div className="grid gap-3 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-3">
          <Card className="p-4">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <DetailItem label="Type" value={item.kindLabel} />
              {item.party && <DetailItem label="Party" value={item.party} />}
              {item.amountPaise !== null && <DetailItem label="Amount" value={formatAmountShort(item.amountPaise)} />}
              {item.certifiedPaise !== null && <DetailItem label="Certified" value={formatAmountShort(item.certifiedPaise)} />}
              {item.periodLabel && <DetailItem label="Period" value={item.periodLabel} />}
              {item.dueDate && <DetailItem label="Due" value={formatShortDate(item.dueDate, true)} />}
              {item.meetingAt && <DetailItem label="Meeting" value={istDateTime(item.meetingAt)} />}
              <DetailItem label="Looks after it" value={item.owner?.name ?? "Nobody yet"} />
              <DetailItem label="Hours booked" value={formatMinutes(totalMinutes)} />
              {cost && <DetailItem label="QS staff cost" value={cost.totalPaise ? formatAmountShort(cost.totalPaise) : "No salary on file"} />}
              <DetailItem label={item.done ? "Finished" : "At this stage since"} value={`${formatShortDate(item.stageSince, true)}${item.stuckDays !== null ? ` (${item.stuckDays} days, stuck)` : ""}`} />
            </div>
            {item.notes && (
              <div className="mt-4">
                <div className="text-xs text-fg-muted">{item.kind === "MEETING" ? "Minutes" : "Notes"}</div>
                <p className="mt-1 text-sm whitespace-pre-line">{item.notes}</p>
              </div>
            )}
            {item.actionPoints && (
              <div className="mt-4">
                <div className="text-xs text-fg-muted">Action points (notes)</div>
                <p className="mt-1 text-sm whitespace-pre-line">{item.actionPoints}</p>
              </div>
            )}
          </Card>

          {(item.kind === "MEETING" || points.length > 0) && <PointsPanel itemId={item.id} points={points} people={lookups?.people ?? null} me={ctx.employee?.id ?? null} canEdit={item.canEdit} />}

          <Card>
            <CardHeader title="Work logged on it" description="From timesheets" />
            {entries.length ? (
              <ul className="divide-y divide-border">
                {entries.map((e) => (
                  <li key={e.id} className="flex flex-col gap-0.5 px-4 py-2.5 sm:flex-row sm:items-start sm:gap-4">
                    <div className="shrink-0 text-xs text-fg-muted sm:w-40">
                      <span className="font-medium text-fg tnum">{formatShortDate(e.workDate, true)}</span>
                      <span className="block">{e.person}</span>
                    </div>
                    <div className="min-w-0 flex-1 text-sm">
                      {e.note || "No note"}
                      {e.stage && <div className="text-xs text-fg-muted">Moved to {e.stage}</div>}
                    </div>
                    <div className="shrink-0 text-right text-sm sm:w-28">
                      <span className="font-semibold tnum">{formatMinutes(e.minutes)}</span>
                      <span className="block text-xs text-fg-muted">{TIMESHEET_STATUS_LABEL[e.status as TimesheetStatusKey] ?? e.status}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-6 text-sm text-fg-muted">No time logged on it yet.</p>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-3">
          {item.canEdit && (
            <Card className="p-4">
              <QsStageControl itemId={item.id} kind={item.kind} stage={item.stage} />
            </Card>
          )}
          <BillingPanel isWorkOrder={item.kind === "WORK_ORDER"} billing={billing} workOrder={workOrder} bills={bills} />
          <FilesPanel itemId={item.id} files={attachments} canAdd={!auditorOnly} canRemoveAll={item.canEdit} meUserId={ctx.user.id} />
          {byPerson.length > 0 && (
            <Card>
              <CardHeader title="Hours by person" description={cost ? "With staff cost from salary" : undefined} />
              <ul className="divide-y divide-border">
                {byPerson.map((p) => (
                  <li key={p.id} className="flex justify-between px-4 py-2 text-sm">
                    <span>{p.name}</span>
                    <span className="text-right">
                      <span className="font-semibold tnum">{formatMinutes(p.minutes)}</span>
                      {cost && costById.get(p.id) ? <span className="block text-xs text-fg-muted tnum">{formatAmountShort(costById.get(p.id)!)}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card>
            <CardHeader title="History" />
            <ol className="flex flex-col gap-3 p-4">
              {events.map((e) => (
                <li key={e.id} className="border-l-2 border-border pl-3 text-sm">
                  <div className="font-medium">{e.from ? `${e.from} → ${e.to}` : e.to}</div>
                  <div className="text-xs text-fg-muted">
                    {e.by ?? "Someone"} · {istDateTime(e.at)}
                    {e.fromTimesheet ? " · from a timesheet line" : ""}
                  </div>
                  {e.note && <p className="mt-0.5 text-fg-muted">{e.note}</p>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}
