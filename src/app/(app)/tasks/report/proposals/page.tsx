import Link from "next/link";
import { forbidden } from "next/navigation";
import { Eye, Inbox, UserRoundX } from "lucide-react";
import { requireContext } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { pendingProposals, projectsByIds } from "@/lib/services/tasks/tasks";
import { shiftInfo } from "@/lib/services/tasks/people";
import { getTaskSettings } from "@/lib/services/tasks/settings";
import { addDaysKey, istAt, istDateKey, istTime } from "@/lib/services/tasks/core";
import { canAssignTasks, canOpenReport, reportNav } from "@/lib/services/tasks/ui-report";
import { ReportNav, istClock, plural, weekdayDate } from "@/components/tasks/report-shared";
import { ProposalCard, type ProposalView } from "@/components/tasks/report-proposals";

export const metadata = { title: "Proposed tasks" };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "just now", "5 minutes ago", "3 hours ago", "yesterday", "4 days ago", "on 12 Nov". */
function ago(at: Date, now: Date): string {
  const mins = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${plural(mins, "minute")} ago`;
  const hours = Math.floor(mins / 60);
  const today = istDateKey(now);
  const key = istDateKey(at);
  if (key === today) return `${plural(hours, "hour")} ago`;
  if (key === addDaysKey(today, -1)) return "yesterday";
  const days = Math.max(2, Math.round((istAt(today, "00:00").getTime() - istAt(key, "00:00").getTime()) / 86400_000));
  if (days < 7) return `${days} days ago`;
  return `on ${weekdayDate(key).slice(5)}`;
}

export default async function ProposalsPage() {
  const ctx = await requireContext();
  if (!canOpenReport(ctx)) forbidden();
  const nav = await reportNav(ctx);

  const header = <PageHeader title="Proposed tasks" description="Tasks your team suggested for themselves. Approve to add them to their list, or say why not." />;

  if (!canAssignTasks(ctx)) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <ReportNav active="proposals" items={nav} />
        <Card>
          <EmptyState
            icon={ctx.employee ? Eye : UserRoundX}
            title={
              ctx.employee
                ? "Proposals go to each person's supervisor to decide. You can see all work on the board."
                : "Deciding proposals needs an employee record. Ask HR Admin to link your account to your profile."
            }
            action={
              <Button asChild variant="secondary">
                <Link href="/tasks/report">Open board</Link>
              </Button>
            }
          />
        </Card>
      </div>
    );
  }

  const now = new Date();
  const today = istDateKey(now);
  const { rows, people } = await pendingProposals(ctx);
  const assigneeIds = [...new Set(rows.map((r) => r.assigneeEmployeeId))];
  const [projects, shifts, settings, notes] = await Promise.all([
    projectsByIds(ctx.tenant.id, rows.map((r) => r.projectId)),
    assigneeIds.length ? shiftInfo(ctx.tenant.id, assigneeIds, now) : Promise.resolve(new Map<string, { shiftEnd: string | null }>()),
    getTaskSettings(ctx.tenant.id),
    rows.length
      ? prisma.task.findMany({ where: { tenantId: ctx.tenant.id, id: { in: rows.map((r) => r.id) } }, select: { id: true, description: true } })
      : Promise.resolve([] as { id: string; description: string | null }[]),
  ]);
  const descById = new Map(notes.map((n) => [n.id, n.description?.trim() || null]));
  const managerNames = new Map([...people.values()].map((p) => [p.id, p.name]));
  const myId = ctx.employee?.id ?? null;

  const proposals: ProposalView[] = rows.map((r) => {
    const person = people.get(r.assigneeEmployeeId);
    const sh = shifts.get(r.assigneeEmployeeId)?.shiftEnd;
    const end = sh && TIME_RE.test(sh) ? sh : TIME_RE.test(settings.defaultDueTime) ? settings.defaultDueTime : "18:30";

    // Start the approve form on their suggested due time if it's still ahead, else today (or tomorrow) at their shift end.
    let dueDate: string;
    let dueTime: string;
    if (r.dueAt && r.dueAt.getTime() > now.getTime()) {
      dueDate = istDateKey(r.dueAt);
      dueTime = istTime(r.dueAt);
    } else {
      dueDate = istAt(today, end).getTime() > now.getTime() + 15 * 60_000 ? today : addDaysKey(today, 1);
      dueTime = end;
    }

    const proposedDue = r.dueAt ? `${weekdayDate(istDateKey(r.dueAt))}, ${istClock(r.dueAt)}${r.dueAt.getTime() <= now.getTime() ? " (already passed)" : ""}` : null;

    const notesParts: string[] = [];
    if (person?.managerId && person.managerId !== myId) {
      const mgr = managerNames.get(person.managerId);
      notesParts.push(mgr ? `Reports to ${mgr}.` : "In your wider team.");
    }
    const desc = descById.get(r.id);
    if (desc) notesParts.push(desc.length > 280 ? `${desc.slice(0, 277)}…` : desc);

    const project = r.projectId ? projects.get(r.projectId) : undefined;
    return {
      id: r.id,
      title: r.title,
      personName: person?.name ?? "Someone in your team",
      personPhoto: person?.photoUrl ?? null,
      personSub: person ? [person.designation, person.department].filter(Boolean).join(" · ") || person.code : null,
      managerNote: notesParts.length ? notesParts.join(" ") : null,
      proposedAgo: ago(r.createdAt, now),
      priority: r.priority,
      dueDate,
      dueTime,
      proposedDue,
      project: project ? `${project.code} · ${project.name}` : null,
      checklist: r.checklist.length,
      attachments: r._count.attachments,
    };
  });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Proposed tasks"
        description={
          proposals.length
            ? `${plural(proposals.length, "proposal")} waiting for you, oldest first.`
            : "Tasks your team suggested for themselves. Approve to add them to their list, or say why not."
        }
      />
      <ReportNav active="proposals" items={nav} />

      {proposals.length === 0 ? (
        <Card>
          <EmptyState icon={Inbox} title="Nothing to review. When someone in your team proposes a task, it shows up here." />
        </Card>
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2" aria-label="Proposals">
            {proposals.map((p) => (
              <li key={p.id} className="flex flex-col [&>*]:flex-1">
                <ProposalCard p={p} today={today} />
              </li>
            ))}
          </ul>
          <p className="text-center text-xs text-fg-muted">Approving makes it an assigned task with you as the checker. They&apos;re told either way.</p>
        </>
      )}
    </div>
  );
}
