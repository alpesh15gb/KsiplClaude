// Tasks & timesheets services (src/lib/services/tasks/*) against hrms_test.
// One tenant for the whole file, deleted afterwards (other test files may run
// against the same database, so nothing outside this tenant is touched).
//
// Org used throughout:
//   md (MD role)
//   ├── mgrA ── a1, a2
//   └── mgrB ── mgrC ── c1, c2
//
// Every service gets a fixed `now` so results don't depend on the clock:
// Wed 9 Dec 2026 11:00 IST (= 05:30 UTC). All instants are UTC with IST in a comment.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import { createSession } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import { istAt } from "@/lib/services/tasks/core";
import {
  TaskError,
  carryForward,
  changeStatus,
  createTasks,
  decideProposal,
  reassignTask,
  reopenTask,
  toggleChecklistItem,
  verifyTasks,
} from "@/lib/services/tasks/tasks";
import { rollup, teamBoard } from "@/lib/services/tasks/report";
import { decideTimesheet, saveEntry, submitTimesheet } from "@/lib/services/tasks/timesheets";
import { generateRecurring } from "@/lib/services/tasks/recurring";
import { tasksApprovalHooks } from "@/lib/services/tasks/approval-hooks";
import { createTenant, createUser, prisma, type TestTenant } from "../helpers/db";

const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const NOW = new Date("2026-12-09T05:30:00Z"); // Wed 09 Dec 2026 11:00 IST
const WED_0900 = new Date("2026-12-09T03:30:00Z"); // Wed 09:00 IST
const TUE_0900 = new Date("2026-12-08T03:30:00Z"); // Tue 08 Dec 09:00 IST
const TODAY = "2026-12-09";
const SUNDAY = "2026-12-13"; // tenant week-off is Sunday

let t: TestTenant;
const emp: Record<string, string> = {};
const ctx: Record<string, AppContext> = {};

async function person(key: string, opts: { managerKey?: string; md?: boolean } = {}): Promise<User> {
  const u = await createUser(t, {
    name: `Svc ${key}`,
    email: `svc-${key}-${uniq}@example.test`,
    withEmployee: true,
    managerId: opts.managerKey ? emp[opts.managerKey] : null,
    roles: opts.md ? ["MD"] : [],
  });
  emp[key] = u.employeeId!;
  return u;
}

async function contextFor(user: User): Promise<AppContext> {
  const { token } = await createSession(user, { channel: "API" });
  const c = await buildContext(token);
  if (!c) throw new Error("no context");
  return c;
}

/** Runs fn and returns the TaskError it throws (fails the test if it doesn't). */
async function taskError(fn: () => Promise<unknown>): Promise<TaskError> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof TaskError) return e;
    throw e;
  }
  throw new Error("expected a TaskError");
}

/** Deletes every row of this test's tenant: children before parents (FK order). */
async function deleteTenantRows(tenantId: string) {
  await prisma.session.deleteMany({ where: { user: { tenantId } } });
  const tables = (
    await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'tenantId'`
  ).map((r) => r.table_name);
  const edges = await prisma.$queryRaw<{ child: string; parent: string }[]>`
    SELECT c.relname AS child, p.relname AS parent
    FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid
    JOIN pg_class p ON p.oid = k.confrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE k.contype = 'f' AND n.nspname = 'public' AND c.relname <> p.relname`;
  const done = new Set<string>();
  const order: string[] = [];
  const visit = (table: string, path: Set<string>) => {
    if (done.has(table) || path.has(table)) return;
    path.add(table);
    for (const e of edges) if (e.parent === table && tables.includes(e.child)) visit(e.child, path);
    path.delete(table);
    done.add(table);
    order.push(table);
  };
  for (const table of tables) visit(table, new Set());
  for (const table of order) {
    await prisma.$executeRawUnsafe(`DELETE FROM "public"."${table.replace(/"/g, '""')}" WHERE "tenantId" = $1`, tenantId);
  }
  await prisma.tenant.delete({ where: { id: tenantId } });
}

