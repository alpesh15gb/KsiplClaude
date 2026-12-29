// QS module, part two: work order billing and over-billing, action points
// closed from a timesheet line, files on items, weekly plan against actual,
// staff cost, the monthly MIS, and the due / stuck alerts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RoleKey, User } from "@prisma/client";
import { createSession } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import { TaskError } from "@/lib/services/tasks/tasks";
import { saveEntry, weekView } from "@/lib/services/tasks/timesheets";
import { createItem, itemDetail, qsBoard, setItemStage, workReport } from "@/lib/services/tasks/qs";
import { addPoint, attachmentFile, attachmentsOf, canSeeCost, misReport, overBillingWarning, planView, runQsAlerts, savePlan, sniffQsFile, updatePoint, uploadAttachment, workOrderBilling } from "@/lib/services/tasks/qs-more";
import { costPerMinutePaise, stuckDays } from "@/shared/qs";
import { createTenant, createUser, prisma, type TestTenant } from "../helpers/db";

const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2026-12-09T05:30:00Z"); // Wed 09 Dec 2026 11:00 IST
const DAY = "2026-12-08";
const WEEK = "2026-12-07";

describe("QS part two rules (pure)", () => {
  it("counts days stuck at a stage, but not for finished, on-hold or scheduled items", () => {
    expect(stuckDays({ kind: "RA_BILL", stage: "UNDER_CHECK", stageSince: "2026-11-20" }, "2026-12-09")).toBe(19);
    expect(stuckDays({ kind: "RA_BILL", stage: "UNDER_CHECK", stageSince: "2026-12-01" }, "2026-12-09")).toBeNull();
    expect(stuckDays({ kind: "RA_BILL", stage: "PAID", stageSince: "2026-10-01" }, "2026-12-09")).toBeNull();
    expect(stuckDays({ kind: "WORK_ORDER", stage: "ISSUED", stageSince: "2026-08-01" }, "2026-12-09")).toBeNull();
    expect(stuckDays({ kind: "WORK_ORDER", stage: "FOR_APPROVAL", stageSince: "2026-11-01" }, "2026-12-09")).toBe(38);
    expect(stuckDays({ kind: "RA_BILL", stage: "ON_HOLD", stageSince: "2026-10-01" }, "2026-12-09")).toBeNull();
    expect(stuckDays({ kind: "MEETING", stage: "HELD", stageSince: "2026-12-01" }, "2026-12-09")).toBe(8);
  });
  it("turns a monthly salary into cost per minute", () => {
    expect(costPerMinutePaise(208 * 60 * 100, 208)).toBe(100);
  });
  it("accepts PDF, photos and Office files by their bytes, and refuses anything else", () => {
    expect(sniffQsFile(new TextEncoder().encode("%PDF-1.4 ..."), "bill.pdf")?.mime).toBe("application/pdf");
    expect(sniffQsFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]), "MB.xlsx")?.ext).toBe("xlsx");
    expect(sniffQsFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]), "evil.zip")).toBeNull();
    expect(sniffQsFile(new TextEncoder().encode("<script>"), "x.pdf")).toBeNull();
  });
});

let t: TestTenant;
const emp: Record<string, string> = {};
const ctx: Record<string, AppContext> = {};
let projectA = "";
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

