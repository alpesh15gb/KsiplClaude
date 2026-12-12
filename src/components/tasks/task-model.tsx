// Plain view models for the Tasks screens: server pages turn Prisma rows into
// these JSON-safe shapes (no Decimal, no Map), client components render them.
// Pure, no hooks, no server imports (types only).
import type { TaskListRow } from "@/lib/services/tasks/tasks";
import type { PersonLite } from "@/lib/services/tasks/people";
import { addDaysKey, istDateKey, istTime, lateLabel, type TaskStatusKey } from "@/lib/services/tasks/core";
import { formatShortDate, to12h } from "./shared";

export type PersonVM = { id: string; name: string; photoUrl: string | null; designation: string | null; code?: string };

export type TaskRowVM = {
  id: string;
  title: string;
  status: TaskStatusKey;
  priority: "LOW" | "NORMAL" | "HIGH";
  origin: "ASSIGNED" | "PERSONAL" | "PROPOSED" | "RECURRING" | "IMPORTED";
  dueAt: string | null;
  originalDueAt: string | null;
  doneAt: string | null;
  startDate: string | null;
  isNew: boolean;
  project: string | null;
  from: PersonVM | null;
  checklistDone: number;
  checklistTotal: number;
  checklistRequired: boolean;
  proofRequired: boolean;
  verificationRequired: boolean;
  blockedReason: string | null;
  estimatedMinutes: number | null;
  loggedMinutes: number;
  attachments: number;
  comments: number;
  carryForwardCount: number;
  reopenCount: number;
  proposalPending: boolean;
  recurring: boolean;
  category: { name: string; colour: string } | null;
};

export const personVM = (p: PersonLite | undefined | null): PersonVM | null =>
  p ? { id: p.id, name: p.name, photoUrl: p.photoUrl, designation: p.designation, code: p.code } : null;

export function toRowVM(
  t: TaskListRow,
  projects: Map<string, { id: string; code: string; name: string }>,
  people: Map<string, PersonLite>,
  myId: string,
): TaskRowVM {
  const project = t.projectId ? projects.get(t.projectId) : undefined;
  const fromSelf = t.assignedByEmployeeId === myId;
  return {
    id: t.id,
    title: t.title,
    status: t.status as TaskStatusKey,
    priority: t.priority,
    origin: t.origin,
    dueAt: t.dueAt?.toISOString() ?? null,
    originalDueAt: t.originalDueAt?.toISOString() ?? null,
    doneAt: t.doneAt?.toISOString() ?? null,
    startDate: t.startDate ? t.startDate.toISOString().slice(0, 10) : null,
    isNew: !t.seenAt && t.origin !== "PERSONAL" && t.origin !== "PROPOSED",
    project: project ? project.name : null,
    from: fromSelf ? null : personVM(people.get(t.assignedByEmployeeId)),
    checklistDone: t.checklist.filter((c) => c.isDone).length,
    checklistTotal: t.checklist.length,
    checklistRequired: t.checklistRequired,
    proofRequired: t.proofRequired,
    verificationRequired: t.verificationRequired,
    blockedReason: t.blockedReason,
    estimatedMinutes: t.estimatedMinutes,
    loggedMinutes: t.loggedMinutes,
    attachments: t._count.attachments,
    comments: t._count.comments,
    carryForwardCount: t.carryForwardCount,
    reopenCount: t.reopenCount,
    proposalPending: t.proposalStatus === "PENDING",
    recurring: !!t.recurrenceRuleId || t.origin === "RECURRING",
    category: t.category ? { name: t.category.name, colour: t.category.colour } : null,
  };
}

/** "10 Dec 2026, 4:05 pm" in IST. */
export function formatDateTime(at: Date | string | null | undefined, withYear = true): string {
  if (!at) return "—";
  const d = typeof at === "string" ? new Date(at) : at;
  if (Number.isNaN(d.getTime())) return "—";
  return `${formatShortDate(istDateKey(d), withYear)}, ${to12h(istTime(d))}`;
}

/** "Today 4:05 pm", "Yesterday 9 am", "8 Dec, 4:05 pm" (IST) for timelines and comments. */
export function relativeDateTime(at: Date | string, now: Date | string): string {
  const d = typeof at === "string" ? new Date(at) : at;
  const n = typeof now === "string" ? new Date(now) : now;
  const key = istDateKey(d);
  const today = istDateKey(n);
  const time = to12h(istTime(d));
  if (key === today) return `Today ${time}`;
  if (key === addDaysKey(today, -1)) return `Yesterday ${time}`;
  return `${formatShortDate(key, key.slice(0, 4) !== today.slice(0, 4))}, ${time}`;
}

/** "Wed, 10 Dec" for a YYYY-MM-DD key (group headers). */
export function weekdayLabel(key: string, todayKey: string): string {
  if (key === todayKey) return "Today";
  if (key === addDaysKey(todayKey, 1)) return "Tomorrow";
  const d = new Date(`${key}T00:00:00Z`);
  const wd = d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
  return `${wd}, ${formatShortDate(key, key.slice(0, 4) !== todayKey.slice(0, 4))}`;
}

export function doneLateText(row: Pick<TaskRowVM, "doneAt" | "originalDueAt">): string | null {
  if (!row.doneAt || !row.originalDueAt) return null;
  return lateLabel(new Date(row.doneAt), new Date(row.originalDueAt));
}

/** Within the 15-minute undo window after Done. */
export function canUndoDone(doneAt: string | null, now: Date | string): boolean {
  if (!doneAt) return false;
  const n = typeof now === "string" ? new Date(now) : now;
  return n.getTime() - new Date(doneAt).getTime() <= 15 * 60_000;
}

/** 1-decimal file size: "340 KB", "1.2 MB". */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