beforeAll(async () => {
  t = await createTenant(`Tasks Services Test ${uniq}`);
  const users: Record<string, User> = {};
  users.md = await person("md", { md: true });
  users.mgrA = await person("mgrA", { managerKey: "md" });
  users.mgrB = await person("mgrB", { managerKey: "md" });
  users.mgrC = await person("mgrC", { managerKey: "mgrB" });
  users.a1 = await person("a1", { managerKey: "mgrA" });
  users.a2 = await person("a2", { managerKey: "mgrA" });
  users.c1 = await person("c1", { managerKey: "mgrC" });
  users.c2 = await person("c2", { managerKey: "mgrC" });
  // Contexts after the whole tree exists, so team scopes are complete.
  for (const [k, u] of Object.entries(users)) ctx[k] = await contextFor(u);
});

afterAll(async () => {
  if (t) await deleteTenantRows(t.tenant.id);
});

describe("createTasks", () => {
  it("lets a manager assign to a direct report", async () => {
    const r = await createTasks(ctx.mgrA, { title: "Check cement stock", assigneeIds: [emp.a1], due: { chip: "TODAY" } }, NOW);
    expect(r.warnings).toEqual([]);
    expect(r.taskIds).toHaveLength(1);
    expect(r.batchId).toBeNull();
    const task = await prisma.task.findUniqueOrThrow({ where: { id: r.taskIds[0] } });
    expect(task).toMatchObject({ assigneeEmployeeId: emp.a1, assignedByEmployeeId: emp.mgrA, verifierEmployeeId: emp.mgrA, status: "TODO", origin: "ASSIGNED", teamManagerIdSnapshot: emp.mgrA });
    expect(task.dueAt?.toISOString()).toBe(istAt(TODAY, "18:30").toISOString());
    expect(await prisma.taskStatusHistory.count({ where: { taskId: task.id, event: "CREATED" } })).toBe(1);
  });

  it("refuses someone outside the manager's scope", async () => {
    const e = await taskError(() => createTasks(ctx.mgrA, { title: "Not my person", assigneeIds: [emp.c1], due: { chip: "TODAY" } }, NOW));
    expect(e.status).toBe(403);
    expect(e.field).toBe("assigneeIds");
    expect(await prisma.task.count({ where: { tenantId: t.tenant.id, title: "Not my person" } })).toBe(0);
  });

  it("creates one batch for a multi-assign", async () => {
    const r = await createTasks(ctx.mgrA, { title: "Safety briefing", assigneeIds: [emp.a1, emp.a2], due: { chip: "TODAY" } }, NOW);
    expect(r.taskIds).toHaveLength(2);
    expect(r.batchId).toBeTruthy();
    const rows = await prisma.task.findMany({ where: { id: { in: r.taskIds } } });
    expect(rows.map((x) => x.batchId)).toEqual([r.batchId, r.batchId]);
    expect(rows.map((x) => x.assigneeEmployeeId).sort()).toEqual([emp.a1, emp.a2].sort());
  });

  it("warns about a week-off due date and creates only with force", async () => {
    const input = { title: "Sunday pour check", assigneeIds: [emp.a1], due: { chip: "PICK" as const, date: SUNDAY, time: "10:00" } };
    const warned = await createTasks(ctx.mgrA, { ...input }, NOW);
    expect(warned.taskIds).toEqual([]);
    expect(warned.warnings).toEqual([expect.objectContaining({ employeeId: emp.a1, kind: "week_off", date: SUNDAY })]);
    expect(await prisma.task.count({ where: { tenantId: t.tenant.id, title: "Sunday pour check" } })).toBe(0);

    const forced = await createTasks(ctx.mgrA, { ...input, force: true }, NOW);
    expect(forced.taskIds).toHaveLength(1);
    expect(forced.warnings.map((w) => w.kind)).toEqual(["week_off"]);
  });
});

