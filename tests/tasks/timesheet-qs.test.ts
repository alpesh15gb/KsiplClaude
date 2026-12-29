// QS department timesheets: the register of bills / work orders / reports,
// QS lines on a timesheet (kind, item, stage), the stage moving from a line,
// reject with a reason and marked lines, review history, and the work report.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RoleKey, User } from "@prisma/client";
import { createSession } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import { TaskError } from "@/lib/services/tasks/tasks";
import { decideTimesheet, saveEntry, submitTimesheet, weekView } from "@/lib/services/tasks/timesheets";
import { createItem, itemDetail, qsBoard, setItemStage, workReport } from "@/lib/services/tasks/qs";
import { timesheetExtras } from "@/lib/services/tasks/admin";
import { firstStage, isDoneStage, isOverdue, isValidStage, parseAmountToPaise, qsStages } from "@/shared/qs";
import { createTenant, createUser, prisma, type TestTenant } from "../helpers/db";

const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-09T05:30:00Z"); // Wed 09 Dec 2026 11:00 IST
const DAY = "2026-12-08";

describe("QS rules (pure)", () => {
  it("parses Indian amounts to paise", () => {
    expect(parseAmountToPaise("12.5 L")).toBe(BigInt(125_000_000));
    expect(parseAmountToPaise("₹1,25,000")).toBe(BigInt(12_500_000));
    expect(parseAmountToPaise("2cr")).toBe(BigInt(2_000_000_000));
    expect(parseAmountToPaise("Rs. 850")).toBe(BigInt(85_000));
    expect(parseAmountToPaise("")).toBeNull();
    expect(parseAmountToPaise("abc")).toBeNull();
  });
  it("knows each kind's stages and which one is done", () => {
    expect(firstStage("RA_BILL")).toBe("PREPARING");
    expect(isValidStage("RA_BILL", "CERTIFIED")).toBe(true);
    expect(isValidStage("RA_BILL", "NOPE")).toBe(false);
    expect(isDoneStage("RA_BILL", "PAID")).toBe(true);
    expect(isDoneStage("RA_BILL", "CERTIFIED")).toBe(false);
    for (const k of ["RA_BILL", "SUB_BILL", "WORK_ORDER", "MEETING"] as const) expect(qsStages(k).length).toBeGreaterThan(1);
  });
  it("calls an item overdue only when it is open, not on hold, and past its date", () => {
    expect(isOverdue({ kind: "RA_BILL", stage: "PREPARING", dueDate: "2026-12-01" }, "2026-12-09")).toBe(true);
    expect(isOverdue({ kind: "RA_BILL", stage: "PAID", dueDate: "2026-12-01" }, "2026-12-09")).toBe(false);
    expect(isOverdue({ kind: "RA_BILL", stage: "ON_HOLD", dueDate: "2026-12-01" }, "2026-12-09")).toBe(false);
    expect(isOverdue({ kind: "RA_BILL", stage: "PREPARING", dueDate: "2026-12-20" }, "2026-12-09")).toBe(false);
  });
});

let t: TestTenant;
const emp: Record<string, string> = {};
const ctx: Record<string, AppContext> = {};
let projectA = "";
let projectB = "";

async function person(key: string, opts: { managerKey?: string; roles?: RoleKey[] } = {}): Promise<User> {
  const u = await createUser(t, { name: `QS ${key}`, email: `qs-${key}-${uniq}@example.test`, withEmployee: true, managerId: opts.managerKey ? emp[opts.managerKey] : null, roles: opts.roles ?? [] });
  emp[key] = u.employeeId!;
  return u;
}
async function contextFor(user: User): Promise<AppContext> {
  const { token } = await createSession(user, { channel: "API" });
  const c = await buildContext(token);
  if (!c) throw new Error("no context");
  return c;
}
async function taskError(fn: () => Promise<unknown>): Promise<TaskError> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof TaskError) return e;
    throw e;
  }
  throw new Error("expected a TaskError");
}
async function deleteTenantRows(tenantId: string) {
  await prisma.session.deleteMany({ where: { user: { tenantId } } });
  const tables = (await prisma.$queryRaw<{ table_name: string }[]>`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenantId'`).map((r) => r.table_name);
  const edges = await prisma.$queryRaw<{ child: string; parent: string }[]>`
    SELECT c.relname AS child, p.relname AS parent FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class p ON p.oid = k.confrelid JOIN pg_namespace n ON n.oid = c.relnamespace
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
  for (const table of order) await prisma.$executeRawUnsafe(`DELETE FROM "public"."${table.replace(/"/g, '""')}" WHERE "tenantId" = $1`, tenantId);
  await prisma.tenant.delete({ where: { id: tenantId } });
}

