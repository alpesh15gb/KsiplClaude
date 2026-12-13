import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, Clock, X, CircleSlash, FileWarning } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { PageHeader, DetailItem } from "@/components/ui/misc";
import { Avatar } from "@/components/ui/avatar";
import { getRequest } from "@/lib/services/leave/requests";
import { fmtDate, fmtDays, fmtRange, fmtWeekday, fmtDayMonth } from "@/lib/services/leave/engine/dates";
import { LeaveStatus, TypeBadge, portionText } from "@/components/leave/bits";
import { RequestActions } from "./request-actions";
import { cn } from "@/lib/utils";
import { can } from "@/lib/rbac";

export const metadata = { title: "Leave request" };

const dt = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(iso));

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireRoute("/leave");
  const res = await getRequest(ctx, id);
  if (!res.ok) notFound();
  const r = res.data;
  const mine = r.employee.id === ctx.actor.employeeId;
  const half = portionText(r.fromPortion, r.toPortion, r.from, r.to);
  const orders = r.approval ? [...new Set(r.approval.steps.map((s) => s.order))] : [];

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader
        back={<Link href={mine ? "/leave" : "/leave/approvals"} className="mb-2 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> {mine ? "My leave" : "Approvals"}</Link>}
        title={r.kind === "CANCEL" ? `Cancel ${r.type.name.toLowerCase()}` : r.type.name}
        description={`${fmtRange(r.from, r.to, true)}${half ? ` (${half})` : ""} · ${fmtDays(r.days)}`}
        actions={<LeaveStatus status={r.status} kind={r.kind} />}
      />

      <Card className="p-4">
        <div className="flex items-center gap-3">
          <Avatar name={r.employee.name} src={r.employee.photoUrl} size={44} />
          <div className="min-w-0 flex-1">
            <div className="font-medium">{mine ? "You" : r.employee.name}</div>
            <div className="truncate text-xs text-fg-muted">{[r.employee.code, r.employee.designation].filter(Boolean).join(" · ")}</div>
          </div>
          <TypeBadge code={r.type.code} colour={r.type.colour} />
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
          <DetailItem label="Applied" value={dt(r.appliedOn)} />
          <DetailItem label="Paid" value={r.type.isPaid ? "Yes" : "No, loss of pay"} />
          <DetailItem label="Applied by" value={r.appliedByHr ? "HR on their behalf" : "Self"} />
          <DetailItem className="col-span-2 sm:col-span-3" label="Reason" value={r.reason || "No reason given"} />
          {r.decisionComment && <DetailItem className="col-span-2 sm:col-span-3" label="Approver's note" value={r.decisionComment} />}
        </dl>
        {r.docDueDate && (
          <p className="mt-4 flex items-start gap-2 rounded-[10px] bg-warning-soft px-3 py-2 text-sm text-warning">
            <FileWarning className="mt-0.5 size-4 shrink-0" /> A supporting document is due by {fmtDate(r.docDueDate)}{r.documentIds.length ? ". One is attached." : "."}
          </p>
        )}
      </Card>

      <RequestActions
        id={r.id}
        approvalId={r.approval?.id ?? null}
        canWithdraw={r.canWithdraw}
        canCancel={r.canCancel}
        canDecide={r.canDecide}
        isApprover={!!r.approval?.steps.some((s) => s.approverId === ctx.actor.employeeId && s.status === "WAITING")}
        hrOverride={!mine && can(ctx.roles, "leave.manage")}
        cancellableDates={r.cancellableDates}
        name={mine ? null : r.employee.name.split(" ")[0]}
        days={r.days}
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold">Days</h2>
          <ul className="flex flex-col divide-y divide-border text-sm">
            {r.dayLines.map((d) => (
              <li key={d.date} className={cn("flex items-center justify-between py-2", d.status !== "ACTIVE" && "text-fg-muted line-through")}>
                <span><span className="inline-block w-10 text-fg-muted">{fmtWeekday(d.date).slice(0, 3)}</span>{fmtDayMonth(d.date)}</span>
                <span className="text-xs text-fg-muted">
                  {d.isOff ? "Weekly off or holiday" : d.isSandwich ? "Counted (sandwich rule)" : d.portion === "FIRST_HALF" ? "First half" : d.portion === "SECOND_HALF" ? "Second half" : "Full day"}
                  {d.status !== "ACTIVE" ? " · cancelled" : ""}
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold">Approval</h2>
          {!r.approval ? (
            <p className="text-sm text-fg-muted">{r.status === "APPROVED" ? "Approved straight away. No approval was needed." : "No approval route."}</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {orders.map((o) => (
                <li key={o} className="flex flex-col gap-2">
                  {r.approval!.steps.filter((s) => s.order === o).map((s) => {
                    const Icon = s.status === "APPROVED" ? Check : s.status === "REJECTED" ? X : s.status === "SKIPPED" ? CircleSlash : Clock;
                    const tone = s.status === "APPROVED" ? "bg-success-soft text-success" : s.status === "REJECTED" ? "bg-danger-soft text-danger" : s.status === "SKIPPED" ? "bg-subtle text-fg-muted" : "bg-warning-soft text-warning";
                    return (
                      <div key={`${s.order}-${s.approverId}`} className="flex items-start gap-3">
                        <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full", tone)}><Icon className="size-4" /></span>
                        <div className="min-w-0 text-sm">
                          <div className="font-medium">{s.approverId === ctx.actor.employeeId ? "You" : s.name}</div>
                          <div className="text-xs text-fg-muted">
                            {s.status === "WAITING" ? (r.approval!.status === "PENDING" ? "Waiting" : "Not needed") : s.status === "SKIPPED" ? "Skipped" : `${s.status === "APPROVED" ? "Approved" : "Rejected"}${s.decidedAt ? ` on ${dt(s.decidedAt)}` : ""}`}
                          </div>
                          {s.comment && <div className="mt-1 rounded-[6px] bg-subtle px-2 py-1 text-xs">{s.comment}</div>}
                        </div>
                      </div>
                    );
                  })}
                </li>
              ))}
            </ol>
          )}
          {r.children.length > 0 && (
            <div className="mt-4 border-t border-border pt-3 text-sm">
              <div className="mb-1 text-xs text-fg-muted">Cancellations</div>
              {r.children.map((c) => (
                <Link key={c.id} href={`/leave/requests/${c.id}`} className="flex items-center justify-between py-1 hover:underline">
                  <span>{fmtDays(c.days)} on {dt(c.createdAt)}</span>
                  <LeaveStatus status={c.status} kind="CANCEL" />
                </Link>
              ))}
            </div>
          )}
          {r.parentId && <Link href={`/leave/requests/${r.parentId}`} className="mt-3 block text-sm text-primary hover:underline">Open the original request</Link>}
        </Card>
      </div>
    </div>
  );
}