describe("status changes", () => {
  it("moves TODO → IN_PROGRESS → DONE, and checklistRequired blocks Done until ticked", async () => {
    const { taskIds } = await createTasks(
      ctx.mgrA,
      { title: "Count cement bags", assigneeIds: [emp.a1], due: { chip: "TODAY" }, checklist: ["Count bags", "Note damaged bags"], checklistRequired: true },
      NOW,
    );
    const id = taskIds[0];
    const started = await changeStatus(ctx.a1, id, { to: "IN_PROGRESS" }, NOW);
    expect(started.status).toBe("IN_PROGRESS");
    expect(started.startedAt?.toISOString()).toBe(NOW.toISOString());

    const blocked = await taskError(() => changeStatus(ctx.a1, id, { to: "DONE" }, NOW));
    expect(blocked.status).toBe(422);
    expect(blocked.field).toBe("checklist");

    const items = await prisma.taskChecklistItem.findMany({ where: { taskId: id } });
    expect(items).toHaveLength(2);
    for (const item of items) expect(await toggleChecklistItem(ctx.a1, item.id, true)).toBe(true);

    const done = await changeStatus(ctx.a1, id, { to: "DONE" }, NOW);
    expect(done.status).toBe("DONE");
    expect(done.doneAt?.toISOString()).toBe(NOW.toISOString());

    // The assigner verifies, then reopens.
    expect(await verifyTasks(ctx.mgrA, [id], NOW)).toBe(1);
    const verified = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(verified).toMatchObject({ status: "VERIFIED", verifiedById: emp.mgrA });

    await reopenTask(ctx.mgrA, id, { reason: "Quality issue", note: "Recount the damaged bags" }, NOW);
    const reopened = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(reopened).toMatchObject({ status: "TODO", reopenCount: 1, doneAt: null, verifiedAt: null, verifiedById: null });
    expect(await prisma.taskComment.count({ where: { taskId: id, kind: "REOPEN_NOTE" } })).toBe(1);
  });

  it("doesn't let the assignee verify their own task", async () => {
    const { taskIds } = await createTasks(ctx.mgrA, { title: "Self-verify attempt", assigneeIds: [emp.a2], due: { chip: "TODAY" } }, NOW);
    await changeStatus(ctx.a2, taskIds[0], { to: "DONE" }, NOW);
    const e = await taskError(() => verifyTasks(ctx.a2, taskIds, NOW));
    expect(e.status).toBe(403);
  });

  it("blocks with a reason, then goes back to IN_PROGRESS", async () => {
    const { taskIds } = await createTasks(ctx.mgrA, { title: "Fix scaffolding", assigneeIds: [emp.a2], due: { chip: "TODAY" } }, NOW);
    const id = taskIds[0];
    const noReason = await taskError(() => changeStatus(ctx.a2, id, { to: "BLOCKED" }, NOW));
    expect(noReason.status).toBe(422);
    expect(noReason.field).toBe("blockedReason");

    const blocked = await changeStatus(ctx.a2, id, { to: "BLOCKED", blockedReason: "WAITING_MATERIAL", note: "Clamps not delivered" }, NOW);
    expect(blocked).toMatchObject({ status: "BLOCKED", blockedReason: "WAITING_MATERIAL", blockedNote: "Clamps not delivered" });
    expect(await prisma.taskComment.count({ where: { taskId: id, kind: "BLOCK_NOTE" } })).toBe(1);

    const resumed = await changeStatus(ctx.a2, id, { to: "IN_PROGRESS" }, NOW);
    expect(resumed).toMatchObject({ status: "IN_PROGRESS", blockedReason: null, blockedNote: null, blockedAt: null });
  });

  it("logs time with logMinutes on Done as a TASK_DONE entry", async () => {
    const { taskIds } = await createTasks(ctx.mgrA, { title: "Measure slab", assigneeIds: [emp.a2], due: { chip: "TODAY" } }, NOW);
    const id = taskIds[0];
    await changeStatus(ctx.a2, id, { to: "DONE", logMinutes: 45 }, NOW);
    const entries = await prisma.timesheetEntry.findMany({ where: { taskId: id } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ minutes: 45, source: "TASK_DONE", employeeId: emp.a2 });
    expect(entries[0].workDate.toISOString().slice(0, 10)).toBe(TODAY);
    expect((await prisma.task.findUniqueOrThrow({ where: { id } })).loggedMinutes).toBe(45);
  });
});

