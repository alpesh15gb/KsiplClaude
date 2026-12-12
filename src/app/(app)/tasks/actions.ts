"use server";

// Server actions for My tasks, task detail and the assign screen. Each one
// resolves the signed-in context, validates the shape with zod, calls the
// tasks service through run() (TaskError -> Result) and refreshes /tasks.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import type { Permission } from "@/lib/rbac";
import { fail, type Result } from "@/lib/services/org-common";
import { run, TaskError } from "@/lib/services/tasks/result";
import * as svc from "@/lib/services/tasks/tasks";
import { BLOCKED_REASONS, CANCEL_REASONS, type BlockedReasonKey, type CancelReasonKey } from "@/lib/services/tasks/core";
import { logTaskTime } from "@/lib/services/tasks/timesheets";
import { markSeen, mayAssign, searchAssignable, type PersonOption } from "@/lib/services/tasks/ui-tasks";

const SELF: Permission[] = ["tasks.self", "tasks.assign", "tasks.viewAll"];

async function act<T>(fn: (ctx: AppContext) => Promise<T>, opts: { perm?: Permission | Permission[]; refresh?: boolean; message?: string } = {}): Promise<Result<T>> {
  let ctx: AppContext;
  try {
    ctx = await assertPermission(opts.perm ?? SELF);
  } catch (e) {
    if (e instanceof AuthError) return fail(403, e.message);
    throw e;
  }
  const r = await run(() => fn(ctx), opts.message);
  if (r.ok && opts.refresh !== false) revalidatePath("/tasks", "layout");
  return r;
}

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const field = issue?.path?.[0];
  throw new TaskError(issue?.message || "Some details need fixing.", 422, typeof field === "string" ? field : undefined);
}

const zId = z.string().min(1).max(64);
const zIds = z.array(zId).min(1).max(500);
const zDateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date.");
const zTime = z.string().regex(/^\d{2}:\d{2}$/, "Pick a valid time.");
const zPriority = z.enum(["LOW", "NORMAL", "HIGH"]);
const zDue = z
  .object({ chip: z.enum(["TODAY", "TOMORROW", "THIS_WEEK", "PICK"]), date: zDateKey.optional(), time: zTime.optional() })
  .refine((d) => d.chip !== "PICK" || !!d.date, { message: "Pick a due date.", path: ["due"] });
const blockedKeys = Object.keys(BLOCKED_REASONS) as [BlockedReasonKey, ...BlockedReasonKey[]];
const cancelKeys = Object.keys(CANCEL_REASONS) as [CancelReasonKey, ...CancelReasonKey[]];

// ─── Status ──────────────────────────────────────────────────────────────

const statusSchema = z.object({
  to: z.enum(["TODO", "IN_PROGRESS", "BLOCKED", "DONE"]),
  blockedReason: z.enum(blockedKeys).optional(),
  note: z.string().max(1000, "Keep the note under 1,000 characters.").nullish(),
  logMinutes: z.number().int().min(0).max(24 * 60).nullish(),
  clientAt: z.string().max(40).nullish(),
});
export type StatusActionInput = z.input<typeof statusSchema>;

/** Start, Done, Blocked, Resume, Undo done, Resolve (assignee or manager in scope). */
export async function changeStatusAction(id: string, input: StatusActionInput): Promise<Result<{ status: string; doneAt: string | null }>> {
  return act(async (ctx) => {
    const data = parse(statusSchema, input);
    const t = await svc.changeStatus(ctx, parse(zId, id), data);
    await markSeen(ctx, [t.id]);
    return { status: t.status, doneAt: t.doneAt?.toISOString() ?? null };
  });
}

/** Moves every "New" task to the normal lists. */
export async function markSeenAction(ids: string[]): Promise<Result<number>> {
  return act(async (ctx) => markSeen(ctx, parse(zIds, ids)));
}

/** "Log time?" after a one-tap Done. */
export async function logTimeAction(taskId: string, minutes: number): Promise<Result<boolean>> {
  return act(async (ctx) => {
    const m = parse(z.number().int().min(15, "Minimum is 15 minutes.").max(24 * 60, "A day can't have more than 24 hours."), minutes);
    const r = await logTaskTime(ctx, { taskId: parse(zId, taskId), minutes: m, source: "TASK_DONE" });
    if (!r) throw new TaskError("Time wasn't logged: timesheets are off or this week is locked.", 409);
    return true;
  });
}

export async function verifyAction(ids: string[]): Promise<Result<number>> {
  return act(async (ctx) => {
    const n = await svc.verifyTasks(ctx, parse(zIds, ids));
    if (!n) throw new TaskError("Nothing to verify: the task isn't marked done.", 409);
    return n;
  });
}

