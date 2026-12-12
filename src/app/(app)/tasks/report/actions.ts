"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import { fail, type Result } from "@/lib/services/org-common";
import { run } from "@/lib/services/tasks/result";
import { carryForward, decideProposal, extendDue, verifyTasks } from "@/lib/services/tasks/tasks";
import { istAt, istDateKey } from "@/lib/services/tasks/core";

const ids = z.array(z.string().regex(/^[A-Za-z0-9_-]{1,40}$/)).min(1, "Pick at least one task.").max(500, "Pick up to 500 tasks at a time.");
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.");
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time.")
  .optional()
  .nullable();

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

async function act<T>(fn: (ctx: AppContext) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const ctx = await assertPermission("tasks.assign");
    const res = await fn(ctx);
    if (res.ok) revalidatePath("/tasks/report", "layout");
    return res;
  } catch (e) {
    if (e instanceof AuthError) return fail(403, e.message);
    console.error("tasks report action failed", e);
    return fail(400, "Couldn't save that. Please try again; if it keeps failing, tell your HR Admin.");
  }
}

function invalid(e: z.ZodError) {
  return fail(400, e.issues[0]?.message ?? "Some details need fixing.");
}

export async function verifyTasksAction(input: { ids: string[] }) {
  const p = ids.safeParse(input?.ids);
  if (!p.success) return invalid(p.error);
  return act(async (ctx) => {
    const r = await run(() => verifyTasks(ctx, p.data));
    if (!r.ok) return r;
    return { ...r, message: r.data === 0 ? "Nothing to check: those tasks aren't waiting for a check." : `Marked ${plural(r.data, "task")} as checked.` };
  });
}

export async function carryForwardAction(input: { ids: string[] }) {
  const p = ids.safeParse(input?.ids);
  if (!p.success) return invalid(p.error);
  return act(async (ctx) => {
    const r = await run(() => carryForward(ctx, p.data));
    if (!r.ok) return r;
    return { ...r, message: r.data === 0 ? "Nothing moved: those tasks are already closed." : `Moved ${plural(r.data, "task")} to each person's next working day. Each person was told once.` };
  });
}

export async function extendDueAction(input: { ids: string[]; date: string; time?: string | null }) {
  const p = z.object({ ids, date: dateKey, time }).safeParse(input);
  if (!p.success) return invalid(p.error);
  const { date, time: t } = p.data;
  if (date < istDateKey(new Date())) return fail(400, "Pick today or a later date.");
  return act(async (ctx) => {
    const r = await run(() => extendDue(ctx, p.data.ids, date, t || null));
    if (!r.ok) return r;
    const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });
    return { ...r, message: `New due date ${label} set on ${plural(r.data, "task")}.` };
  });
}

const decision = z.discriminatedUnion("decision", [
  z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    decision: z.literal("approve"),
    date: dateKey,
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time."),
    priority: z.enum(["LOW", "NORMAL", "HIGH"]),
  }),
  z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    decision: z.literal("reject"),
    reason: z.string().trim().min(3, "Add a reason of at least 3 characters.").max(500, "Keep the reason under 500 characters."),
  }),
]);

export async function decideProposalAction(input: z.input<typeof decision>) {
  const p = decision.safeParse(input);
  if (!p.success) return invalid(p.error);
  const d = p.data;
  if (d.decision === "approve") {
    const due = istAt(d.date, d.time);
    if (due.getTime() < Date.now()) return fail(400, "That due time has already passed. Pick a later one.");
    return act(async (ctx) => {
      const r = await run(() => decideProposal(ctx, d.id, "approve", { dueAt: due.toISOString(), priority: d.priority }));
      if (!r.ok) return r;
      return { ...r, message: "Approved. It's now an assigned task and they've been told." };
    });
  }
  return act(async (ctx) => {
    const r = await run(() => decideProposal(ctx, d.id, "reject", { reason: d.reason }));
    if (!r.ok) return r;
    return { ...r, message: "Not approved. They've been told why." };
  });
}