describe("reassign and carry forward", () => {
  it("reassigns to another report and refuses someone outside scope", async () => {
    const { taskIds } = await createTasks(ctx.mgrA, { title: "Collect delivery challans", assigneeIds: [emp.a1], due: { chip: "TODAY" } }, NOW);
    const id = taskIds[0];
    await changeStatus(ctx.a1, id, { to: "IN_PROGRESS" }, NOW);

    const outside = await taskError(() => reassignTask(ctx.mgrA, id, emp.c1, "Workload", NOW));
    expect(outside.status).toBe(403);

    await reassignTask(ctx.mgrA, id, emp.a2, "On leave", NOW);
    const moved = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(moved).toMatchObject({ assigneeEmployeeId: emp.a2, status: "TODO", startedAt: null, seenAt: null, teamManagerIdSnapshot: emp.mgrA });
    const h = await prisma.taskStatusHistory.findFirstOrThrow({ where: { taskId: id, event: "REASSIGNED" } });
    expect(h).toMatchObject({ fromAssigneeId: emp.a1, toAssigneeId: emp.a2, reason: "On leave" });
  });

  it("carries forward to the next working day, keeps originalDueAt and bumps carryForwardCount", async () => {
    const { taskIds } = await createTasks(ctx.mgrA, { title: "Update site diary", assigneeIds: [emp.a1], due: { chip: "TODAY" } }, NOW);
    const id = taskIds[0];
    const before = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(await carryForward(ctx.mgrA, [id], NOW)).toBe(1);
    const after = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(after.carryForwardCount).toBe(1);
    expect(after.originalDueAt?.toISOString()).toBe(before.originalDueAt?.toISOString());
    expect(after.dueAt?.toISOString()).toBe(istAt("2026-12-10", "18:30").toISOString()); // Thursday, same time
    expect(await prisma.taskStatusHistory.count({ where: { taskId: id, event: "CARRIED_FORWARD" } })).toBe(1);
  });
});

describe("board and roll-up", () => {
  // mgrC's team only: nothing else in this file assigns to c1/c2.
  beforeAll(async () => {
    // Due yesterday (Tue 18:30), still open → older overdue.
    await createTasks(ctx.mgrC, { title: "Yesterday's rebar count", assigneeIds: [emp.c2], due: { chip: "TODAY" } }, TUE_0900);
    // Due today 10:00, created at 09:00 → overdue at 11:00.
    await createTasks(ctx.mgrC, { title: "Morning toolbox talk", assigneeIds: [emp.c1], due: { chip: "PICK", date: TODAY, time: "10:00" } }, WED_0900);
    // Due today 18:30: one done, one pending.
    const done = await createTasks(ctx.mgrC, { title: "Photograph column casting", assigneeIds: [emp.c1], due: { chip: "TODAY" } }, NOW);
    await changeStatus(ctx.c1, done.taskIds[0], { to: "DONE" }, NOW);
    await createTasks(ctx.mgrC, { title: "Shuttering check", assigneeIds: [emp.c2], due: { chip: "TODAY" } }, NOW);
    // Tomorrow → upcoming, not in today's numbers.
    await createTasks(ctx.mgrC, { title: "Order sand", assigneeIds: [emp.c2], due: { chip: "TOMORROW" } }, NOW);
  });

  it("totals today's board: assigned / done / pending / overdue", async () => {
    const board = await teamBoard(ctx.mgrC, { period: "today", now: NOW });
    expect(board.period.fromKey).toBe(TODAY);
    expect(board.total).toMatchObject({ assigned: 3, done: 1, open: 2, olderOverdue: 1, pending: 3, overdue: 2, upcoming: 1 });
    const c1 = board.people.find((p) => p.person.id === emp.c1)!;
    const c2 = board.people.find((p) => p.person.id === emp.c2)!;
    expect(c1.metrics).toMatchObject({ assigned: 2, done: 1, pending: 1, overdue: 1 });
    expect(c2.metrics).toMatchObject({ assigned: 1, done: 0, pending: 2, overdue: 1 });
    expect(board.people[0].person.id).toBe(emp.c2); // most overdue first... tie broken by pending
  });

  it("rolls up for the MD across two managers", async () => {
    const r = await rollup(ctx.md, { period: "today", now: NOW });
    expect(r.rows.map((x) => x.manager.id).sort()).toEqual([emp.mgrA, emp.mgrB].sort());
    const a = r.rows.find((x) => x.manager.id === emp.mgrA)!;
    const b = r.rows.find((x) => x.manager.id === emp.mgrB)!;
    expect(a.teamSize).toBe(2);
    expect(b.teamSize).toBe(3); // mgrC, c1, c2
    expect(b.subManagers).toBe(1);
    // mgrB's numbers are mgrC's team (nobody assigns to mgrC directly).
    const board = await teamBoard(ctx.mgrC, { period: "today", now: NOW });
    expect(b.metrics).toMatchObject({ assigned: board.total.assigned, done: board.total.done, pending: board.total.pending, overdue: board.total.overdue });
    expect(a.metrics.assigned).toBeGreaterThan(0);
    expect(r.company.assigned).toBe(a.metrics.assigned + b.metrics.assigned);
  });
});