describe("QS timesheets (database)", () => {
  beforeAll(async () => {
    t = await createTenant(`QS Timesheet Test ${uniq}`);
    const users: Record<string, User> = {};
    users.lead = await person("lead", { roles: ["MD"] });
    users.qs = await person("qs", { managerKey: "lead" });
    users.other = await person("other", { managerKey: "lead" });
    for (const [k, u] of Object.entries(users)) ctx[k] = await contextFor(u);
    await prisma.timesheetPolicy.create({ data: { tenantId: t.tenant.id, mode: "QS", period: "DAILY" } });
    projectA = (await prisma.project.create({ data: { tenantId: t.tenant.id, code: `A${uniq}`, name: "Block C Tower" } })).id;
    projectB = (await prisma.project.create({ data: { tenantId: t.tenant.id, code: `B${uniq}`, name: "Metro Depot" } })).id;
  });

  afterAll(async () => {
    if (t) await deleteTenantRows(t.tenant.id);
  });

  let raBill = "";
  let sheetId = "";
  let lineId = "";

  it("adds a bill to the register, starting at its first stage, and refuses a duplicate number", async () => {
    const item = await createItem(ctx.qs, { projectId: projectA, kind: "RA_BILL", refNo: "RA-07", title: "Slab and columns up to 5th floor", party: "ABC Developers", amountPaise: BigInt(125_000_000) }, NOW);
    raBill = item.id;
    expect(item.stage).toBe("PREPARING");
    const dup = await taskError(() => createItem(ctx.qs, { projectId: projectA, kind: "RA_BILL", refNo: "RA-07", title: "Again" }, NOW));
    expect(dup.status).toBe(409);
    expect(await prisma.qsItemEvent.count({ where: { itemId: raBill } })).toBe(1);
  });

  it("in QS mode a line needs the kind, the project and the item", async () => {
    expect((await taskError(() => saveEntry(ctx.qs, { workDate: DAY, minutes: 60, note: "x" }, NOW))).field).toBe("qsKind");
    expect((await taskError(() => saveEntry(ctx.qs, { workDate: DAY, minutes: 60, note: "x", qsKind: "RA_BILL", projectId: projectA }, NOW))).field).toBe("qsItemId");
    const wrongProject = await taskError(() => saveEntry(ctx.qs, { workDate: DAY, minutes: 60, note: "x", qsKind: "RA_BILL", projectId: projectB, qsItemId: raBill }, NOW));
    expect(wrongProject.field).toBe("qsItemId");
    const badStage = await taskError(() => saveEntry(ctx.qs, { workDate: DAY, minutes: 60, note: "x", qsItemId: raBill, projectId: projectA, qsStage: "FINISHED" }, NOW));
    expect(badStage.field).toBe("qsStage");
    // A site visit needs no register item.
    const m = await saveEntry(ctx.qs, { workDate: DAY, minutes: 60, note: "Joint measurement visit with client engineer", qsKind: "SITE_VISIT", projectId: projectB }, NOW);
    expect(m.qsKind).toBe("SITE_VISIT");
  });

  it("a line that moves the bill's stage updates the register and records who moved it", async () => {
    const e = await saveEntry(ctx.qs, { workDate: DAY, minutes: 360, note: "Prepared abstract and measurement sheets, sent to client", qsItemId: raBill, projectId: projectA, qsStage: "SUBMITTED" }, NOW);
    lineId = e.id;
    sheetId = e.timesheetId;
    expect(e.qsKind).toBe("RA_BILL");
    const item = await prisma.qsItem.findUniqueOrThrow({ where: { id: raBill } });
    expect(item.stage).toBe("SUBMITTED");
    const ev = await prisma.qsItemEvent.findFirstOrThrow({ where: { itemId: raBill, toStage: "SUBMITTED" } });
    expect(ev.fromStage).toBe("PREPARING");
    expect(ev.entryId).toBe(e.id);
    expect(ev.byEmployeeId).toBe(emp.qs);
    // Moving it on from the register, then editing the old line's hours, doesn't move it back.
    await setItemStage(ctx.qs, raBill, "UNDER_CHECK", "Client QS checking", NOW);
    await saveEntry(ctx.qs, { id: lineId, workDate: DAY, minutes: 330, note: "Prepared abstract and measurement sheets, sent to client", qsItemId: raBill, projectId: projectA, qsStage: "SUBMITTED" }, NOW);
    expect((await prisma.qsItem.findUniqueOrThrow({ where: { id: raBill } })).stage).toBe("UNDER_CHECK");
  });

  it("the supervisor sees what was worked on in the week view and the item page", async () => {
    const view = await weekView(ctx.lead, { employeeId: emp.qs, dateKey: DAY, now: NOW });
    const line = view.entries.find((x) => x.id === lineId)!;
    expect(line.qsItem?.refNo).toBe("RA-07");
    expect(line.qsStage).toBe("SUBMITTED");
    const d = await itemDetail(ctx.lead, raBill, NOW);
    expect(d.totalMinutes).toBe(330);
    expect(d.entries.length).toBe(1);
  });

  it("reject needs a reason, keeps the marked lines, and the history shows submit, reject, resubmit, approve", async () => {
    await submitTimesheet(ctx.qs, DAY, null, NOW);
    const noReason = await taskError(() => decideTimesheet(ctx.lead, sheetId, "reject", "", NOW));
    expect(noReason.status).toBe(400);
    await decideTimesheet(ctx.lead, sheetId, "reject", "Split the RA-07 hours between measurement and abstract.", NOW, { [lineId]: "Too much for one line" });
    const s = await prisma.timesheet.findUniqueOrThrow({ where: { id: sheetId } });
    expect(s.status).toBe("RETURNED");
    expect((await prisma.timesheetEntry.findUniqueOrThrow({ where: { id: lineId } })).approverComment).toBe("Too much for one line");

    await saveEntry(ctx.qs, { id: lineId, workDate: DAY, minutes: 300, note: "Abstract and sent to client", qsItemId: raBill, projectId: projectA, qsStage: "SUBMITTED" }, NOW);
    await submitTimesheet(ctx.qs, DAY, null, NOW);
    await decideTimesheet(ctx.lead, sheetId, "approve", null, NOW);

    const extras = await timesheetExtras(ctx.lead, sheetId);
    expect(extras!.history.map((h) => h.action)).toEqual(["SUBMITTED", "REJECTED", "SUBMITTED", "APPROVED"]);
    const rej = extras!.history[1];
    expect(rej.comment).toMatch(/Split the RA-07/);
    expect(rej.by).toBe("QS lead");
    expect(rej.lines).toHaveLength(1);
    expect(rej.lines[0].comment).toBe("Too much for one line");
    expect(rej.lines[0].label).toMatch(/RA-07/);
  });

  it("the work report adds up project-wise and employee-wise, and the board counts bills by stage", async () => {
    const mb = await createItem(ctx.other, { projectId: projectA, kind: "MEASUREMENT", refNo: "MB-12", title: "4th floor slab" }, NOW);
    await saveEntry(ctx.other, { workDate: DAY, minutes: 120, note: "Took site measurements for 4th floor slab", qsItemId: mb.id, projectId: projectA }, NOW);
    const r = await workReport(ctx.lead, { fromKey: "2026-12-07", toKey: "2026-12-13" });
    expect(r.total.minutes).toBe(300 + 60 + 120);
    const a = r.byProject.find((p) => p.id === projectA)!;
    expect(a.minutes).toBe(420);
    const q = r.byEmployee.find((p) => p.id === emp.qs)!;
    expect(q.minutes).toBe(360);
    expect(q.approved).toBe(360);
    expect(r.lines.length).toBe(3);

    const own = await workReport(ctx.other, { fromKey: "2026-12-07", toKey: "2026-12-13" });
    expect(own.total.minutes).toBe(120);
    expect((await taskError(() => workReport(ctx.other, { fromKey: "2026-12-07", toKey: "2026-12-13", employeeId: emp.qs }))).status).toBe(403);

    const board = await qsBoard(ctx.lead, {}, NOW);
    const ra = board.lanes.find((l) => l.kind === "RA_BILL")!;
    expect(ra.stages.find((s) => s.key === "UNDER_CHECK")!.count).toBe(1);
  });
});
