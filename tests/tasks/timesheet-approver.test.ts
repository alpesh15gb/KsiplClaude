// Who approves a timesheet: the next level up, never the person themselves.
// Pure rule (pickTimesheetApprover) plus the real submit / decide path against hrms_test.
//
// Org:
//   md (MD, no manager)
//   ├── hr (HR Admin)
//   └── sup (site supervisor, fills own timesheet and leads a crew)
//       ├── w1
//       └── lead (left the company) ── w2
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RoleKey, User } from "@prisma/client";
import { createSession } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import { TaskError } from "@/lib/services/tasks/tasks";
import { decideTimesheet, pickTimesheetApprover, saveEntry, submitTimesheet, timesheetRole, weekView } from "@/lib/services/tasks/timesheets";
import { createTenant, createUser, prisma, type TestTenant } from "../helpers/db";

const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-09T05:30:00Z"); // Wed 09 Dec 2026 11:00 IST
const DAY = "2026-12-08";

let t: TestTenant;
const emp: Record<string, string> = {};
const ctx: Record<string, AppContext> = {};

async function person(key: string, opts: { managerKey?: string; roles?: RoleKey[] } = {}): Promise<User> {
  const u = await createUser(t, {
    name: `Appr ${key}`,
    email: `appr-${key}-${uniq}@example.test`,
    withEmployee: true,
    managerId: opts.managerKey ? emp[opts.managerKey] : null,
    roles: opts.roles ?? [],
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

async function submitDay(key: string) {
  const e = await saveEntry(ctx[key], { workDate: DAY, minutes: 480, note: "Slab shuttering" }, NOW);
  const r = await submitTimesheet(ctx[key], DAY, null, NOW);
  return { r, sheet: await prisma.timesheet.findUniqueOrThrow({ where: { id: e.timesheetId } }) };
}

describe("pickTimesheetApprover (pure)", () => {
  const managers: Record<string, string | null> = { w: "s", s: "m", m: null, x: "gone", gone: "s", loop1: "loop2", loop2: "loop1" };
  const active = new Set(["w", "s", "m", "h", "x", "loop1", "loop2"]);
  const base = { managerOf: (id: string) => managers[id] ?? null, isActive: (id: string) => active.has(id), hrIds: ["h"], mdIds: ["m"] };

  it("goes to the reporting manager first", () => {
    expect(pickTimesheetApprover({ ...base, requesterId: "w" })).toEqual({ approverId: "s", via: "manager" });
    expect(pickTimesheetApprover({ ...base, requesterId: "s" })).toEqual({ approverId: "m", via: "manager" });
  });
  it("skips a manager who has left and goes one level up", () => {
    expect(pickTimesheetApprover({ ...base, requesterId: "x" })).toEqual({ approverId: "s", via: "upper" });
  });
  it("with no manager, falls back to HR Admin, then MD, never the person", () => {
    expect(pickTimesheetApprover({ ...base, requesterId: "m" })).toEqual({ approverId: "h", via: "hr" });
    expect(pickTimesheetApprover({ ...base, requesterId: "h", managerOf: () => null })).toEqual({ approverId: "m", via: "md" });
    expect(pickTimesheetApprover({ ...base, requesterId: "m", hrIds: ["m"], mdIds: ["m"] })).toEqual({ approverId: null, via: null });
  });
  it("never picks the person even if they are listed as their own manager", () => {
    expect(pickTimesheetApprover({ ...base, requesterId: "w", managerOf: (id) => (id === "w" ? "w" : null) })).toEqual({ approverId: "h", via: "hr" });
  });
  it("stops on a loop in the reporting line", () => {
    const r = pickTimesheetApprover({ ...base, requesterId: "loop1" });
    expect(r).toEqual({ approverId: "loop2", via: "manager" });
    expect(pickTimesheetApprover({ ...base, requesterId: "loop1", isActive: (id) => id === "h" })).toEqual({ approverId: "h", via: "hr" });
  });
});

describe("timesheet approval chain (database)", () => {
  beforeAll(async () => {
    t = await createTenant(`Timesheet Approver Test ${uniq}`);
    const users: Record<string, User> = {};
    users.md = await person("md", { roles: ["MD"] });
    users.hr = await person("hr", { managerKey: "md", roles: ["HR_ADMIN"] });
    users.sup = await person("sup", { managerKey: "md" });
    users.w1 = await person("w1", { managerKey: "sup" });
    users.lead = await person("lead", { managerKey: "sup" });
    users.w2 = await person("w2", { managerKey: "lead" });
    await prisma.employee.update({ where: { id: emp.lead }, data: { status: "EXITED" } });
    for (const [k, u] of Object.entries(users)) if (k !== "lead") ctx[k] = await contextFor(u);
  });

  afterAll(async () => {
    if (t) await deleteTenantRows(t.tenant.id);
  });

  it("a supervisor's own timesheet goes to their manager, and they can't approve it themselves", async () => {
    expect(timesheetRole(ctx.sup, emp.sup).canApprove).toBe(false);
    const { r, sheet } = await submitDay("sup");
    expect(r).toEqual({ status: "SUBMITTED" });
    expect(sheet.approverEmployeeId).toBe(emp.md);
    const step = await prisma.approvalStep.findFirstOrThrow({ where: { requestId: sheet.approvalRequestId! } });
    expect(step.approverEmployeeId).toBe(emp.md);

    const own = await taskError(() => decideTimesheet(ctx.sup, sheet.id, "approve", null, NOW));
    expect(own.status).toBe(403);
    expect(own.message).toMatch(/own timesheet/);
    await decideTimesheet(ctx.md, sheet.id, "approve", null, NOW);
    expect((await prisma.timesheet.findUniqueOrThrow({ where: { id: sheet.id } })).status).toBe("APPROVED");
  });

  it("the supervisor approves their crew's timesheet", async () => {
    const { sheet } = await submitDay("w1");
    expect(sheet.approverEmployeeId).toBe(emp.sup);
    const view = await weekView(ctx.sup, { employeeId: emp.w1, dateKey: DAY, now: NOW });
    expect(view.role.canApprove).toBe(true);
    await decideTimesheet(ctx.sup, sheet.id, "approve", null, NOW);
    expect((await prisma.timesheet.findUniqueOrThrow({ where: { id: sheet.id } })).status).toBe("APPROVED");
  });

  it("skips a manager who has left and goes to the level above", async () => {
    const { sheet } = await submitDay("w2");
    expect(sheet.approverEmployeeId).toBe(emp.sup);
  });

  it("the MD (no manager) is not auto-approved: it goes to HR Admin, who can decide it", async () => {
    const before = await weekView(ctx.md, { dateKey: DAY, now: NOW });
    expect(before.approver?.id).toBe(emp.hr);
    const { r, sheet } = await submitDay("md");
    expect(r).toEqual({ status: "SUBMITTED" });
    expect(sheet.approverEmployeeId).toBe(emp.hr);
    expect((await taskError(() => decideTimesheet(ctx.md, sheet.id, "approve", null, NOW))).status).toBe(403);
    const view = await weekView(ctx.hr, { employeeId: emp.md, dateKey: DAY, now: NOW });
    expect(view.role.canApprove).toBe(true);
    await decideTimesheet(ctx.hr, sheet.id, "approve", null, NOW);
    expect((await prisma.timesheet.findUniqueOrThrow({ where: { id: sheet.id } })).status).toBe("APPROVED");
  });

  it("HR Admin's own timesheet goes to their manager (the MD), not to themselves", async () => {
    const { sheet } = await submitDay("hr");
    expect(sheet.approverEmployeeId).toBe(emp.md);
    expect((await taskError(() => decideTimesheet(ctx.hr, sheet.id, "approve", null, NOW))).status).toBe(403);
  });
});