describe("proposals", () => {
  it("approves a proposal with decideProposal", async () => {
    const r = await createTasks(ctx.a1, { title: "Clean the site store", assigneeIds: [], propose: true }, NOW);
    expect(r.taskIds).toHaveLength(1);
    const id = r.taskIds[0];
    const proposed = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(proposed).toMatchObject({ origin: "PROPOSED", proposalStatus: "PENDING", assigneeEmployeeId: emp.a1, isPrivate: false });
    expect(proposed.approvalRequestId).toBeTruthy();
    const step = await prisma.approvalStep.findFirstOrThrow({ where: { requestId: proposed.approvalRequestId! } });
    expect(step.approverEmployeeId).toBe(emp.mgrA);

    // Can't be worked on until approved.
    expect((await taskError(() => changeStatus(ctx.a1, id, { to: "IN_PROGRESS" }, NOW))).status).toBe(409);

    await decideProposal(ctx.mgrA, id, "approve", { priority: "HIGH" }, NOW);
    const approved = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(approved).toMatchObject({ proposalStatus: "APPROVED", origin: "ASSIGNED", assignedByEmployeeId: emp.mgrA, priority: "HIGH" });
    expect(approved.dueAt?.toISOString()).toBe(istAt(TODAY, "18:30").toISOString());
    expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: proposed.approvalRequestId! } })).status).toBe("APPROVED");
    // Deciding twice is refused.
    expect((await taskError(() => decideProposal(ctx.mgrA, id, "approve", {}, NOW))).status).toBe(409);
  });

  it("rejects a proposal through tasksApprovalHooks.onDecided", async () => {
    const r = await createTasks(ctx.a2, { title: "Repaint the site office", assigneeIds: [], propose: true }, NOW);
    const id = r.taskIds[0];
    const task = await prisma.task.findUniqueOrThrow({ where: { id } });
    const req = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: task.approvalRequestId! } });
    await prisma.$transaction(async (tx) => {
      await tasksApprovalHooks.onDecided!(tx, {
        id: req.id,
        tenantId: req.tenantId,
        module: req.module,
        requestType: req.requestType,
        entityType: req.entityType,
        entityId: req.entityId,
        requesterEmployeeId: req.requesterEmployeeId,
        status: "REJECTED",
        decidedByUserId: ctx.mgrA.user.id,
        comment: "Not this month",
      });
    });
    const rejected = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(rejected).toMatchObject({ proposalStatus: "REJECTED", status: "CANCELLED", cancelNote: "Not this month" });
    expect(await prisma.taskStatusHistory.count({ where: { taskId: id, event: "PROPOSAL_REJECTED" } })).toBe(1);
    expect(tasksApprovalHooks.message!("TASK_PROPOSAL", "REJECTED")).toBe("Proposal declined.");
  });
});