const reopenSchema = z.object({
  reason: z.string().min(1, "Pick a reason.").max(60),
  note: z.string().max(1000).nullish(),
  due: zDue.nullish(),
});
export async function reopenAction(id: string, input: z.input<typeof reopenSchema>): Promise<Result<null>> {
  return act(async (ctx) => {
    await svc.reopenTask(ctx, parse(zId, id), parse(reopenSchema, input));
    return null;
  });
}

export async function reassignAction(id: string, toId: string, reason?: string | null): Promise<Result<null>> {
  return act(async (ctx) => {
    await svc.reassignTask(ctx, parse(zId, id), parse(zId, toId), parse(z.string().max(60).nullish(), reason));
    return null;
  });
}

const cancelSchema = z.object({ reason: z.enum(cancelKeys, { error: "Pick a reason." }), note: z.string().max(1000).nullish() });
export async function cancelAction(id: string, input: z.input<typeof cancelSchema>): Promise<Result<null>> {
  return act(async (ctx) => {
    const d = parse(cancelSchema, input);
    if (d.reason === "MISSED") throw new TaskError("Pick another reason.", 422, "reason");
    await svc.cancelTask(ctx, parse(zId, id), d.reason, d.note ?? null);
    return null;
  });
}

export async function restoreAction(id: string): Promise<Result<null>> {
  return act(async (ctx) => {
    await svc.restoreTask(ctx, parse(zId, id));
    return null;
  });
}

const editSchema = z.object({
  title: z.string().max(150, "Title needs 3 to 150 characters.").optional(),
  description: z.string().max(2000, "Description can be at most 2,000 characters.").nullish(),
  priority: zPriority.optional(),
  dueAt: z.iso.datetime({ error: "Pick a valid due date." }).nullish(),
  projectId: zId.nullish(),
  categoryId: zId.nullish(),
  estimatedMinutes: z.number().int().min(0).max(200 * 60, "Estimate can be at most 200 hours.").nullish(),
  proofRequired: z.boolean().optional(),
  verificationRequired: z.boolean().optional(),
  applyToBatch: z.boolean().optional(),
});
export async function editTaskAction(id: string, input: z.input<typeof editSchema>): Promise<Result<number>> {
  return act(async (ctx) => {
    const d = parse(editSchema, input);
    if (d.dueAt && new Date(d.dueAt).getTime() < Date.now() - 60_000) throw new TaskError("Due time is in the past.", 422, "dueAt");
    return svc.editTask(ctx, parse(zId, id), { ...d, dueAt: d.dueAt === undefined ? undefined : d.dueAt });
  });
}

// ─── Checklist, comments, files ──────────────────────────────────────────

export async function toggleChecklistAction(itemId: string, isDone: boolean): Promise<Result<boolean>> {
  return act(async (ctx) => svc.toggleChecklistItem(ctx, parse(zId, itemId), parse(z.boolean(), isDone)));
}

export async function addChecklistItemAction(taskId: string, text: string): Promise<Result<{ id: string; text: string; position: number }>> {
  return act(async (ctx) => {
    const t = parse(z.string().trim().min(1, "Type the item.").max(200, "Keep items under 200 characters."), text);
    const item = await svc.addChecklistItem(ctx, parse(zId, taskId), t);
    return { id: item.id, text: item.text, position: item.position };
  });
}

export async function addCommentAction(taskId: string, body: string, mentions: string[] = []): Promise<Result<{ id: string }>> {
  return act(async (ctx) => {
    const text = parse(z.string().max(2000, "Keep the update under 2,000 characters."), body);
    const ids = parse(z.array(zId).max(20), mentions);
    const c = await svc.addComment(ctx, parse(zId, taskId), text, { mentions: ids });
    return { id: c.id };
  });
}

// Server actions accept bodies up to 1 MB (Next default); photos are compressed on the device first.
const MAX_UPLOAD = 1000 * 1024;

/**
 * Uploads one file to one or more tasks (the assign screen attaches the same
 * reference file to every copy). FormData: taskIds (comma separated), file,
 * purpose, capturedAt, gpsLat, gpsLng, fromCamera.
 */