describe("QS part two (database)", () => {
  beforeAll(async () => {
    t = await createTenant(`QS More Test ${uniq}`);
    const users: Record<string, User> = {};
    users.lead = await person("lead", { roles: ["MD"] });
    users.qs = await person("qs", { managerKey: "lead" });
    users.other = await person("other", { managerKey: "lead" });
    for (const [k, u] of Object.entries(users)) ctx[k] = await contextFor(u);
    await prisma.timesheetPolicy.create({ data: { tenantId: t.tenant.id, mode: "QS", period: "DAILY", costBasis: "GROSS", standardHoursPerMonth: 200 } });
    projectA = (await prisma.project.create({ data: { tenantId: t.tenant.id, code: `A${uniq}`, name: "Block C Tower" } })).id;
    // ₹1,20,000 a month over 200 hours = ₹600 an hour = 1,000 paise a minute.
    await prisma.payrollEmployeeSalary.create({ data: { tenantId: t.tenant.id, employeeId: emp.qs, effectiveFrom: new Date("2026-04-01T00:00:00Z"), annualCtcPaise: BigInt(1_800_000_00), monthlyGrossPaise: BigInt(1_20_000_00) } });
  });

  afterAll(async () => {
    if (t) await deleteTenantRows(t.tenant.id);
  });

  let wo = "";
  let bill1 = "";
  let meeting = "";
  let point = "";

  it("links bills to their work order, shows the balance, and warns when billed past the value", async () => {
    wo = (await createItem(ctx.qs, { projectId: projectA, kind: "WORK_ORDER", refNo: "WO-112", title: "Shuttering, Tower C", party: "Sharma Contractors", amountPaise: BigInt(10_00_000_00) }, NOW)).id;
    bill1 = (await createItem(ctx.qs, { projectId: projectA, kind: "SUB_BILL", refNo: "SB-01", title: "Shuttering bill 1", workOrderId: wo, amountPaise: BigInt(6_00_000_00), certifiedPaise: BigInt(5_80_000_00) }, NOW)).id;
    expect(await overBillingWarning(t.tenant.id, bill1)).toBeNull();
    const b2 = await createItem(ctx.qs, { projectId: projectA, kind: "SUB_BILL", refNo: "SB-02", title: "Shuttering bill 2", workOrderId: wo, amountPaise: BigInt(5_00_000_00) }, NOW);
    const billing = (await workOrderBilling(t.tenant.id, [wo])).get(wo)!;
    expect(billing.billedPaise).toBe(11_00_000_00);
    expect(billing.balancePaise).toBe(-1_00_000_00);
    expect(billing.overBilled).toBe(true);
    expect(await overBillingWarning(t.tenant.id, b2.id)).toMatch(/more than its value/);
    // A cancelled bill no longer counts.
    await setItemStage(ctx.qs, b2.id, "CANCELLED", "Raised twice", NOW);
    expect((await workOrderBilling(t.tenant.id, [wo])).get(wo)!.overBilled).toBe(false);
    // Only bills can point at a work order, and only one in the same project.
    const bad = await taskError(() => createItem(ctx.qs, { projectId: projectA, kind: "REPORT", title: "MPR", workOrderId: wo }, NOW));
    expect(bad.status).toBe(400);
    const d = await itemDetail(ctx.lead, wo, NOW);
    expect(d.bills).toHaveLength(2);
    expect(d.billing!.billedPaise).toBe(6_00_000_00);
  });

  it("adds action points to a meeting and lets the owner close one from a timesheet line", async () => {
    meeting = (await createItem(ctx.lead, { projectId: projectA, kind: "MEETING", title: "Client billing review", stage: "HELD" }, NOW)).id;
    point = (await addPoint(ctx.lead, meeting, { text: "Send revised BOQ for extra items", ownerEmployeeId: emp.qs, dueDate: "2026-12-07" })).id;
    const n = await prisma.workNotification.count({ where: { tenantId: t.tenant.id, recipientEmployeeId: emp.qs, kind: "qs.action_point" } });
    expect(n).toBe(1);
    const wv = await weekView(ctx.qs, { dateKey: DAY, now: NOW });
    expect(wv.qsPoints.map((p) => p.id)).toContain(point);
    // Someone else can't close it from their own line.
    const e0 = await saveEntry(ctx.other, { workDate: DAY, minutes: 30, note: "Looked at BOQ", qsKind: "SITE_VISIT", projectId: projectA, closePointIds: [point] }, NOW);
    expect((await prisma.qsActionPoint.findUnique({ where: { id: point } }))!.doneAt).toBeNull();
    expect(e0.id).toBeTruthy();
    const e = await saveEntry(ctx.qs, { workDate: DAY, minutes: 90, note: "Prepared and sent revised BOQ", qsItemId: meeting, projectId: projectA, closePointIds: [point] }, NOW);
    const p = await prisma.qsActionPoint.findUnique({ where: { id: point } });
    expect(p!.doneEntryId).toBe(e.id);
    expect(p!.doneByEmployeeId).toBe(emp.qs);
    // The other person can't reopen it; the owner can.
    expect((await taskError(() => updatePoint(ctx.other, point, { done: false }))).status).toBe(403);
    await updatePoint(ctx.qs, point, { done: false }, NOW);
    await updatePoint(ctx.qs, point, { done: true }, NOW);
  });

  it("stores files on an item encrypted, refuses duplicates and other file types", async () => {
    const bytes = new TextEncoder().encode("%PDF-1.4 measurement sheet");
    const a = await uploadAttachment(ctx.qs, bill1, { name: "MB sheet.pdf", bytes }, "JMR signed");
    expect((await taskError(() => uploadAttachment(ctx.qs, bill1, { name: "again.pdf", bytes }))).status).toBe(409);
    expect((await taskError(() => uploadAttachment(ctx.qs, bill1, { name: "x.exe", bytes: new Uint8Array([0x4d, 0x5a, 0, 0, 0]) }))).status).toBe(400);
    const raw = await prisma.qsAttachment.findUnique({ where: { id: a.id } });
    expect(Buffer.from(raw!.dataEnc).includes(Buffer.from("measurement sheet"))).toBe(false);
    const f = await attachmentFile(ctx.lead, a.id);
    expect(Buffer.from(f.bytes).toString()).toBe("%PDF-1.4 measurement sheet");
    expect((await attachmentsOf(t.tenant.id, bill1))[0].note).toBe("JMR signed");
  });

  it("compares the weekly plan with what the timesheet shows", async () => {
    await savePlan(ctx.qs, { weekKey: WEEK, kind: "SUB_BILL", itemId: bill1, targetStage: "CERTIFIED", plannedHours: 4 });
    await savePlan(ctx.qs, { weekKey: WEEK, kind: "REPORT", projectId: projectA, title: "Monthly progress report", plannedHours: 3 });
    await saveEntry(ctx.qs, { workDate: DAY, minutes: 120, note: "Checked bill 1 quantities", qsItemId: bill1, projectId: projectA, qsStage: "CERTIFIED" }, NOW);
    // A supervisor can plan for the team; a team-mate can't plan for someone else.
    expect((await taskError(() => savePlan(ctx.other, { weekKey: WEEK, employeeId: emp.qs, kind: "REPORT", projectId: projectA, title: "x" }))).status).toBe(403);
    const v = await planView(ctx.lead, { weekKey: "2026-12-09", employeeId: emp.qs }, NOW);
    expect(v.weekKey).toBe(WEEK);
    const row = v.rows[0];
    const billLine = row.lines.find((l) => l.itemId === bill1)!;
    expect(billLine.actualMinutes).toBe(120);
    expect(billLine.status).toBe("done");
    expect(row.lines.find((l) => l.kind === "REPORT")!.status).toBe("not_started");
    expect(row.unplanned).toBe(90); // the BOQ work on the meeting wasn't planned
    expect(row.done).toBe(1);
  });

  it("shows staff cost only to people who may see pay, and adds it up per bill", async () => {
    expect(canSeeCost(ctx.lead)).toBe(true);
    expect(canSeeCost(ctx.qs)).toBe(false);
    const r = await workReport(ctx.lead, { fromKey: WEEK, toKey: "2026-12-13" });
    expect(r.showCost).toBe(true);
    const billRow = r.byItem.find((i) => i.id === bill1)!;
    expect(billRow.costPaise).toBe(120 * 1000);
    expect(r.costMissing).toContain("QS other");
    const mine = await workReport(ctx.qs, { fromKey: WEEK, toKey: "2026-12-13" });
    expect(mine.showCost).toBe(false);
    expect(mine.byItem.every((i) => i.costPaise === 0)).toBe(true);
    const d = await itemDetail(ctx.lead, bill1, NOW);
    expect(d.cost!.totalPaise).toBe(120_000);
    expect((await itemDetail(ctx.qs, bill1, NOW)).cost).toBeNull();
  });

  it("puts the month's bills into the MIS per project", async () => {
    const m = await misReport(ctx.lead, { month: "2026-12" }, NOW);
    const row = m.rows.find((r) => r.project.id === projectA)!;
    expect(row.subReceived.count).toBe(2);
    expect(row.subCertified.count).toBe(1);
    expect(row.subCertified.amountPaise).toBe(5_80_000_00);
    expect(row.openPoints).toBe(0);
    expect(row.minutes).toBe(30 + 90 + 120);
    expect(row.costPaise).toBe((90 + 120) * 1000);
    expect((await taskError(() => misReport(ctx.other, { month: "2026-12" }, NOW))).status).toBe(403);
  });

  it("sends due, overdue and stuck alerts once, to the owner and their manager", async () => {
    const r = await createItem(ctx.qs, { projectId: projectA, kind: "RA_BILL", refNo: "RA-09", title: "Finishes", ownerEmployeeId: emp.qs, dueDate: "2026-12-05" }, NOW);
    await prisma.qsItem.update({ where: { id: r.id }, data: { stageSince: new Date("2026-11-10T06:00:00Z") } });
    const late = await addPoint(ctx.lead, meeting, { text: "Get client sign on JMR", ownerEmployeeId: emp.other, dueDate: "2026-12-01" });
    const first = await runQsAlerts(t.tenant.id, NOW);
    expect(first.sent).toBeGreaterThanOrEqual(5);
    const kinds = async (to: string) => (await prisma.workNotification.findMany({ where: { tenantId: t.tenant.id, recipientEmployeeId: to, kind: { startsWith: "qs." } }, select: { kind: true } })).map((n) => n.kind).sort();
    expect(await kinds(emp.qs)).toEqual(expect.arrayContaining(["qs.overdue", "qs.stuck"]));
    expect(await kinds(emp.lead)).toEqual(expect.arrayContaining(["qs.overdue", "qs.stuck"]));
    expect(await kinds(emp.other)).toContain("qs.point_overdue");
    const again = await runQsAlerts(t.tenant.id, NOW);
    expect(again.sent).toBe(0);
    expect(late.id).toBeTruthy();
    const board = await qsBoard(ctx.lead, {}, NOW);
    expect(board.stuck.map((s) => s.id)).toContain(r.id);
    expect(board.points.map((p) => p.id)).toContain(late.id);
  });
});
