"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { AuthError, assertPermission, audit, type AppContext } from "@/lib/auth/session";
import type { Permission } from "@/lib/rbac";
import { fail, type Result } from "@/lib/services/org-common";
import { run } from "@/lib/services/tasks/result";
import { copyLastPeriod, decideTimesheet, deleteEntry, saveEntry, submitTimesheet, unlockTimesheet, withdrawTimesheet } from "@/lib/services/tasks/timesheets";
import { approveMany, logTeamEntries } from "@/lib/services/tasks/admin";
import { createItem, setItemStage, updateItem } from "@/lib/services/tasks/qs";
import { addPoint, carryPlan, deleteAttachment, deletePlan, deletePoint, overBillingWarning, savePlan, updatePoint } from "@/lib/services/tasks/qs-more";
import { parseAmountToPaise } from "@/shared/qs";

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
  if (r.ok) {
    for (const p of PATHS) revalidatePath(p);
    revalidatePath("/timesheets/qs", "layout");
  }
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
  qsKind: z.string().max(30).nullish().transform((v) => v || null),
  qsItemId: optId,
  qsStage: z.string().max(30).nullish().transform((v) => v || null),
  closePointIds: z.array(id).max(30).nullish(),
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
  decision: z.enum(["approve", "reject", "return"]),
  comment: z.string().max(1000, "Keep the comment under 1,000 characters.").nullish(),
  entryComments: z.record(z.string().max(40), z.string().max(500, "Keep each line comment under 500 characters.")).default({}),
});