export async function uploadAttachmentAction(form: FormData): Promise<Result<{ id: string; fileName: string; mimeType: string; sizeBytes: number; purpose: string }[]>> {
  return act(async (ctx) => {
    const ids = parse(zIds.max(200), String(form.get("taskIds") ?? "").split(",").filter(Boolean));
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) throw new TaskError("Pick a file to attach.", 422, "file");
    if (file.size > MAX_UPLOAD) throw new TaskError("Files over 1 MB can't be uploaded here yet. Photos are shrunk automatically; for other files, attach a smaller copy.", 422, "file");
    const purpose = form.get("purpose") === "PROOF" ? "PROOF" : "REFERENCE";
    const num = (k: string) => {
      const v = Number(form.get(k));
      return form.get(k) !== null && form.get(k) !== "" && Number.isFinite(v) ? v : null;
    };
    const lat = num("gpsLat");
    const lng = num("gpsLng");
    const capturedAt = String(form.get("capturedAt") ?? "");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const out = [];
    for (const taskId of ids) {
      const a = await svc.addAttachment(ctx, taskId, {
        name: file.name,
        type: file.type,
        bytes,
        purpose,
        capturedAt: /^\d{4}-\d{2}-\d{2}T/.test(capturedAt) ? capturedAt : null,
        gpsLat: lat !== null && Math.abs(lat) <= 90 ? lat : null,
        gpsLng: lng !== null && Math.abs(lng) <= 180 ? lng : null,
        fromCamera: form.get("fromCamera") === "1",
      });
      out.push({ id: a.id, fileName: a.fileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes, purpose: a.purpose });
    }
    return out;
  });
}

/** Checklist and proof for the Done sheet opened from My tasks. */
export async function doneSheetAction(id: string): Promise<
  Result<{
    checklist: { id: string; text: string; isDone: boolean }[];
    proofs: { id: string; fileName: string; mimeType: string }[];
  }>
> {
  return act(
    async (ctx) => {
      const d = await svc.taskDetail(ctx, parse(zId, id));
      return {
        checklist: d.checklist.map((c) => ({ id: c.id, text: c.text, isDone: c.isDone })),
        proofs: d.attachments.filter((a) => a.purpose === "PROOF").map((a) => ({ id: a.id, fileName: a.fileName, mimeType: a.mimeType })),
      };
    },
    { refresh: false },
  );
}

// ─── Create ──────────────────────────────────────────────────────────────

const recurrenceSchema = z.object({
  frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]),
  byWeekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  byMonthDay: z.number().int().min(1).max(31).nullish(),
  endDate: zDateKey.nullish(),
});

const createSchema = z.object({
  title: z.string().trim().min(3, "Title needs 3 to 150 characters.").max(150, "Title needs 3 to 150 characters."),
  description: z.string().max(2000, "Description can be at most 2,000 characters.").nullish(),
  assigneeIds: z.array(zId).max(200, "You can assign to at most 200 people at once.").default([]),
  due: zDue.nullish(),
  priority: zPriority.default("NORMAL"),
  projectId: zId.nullish(),
  categoryId: zId.nullish(),
  estimatedMinutes: z.number().int().min(0).max(200 * 60, "Estimate can be at most 200 hours.").nullish(),
  checklist: z.array(z.string().max(200, "Keep checklist items under 200 characters.")).max(30, "A checklist can have at most 30 items.").default([]),
  checklistRequired: z.boolean().optional(),
  proofRequired: z.boolean().optional(),
  verificationRequired: z.boolean().optional(),
  templateId: zId.nullish(),
  personal: z.boolean().optional(),
  propose: z.boolean().optional(),
  recurrence: recurrenceSchema.nullish(),
  saveAsTemplate: z.object({ name: z.string().trim().min(1, "Name the template.").max(80) }).nullish(),
  force: z.boolean().optional(),
});
export type CreateActionInput = z.input<typeof createSchema>;

/** Assign (supervisor) or add a personal / proposed task (anyone). */
export async function createTasksAction(input: CreateActionInput): Promise<Result<svc.CreateResult>> {
  return act(async (ctx) => {
    const d = parse(createSchema, input);
    const personal = !!d.personal || !!d.propose;
    if (!personal && !mayAssign(ctx)) throw new TaskError("You can add tasks for yourself. Assigning to others needs a team.", 403);
    return svc.createTasks(ctx, {
      ...d,
      assigneeIds: personal ? [] : d.assigneeIds,
      saveAsTemplate: d.saveAsTemplate ? { name: d.saveAsTemplate.name, scope: "PERSONAL" } : null,
      recurrence: personal ? null : d.recurrence ?? null,
      clientAt: new Date().toISOString(),
    });
  });
}

export async function undoCreateAction(ids: string[]): Promise<Result<number>> {
  return act(async (ctx) => svc.undoCreate(ctx, parse(zIds.max(200), ids)));
}

/** People search for the assign and reassign pickers (company-wide scopes). */
export async function searchPeopleAction(q: string): Promise<Result<PersonOption[]>> {
  return act(async (ctx) => searchAssignable(ctx, parse(z.string().max(60), q)), { refresh: false });
}