describe("timesheets", () => {
  // a1's week of Mon 7 Dec 2026. (a2's TASK_DONE entry above is a different sheet.)
  it("save → submit → return (comment required) → save → resubmit → approve → locked", async () => {
    const first = await saveEntry(ctx.a1, { workDate: "2026-12-08", minutes: 120, note: "Site survey" }, NOW);
    expect(first).toMatchObject({ minutes: 120, source: "MANUAL", employeeId: emp.a1 });

    expect(await submitTimesheet(ctx.a1, "2026-12-08", null, NOW)).toEqual({ status: "SUBMITTED" });
    const sheet = await prisma.timesheet.findUniqueOrThrow({ where: { id: first.timesheetId } });
    expect(sheet).toMatchObject({ status: "SUBMITTED", approverEmployeeId: emp.mgrA, totalMinutes: 120 });
    expect(sheet.periodStart.toISOString().slice(0, 10)).toBe("2026-12-07");
    expect(sheet.approvalRequestId).toBeTruthy();

    // Waiting for approval: no edits.
    expect((await taskError(() => saveEntry(ctx.a1, { workDate: "2026-12-08", minutes: 30, note: "More" }, NOW))).status).toBe(409);
    // Only the manager can decide, and a return needs a comment.
    expect((await taskError(() => decideTimesheet(ctx.a1, sheet.id, "approve", null, NOW))).status).toBe(403);
    const noComment = await taskError(() => decideTimesheet(ctx.mgrA, sheet.id, "return", "  ", NOW));
    expect(noComment.status).toBe(400);
    expect(noComment.field).toBe("comment");

    await decideTimesheet(ctx.mgrA, sheet.id, "return", "Split the survey by project", NOW);
    expect(await prisma.timesheet.findUniqueOrThrow({ where: { id: sheet.id } })).toMatchObject({ status: "RETURNED", round: 2, approverComment: "Split the survey by project" });
    expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: sheet.approvalRequestId! } })).status).toBe("REJECTED");

    await saveEntry(ctx.a1, { id: first.id, workDate: "2026-12-08", minutes: 90, note: "Site survey, block A" }, NOW);
    await saveEntry(ctx.a1, { workDate: "2026-12-08", minutes: 30, note: "Site survey, block B" }, NOW);
    expect((await prisma.timesheet.findUniqueOrThrow({ where: { id: sheet.id } })).totalMinutes).toBe(120);

    expect(await submitTimesheet(ctx.a1, "2026-12-08", "Split as asked", NOW)).toEqual({ status: "SUBMITTED" });
    const resubmitted = await prisma.timesheet.findUniqueOrThrow({ where: { id: sheet.id } });
    expect(resubmitted.approvalRequestId).not.toBe(sheet.approvalRequestId);

    await decideTimesheet(ctx.mgrA, sheet.id, "approve", null, NOW);
    const approved = await prisma.timesheet.findUniqueOrThrow({ where: { id: sheet.id } });
    expect(approved.status).toBe("APPROVED");
    expect(approved.lockedAt?.toISOString()).toBe(NOW.toISOString());

    const locked = await taskError(() => saveEntry(ctx.a1, { workDate: "2026-12-09", minutes: 30, note: "After approval" }, NOW));
    expect(locked.status).toBe(409);
  });
});

describe("generateRecurring", () => {
  it("is idempotent: a second run the same day creates nothing", async () => {
    const r = await createTasks(
      ctx.mgrA,
      { title: "Daily labour count", assigneeIds: [emp.a1, emp.a2], due: { chip: "TODAY" }, recurrence: { frequency: "DAILY" } },
      NOW,
    );
    expect(r.recurrenceRuleId).toBeTruthy();
    expect(r.taskIds).toHaveLength(2);
    const count = () => prisma.task.count({ where: { recurrenceRuleId: r.recurrenceRuleId! } });
    expect(await count()).toBe(2);

    const again = await generateRecurring(t.tenant.id, TODAY, { now: NOW });
    expect(again.created).toEqual([]);
    const third = await generateRecurring(t.tenant.id, TODAY, { ruleIds: [r.recurrenceRuleId!], now: NOW });
    expect(third.created).toEqual([]);
    expect(await count()).toBe(2);

    // The next day makes the next instances once.
    const tomorrow = await generateRecurring(t.tenant.id, "2026-12-10", { now: new Date("2026-12-09T18:35:00Z") });
    expect(tomorrow.created).toHaveLength(2);
    expect(await count()).toBe(4);
  });
});

describe("audit", () => {
  it("writes audit rows outside a request (auditSafe falls back to a JOB row)", async () => {
    const rows = await prisma.auditLog.count({ where: { tenantId: t.tenant.id, action: "tasks.create" } });
    expect(rows).toBeGreaterThan(0);
    const one = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: t.tenant.id, action: "tasks.status" } });
    expect(one.channel).toBe("JOB");
  });
});
