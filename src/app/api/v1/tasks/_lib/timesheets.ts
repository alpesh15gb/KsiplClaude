// Timesheet helpers for the /api/v1/tasks/timesheets routes.
import "server-only";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/api/http";
import type { AppContext } from "@/lib/auth/session";
import { parseHours } from "@/lib/services/tasks/core";
import type { TimesheetEntry } from "@/shared/tasks";
import { validation } from "./api";

/** Minutes from `minutes`, or from `hours` as typed ("1.5", "1:30", "90m", "2h"). */
export function minutesFrom(input: { minutes?: number; hours?: string }): number {
  if (input.minutes !== undefined) return input.minutes;
  const m = parseHours(input.hours ?? "");
  if (m === null) throw validation("hours", "Enter hours like 1.5, 1:30 or 90m.");
  return m;
}

export async function entryOut(ctx: AppContext, id: string): Promise<TimesheetEntry> {
  const e = await prisma.timesheetEntry.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { task: { select: { id: true, title: true, status: true, projectId: true } }, activityType: { select: { id: true, code: true, name: true } }, qsItem: { select: { id: true, kind: true, refNo: true, title: true, stage: true } } },
  });
  if (!e) throw new ApiError(404, "not_found", "That entry no longer exists.");
  return {
    id: e.id,
    workDate: e.workDate.toISOString().slice(0, 10),
    minutes: e.minutes,
    note: e.note,
    source: e.source,
    approverComment: e.approverComment,
    task: e.task ? { id: e.task.id, title: e.task.title, status: e.task.status } : null,
    projectId: e.projectId ?? e.task?.projectId ?? null,
    activity: e.activityType,
    billable: e.billable,
    qsKind: e.qsKind,
    qsStage: e.qsStage,
    qsItem: e.qsItem,
  };
}