export async function decideTimesheetAction(input: unknown) {
  const p = decideSchema.safeParse(input);
  if (!p.success) return bad(p.error);
  const d = p.data;
  return withCtx("timesheet.team", (ctx) =>
    run(() => decideTimesheet(ctx, d.sheetId, d.decision, d.comment?.trim() || null, new Date(), d.entryComments), d.decision === "approve" ? "Approved and locked." : "Rejected. They'll see your reason and the marked lines."),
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

// ─── QS register ────────────────────────────────────────────────────────────

const amount = z
  .string()
  .max(30)
  .nullish()
  .transform((v, c) => {
    if (!v?.trim()) return null;
    const p = parseAmountToPaise(v);
    if (p === null) {
      c.addIssue({ code: "custom", message: "Enter an amount like 12,50,000 or 12.5 L." });
      return z.NEVER;
    }
    return p;
  });
const text = (max: number) => z.string().max(max).nullish();
const qsItemSchema = z.object({
  projectId: id,
  kind: z.string().max(30),
  refNo: text(60),
  title: z.string().max(200),
  party: text(120),
  amount: amount,
  certified: amount,
  stage: text(30),
  periodLabel: text(60),
  dueDate: z.string().regex(KEY, "Use a date like 2026-12-31.").nullish().or(z.literal("")).transform((v) => v || null),
  meetingAt: text(40).transform((v) => v || null),
  ownerEmployeeId: optId,
  workOrderId: optId,
  notes: text(4000),
  actionPoints: text(4000),
});

export async function createQsItemAction(input: unknown) {
  const p = qsItemSchema.safeParse(input);
  if (!p.success) return bad(p.error);
  const { amount: a, certified, ...rest } = p.data;
  return withCtx(["timesheet.self", "timesheet.team"], (ctx) =>
    run(async () => {
      const item = await createItem(ctx, { ...rest, amountPaise: a, certifiedPaise: certified });
      const warning = await overBillingWarning(ctx.tenant.id, item.id);
      return { id: item.id, label: item.refNo ? `${item.refNo} · ${item.title}` : item.title, kind: item.kind, stage: item.stage, projectId: item.projectId, warning };
    }, "Added to the register."),
  );
}

export async function updateQsItemAction(itemId: string, input: unknown) {
  if (!id.safeParse(itemId).success) return fail(400, "We couldn't find that item.");
  const p = qsItemSchema.partial().safeParse(input);
  if (!p.success) return bad(p.error);
  const { amount: a, certified, ...rest } = p.data;
  return withCtx(["timesheet.self", "timesheet.team"], (ctx) =>
    run(async () => {
      await updateItem(ctx, itemId, { ...rest, ...(a !== undefined ? { amountPaise: a } : {}), ...(certified !== undefined ? { certifiedPaise: certified } : {}) });
      return { warning: await overBillingWarning(ctx.tenant.id, itemId) };
    }, "Saved."),
  );
}

export async function setQsStageAction(itemId: string, stage: string, note: string | null) {
  if (!id.safeParse(itemId).success) return fail(400, "We couldn't find that item.");
  return withCtx(["timesheet.self", "timesheet.team"], (ctx) => run(() => setItemStage(ctx, itemId, String(stage ?? "").slice(0, 30), typeof note === "string" ? note.slice(0, 1000) : null).then(() => undefined), "Stage updated."));
}

// ─── Action points, files and weekly plans ─────────────────────────────────

const QS_PERMS: Permission[] = ["timesheet.self", "timesheet.team"];
const dateOrNull = z.string().regex(KEY, "Use a date like 2026-12-31.").nullish().or(z.literal("")).transform((v) => v || null);
const pointSchema = z.object({ text: z.string().max(500), ownerEmployeeId: optId, dueDate: dateOrNull });

export async function addQsPointAction(itemId: string, input: unknown) {
  if (!id.safeParse(itemId).success) return fail(400, "We couldn't find that item.");
  const p = pointSchema.safeParse(input);
  if (!p.success) return bad(p.error);
  return withCtx(QS_PERMS, (ctx) => run(async () => ({ id: (await addPoint(ctx, itemId, p.data)).id }), "Action point added."));
}

export async function updateQsPointAction(pointId: string, input: unknown) {
  if (!id.safeParse(pointId).success) return fail(400, "We couldn't find that action point.");
  const p = pointSchema.partial().extend({ done: z.boolean().optional() }).safeParse(input);
  if (!p.success) return bad(p.error);
  return withCtx(QS_PERMS, (ctx) => run(async () => void (await updatePoint(ctx, pointId, p.data)), p.data.done === true ? "Marked done." : p.data.done === false ? "Opened again." : "Saved."));
}

export async function deleteQsPointAction(pointId: string) {
  if (!id.safeParse(pointId).success) return fail(400, "We couldn't find that action point.");
  return withCtx(QS_PERMS, (ctx) => run(() => deletePoint(ctx, pointId), "Removed."));
}

export async function deleteQsFileAction(fileId: string) {
  if (!id.safeParse(fileId).success) return fail(400, "We couldn't find that file.");
  return withCtx(QS_PERMS, (ctx) => run(async () => void (await deleteAttachment(ctx, fileId)), "File removed."));
}

const planSchema = z.object({
  id: optId,
  weekKey: z.string().regex(KEY, "Pick the week."),
  employeeId: optId,
  projectId: optId,
  kind: z.string().max(30),
  itemId: optId,
  title: text(200),
  targetStage: text(30),
  plannedHours: z.number().min(0).max(80).nullish(),
  note: text(500),
});

export async function saveQsPlanAction(input: unknown) {
  const p = planSchema.safeParse(input);
  if (!p.success) return bad(p.error);
  return withCtx(QS_PERMS, (ctx) => run(async () => ({ id: (await savePlan(ctx, p.data)).id }), "Plan saved."));
}

export async function deleteQsPlanAction(planId: string) {
  if (!id.safeParse(planId).success) return fail(400, "We couldn't find that plan line.");
  return withCtx(QS_PERMS, (ctx) => run(() => deletePlan(ctx, planId), "Removed from the plan."));
}

export async function carryQsPlanAction(weekKey: string, employeeId: string | null) {
  if (!KEY.test(String(weekKey))) return fail(400, "Pick the week.");
  if (employeeId && !id.safeParse(employeeId).success) return fail(400, "Pick the person.");
  return withCtx(QS_PERMS, (ctx) => run(async () => ({ count: await carryPlan(ctx, weekKey, employeeId) })));
}
