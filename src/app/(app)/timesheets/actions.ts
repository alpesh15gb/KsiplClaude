"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { AuthError, assertPermission, audit, type AppContext } from "@/lib/auth/session";
import type { Permission } from "@/lib/rbac";
import { fail, type Result } from "@/lib/services/org-common";
import { run } from "@/lib/services/tasks/result";
import { copyLastPeriod, decideTimesheet, deleteEntry, saveEntry, submitTimesheet, unlockTimesheet, withdrawTimesheet } from "@/lib/services/tasks/timesheets";
import { approveMany, logTeamEntries } from "@/lib/services/tasks/admin";

const PATHS = ["/timesheets", "/timesheets/team", "/approvals"];

async function withCtx<T>(perm: Permission | Permission[], fn: (ctx: AppContext) => Promise<Result<T>>): Promise<Result<T>> {
  let ctx: AppContext;
  try {
    ctx = await assertPermission(perm);
  } catch (e) {
    if (e instanceof AuthError) return fail(403, e.message);
    throw e;
  }
  const r = await fn(ctx);
  if (r.ok) for (const p of PATHS) revalidatePath(p);
  return r;
}

const KEY = /^\d{4}-\d{2}-\d{2}$/;
const id = z.string().min(1).max(40);
const optId = z.string().max(40).nullish().transform((v) => v || null);

const entrySchema = z.object({
  id: optId,
  workDate: z.string().regex(KEY, "Pick a day."),
  minutes: z.number({ error: "Enter hours like 1.5, 1:30 or 45m." }).int().min(1).max(1440),
  taskId: optId,
  projectId: optId,
  activityTypeId: optId,
  note: z.string().max(1000, "Keep the note under 1,000 characters.").nullish().transform((v) => v?.trim() || null),
  billable: z.boolean().nullish().transform((v) => v ?? null),
  employeeId: optId,
  startMinute: z.number().int().min(0).max(1439).nullish(),
});

function bad(e: z.ZodError) {
  return fail(400, e.issues[0]?.message ?? "Some details need fixing.");
}

export async function saveEntryAction(input: unknown) {
  const p = entrySchema.safeParse(input);
  if (!p.success) return bad(p.error);
  const perm: Permission = p.data.employeeId ? "timesheet.team" : "timesheet.self";
  return withCtx(perm, (ctx) =>
    run(async () => {
      const e = await saveEntry(ctx, p.data);
      return { id: e.id };
    }, "Saved."),
  );
}

export async function deleteEntryAction(entryId: string) {
  if (!id.safeParse(entryId).success) return fail(400, "That entry no longer exists.");
  return withCtx(["timesheet.self", "timesheet.team"], (ctx) => run(() => deleteEntry(ctx, entryId), "Entry removed."));
}

export async function copyLastWeekAction(weekKey: string) {
  if (!KEY.test(String(weekKey))) return fail(400, "Pick a week.");
  return withCtx("timesheet.self", (ctx) =>
    run(async () => {
      const r = await copyLastPeriod(ctx, weekKey);
      return r;
    }),
  );
}

export async function submitTimesheetAction(weekKey: string, note: string | null) {
  if (!KEY.test(String(weekKey))) return fail(400, "Pick a week.");
  const n = typeof note === "string" ? note.slice(0, 1000) : null;
  return withCtx("timesheet.self", (ctx) => run(() => submitTimesheet(ctx, weekKey, n)));
}

export async function withdrawTimesheetAction(sheetId: string) {
  if (!id.safeParse(sheetId).success) return fail(400, "We couldn't find that timesheet.");
  return withCtx("timesheet.self", (ctx) => run(() => withdrawTimesheet(ctx, sheetId), "Withdrawn. You can make changes and submit again."));
}

const decideSchema = z.object({
  sheetId: id,
  decision: z.enum(["approve", "return"]),
  comment: z.string().max(1000, "Keep the comment under 1,000 characters.").nullish(),
  entryComments: z.record(z.string().max(40), z.string().max(500, "Keep each line comment under 500 characters.")).default({}),
});

export async function decideTimesheetAction(input: unknown) {
  const p = decideSchema.safeParse(input);
  if (!p.success) return bad(p.error);
  const d = p.data;
  return withCtx("timesheet.team", (ctx) =>
    run(() => decideTimesheet(ctx, d.sheetId, d.decision, d.comment?.trim() || null, new Date(), d.entryComments), d.decision === "approve" ? "Approved and locked." : "Sent back with your comment."),
  );
}

export async function approveManyAction(sheetIds: string[]) {
  return withCtx("timesheet.team", (ctx) => approveMany(ctx, sheetIds));
}

export async function unlockTimesheetAction(sheetId: string, reason: string) {
  if (!id.safeParse(sheetId).success) return fail(400, "We couldn't find that timesheet.");
  const r = String(reason ?? "").slice(0, 500);
  return withCtx("timesheet.team", (ctx) =>
    run(async () => {
      await unlockTimesheet(ctx, sheetId, r);
      // The service doesn't write the audit entry the spec asks for (§8.3), so record it here.
      try {
        await audit(ctx, "tasks.timesheet.unlock", "Timesheet", sheetId, { before: { status: "APPROVED" }, after: { status: "RETURNED" }, reason: r.trim() });
      } catch {
        // never undo an unlock because the audit write failed
      }
    }, "Unlocked. The person can edit and resubmit."),
  );
}

export async function logTeamEntriesAction(input: unknown) {
  return withCtx("timesheet.team", (ctx) => logTeamEntries(ctx, input));
}
