// The unified approvals inbox: filter by type, counts per type, approve-all.
// One tenant for the whole file, deleted afterwards.
//
//   mgr ── e1, e2      (asset requests go to mgr)
//   a payroll request from e1 also waits on mgr, and must never be approved in bulk
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import { createSession } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import { approveMany, canApproveInBulk, countWaiting, countWaitingByModule, listApprovals } from "@/lib/services/approvals";
import type { Result } from "@/lib/services/org-common";
import { createCategory } from "@/lib/services/assets/categories";
import { createAssetRequest } from "@/lib/services/assets/requests";
import { createTenant, createUser, prisma, type TestTenant } from "../helpers/db";

const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let t: TestTenant;
const emp: Record<string, string> = {};
const ctx: Record<string, AppContext> = {};
const ids: Record<string, string> = {};

async function person(key: string, opts: { managerKey?: string; roles?: ("HR_ADMIN" | "MD")[] } = {}): Promise<User> {
  const u = await createUser(t, {
    name: `Inbox ${key}`,
    email: `inbox-${key}-${uniq}@example.test`,
    withEmployee: true,
    managerId: opts.managerKey ? emp[opts.managerKey] : null,
    roles: opts.roles ?? [],
  });
  if (u.employeeId) emp[key] = u.employeeId;
  return u;
}

async function contextFor(user: User): Promise<AppContext> {
  const { token } = await createSession(user, { channel: "API" });
  const c = await buildContext(token);
  if (!c) throw new Error("no context");
  return c;
}

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.status}: ${r.error}`);
  return r.data;
}

async function deleteTenantRows(tenantId: string) {
  await prisma.session.deleteMany({ where: { user: { tenantId } } });
  const tables = (
    await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenantId'`
  ).map((r) => r.table_name);
  const edges = await prisma.$queryRaw<{ child: string; parent: string }[]>`
    SELECT c.relname AS child, p.relname AS parent
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class p ON p.oid = k.confrelid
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
  for (const table of order) await prisma.$executeRawUnsafe(`DELETE FROM "public"."${table.replace(/"/g, '""')}" WHERE "tenantId" = $1`, tenantId);
  await prisma.tenant.delete({ where: { id: tenantId } });
}

beforeAll(async () => {
  t = await createTenant(`Approvals Inbox Test ${uniq}`);
  const users: Record<string, User> = {};
  users.hr = await person("hr", { roles: ["HR_ADMIN"] });
  users.mgr = await person("mgr");
  users.e1 = await person("e1", { managerKey: "mgr" });
  users.e2 = await person("e2", { managerKey: "mgr" });
  for (const [k, u] of Object.entries(users)) ctx[k] = await contextFor(u);

  const laptops = must(await createCategory(ctx.hr, { code: "LAP", name: "Laptop", icon: "laptop" })).id;
  ids.a1 = must(await createAssetRequest(ctx.e1, { categoryId: laptops, reason: "Mine is slow" })).approvalRequestId!;
  ids.a2 = must(await createAssetRequest(ctx.e2, { categoryId: laptops, reason: "New starter kit" })).approvalRequestId!;

  // A pay change waiting on the same manager: must always be decided one by one.
  const pay = await prisma.approvalRequest.create({
    data: {
      tenantId: t.tenant.id,
      module: "payroll",
      requestType: "SALARY_REVISION",
      entityType: "PayrollEmployeeSalary",
      entityId: "test-entity",
      requesterEmployeeId: emp.e1,
      steps: { create: [{ tenantId: t.tenant.id, order: 1, approverEmployeeId: emp.mgr }] },
    },
  });
  ids.pay = pay.id;

  // Make sure the asset requests really wait on the manager (not on HR) in this setup.
  const waitingOnMgr = await prisma.approvalStep.count({ where: { tenantId: t.tenant.id, approverEmployeeId: emp.mgr, status: "WAITING" } });
  if (waitingOnMgr < 3) {
    for (const id of [ids.a1, ids.a2]) {
      await prisma.approvalStep.updateMany({ where: { requestId: id }, data: { approverEmployeeId: emp.mgr } });
    }
  }
});

afterAll(async () => {
  if (t) await deleteTenantRows(t.tenant.id);
});

describe("approvals inbox", () => {
  it("counts waiting requests by type", async () => {
    const by = await countWaitingByModule(ctx.mgr);
    expect(by.assets).toBe(2);
    expect(by.payroll).toBe(1);
    expect(await countWaiting(ctx.mgr)).toBe(3);
    expect(await countWaitingByModule(ctx.e1)).toEqual({});
  });

  it("filters the list by type", async () => {
    const assets = must(await listApprovals(ctx.mgr, { tab: "waiting", module: "assets" }));
    expect(assets.total).toBe(2);
    expect(assets.items.map((c) => c.module)).toEqual(["assets", "assets"]);
    const payroll = must(await listApprovals(ctx.mgr, { tab: "waiting", module: "payroll" }));
    expect(payroll.items.map((c) => c.id)).toEqual([ids.pay]);
    const all = must(await listApprovals(ctx.mgr, { tab: "waiting" }));
    expect(all.total).toBe(3);
  });

  it("rejects an unknown type", async () => {
    const r = await listApprovals(ctx.mgr, { tab: "waiting", module: "nonsense" as never });
    expect(r.ok).toBe(false);
  });

  it("marks money and outside punches as one-by-one", () => {
    expect(canApproveInBulk({ requestType: "SALARY_REVISION", canDecide: true })).toBe(false);
    expect(canApproveInBulk({ requestType: "PAYROLL_RUN", canDecide: true })).toBe(false);
    expect(canApproveInBulk({ requestType: "MOBILE_PUNCH_OUTSIDE", canDecide: true })).toBe(false);
    expect(canApproveInBulk({ requestType: "LEAVE", canDecide: true })).toBe(true);
    expect(canApproveInBulk({ requestType: "LEAVE", canDecide: false })).toBe(false);
  });

  it("does nothing for someone who isn't the approver", async () => {
    const r = must(await approveMany(ctx.e1, { requestIds: [ids.a1, ids.a2, ids.pay] }));
    expect(r.approved).toBe(0);
    expect(r.skipped).toBe(3);
    const still = await prisma.approvalRequest.count({ where: { id: { in: [ids.a1, ids.a2] }, status: "PENDING" } });
    expect(still).toBe(2);
  });

  it("approves everything it can and leaves the payroll request waiting", async () => {
    const r = must(await approveMany(ctx.mgr, { requestIds: [ids.a1, ids.a2, ids.pay] }));
    expect(r).toMatchObject({ approved: 2, skipped: 1, failed: [] });
    // The manager's own step on each asset request is approved (a later step may still wait on HR)...
    const mine = await prisma.approvalStep.findMany({ where: { approverEmployeeId: emp.mgr, requestId: { in: [ids.a1, ids.a2, ids.pay] } }, select: { requestId: true, status: true } });
    const step = Object.fromEntries(mine.map((x) => [x.requestId, x.status]));
    expect(step[ids.a1]).toBe("APPROVED");
    expect(step[ids.a2]).toBe("APPROVED");
    // ...and the pay change is untouched.
    expect(step[ids.pay]).toBe("WAITING");
    expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: ids.pay } })).status).toBe("PENDING");
    expect(await countWaitingByModule(ctx.mgr)).toEqual({ payroll: 1 });
  });

  it("needs at least one request", async () => {
    const r = await approveMany(ctx.mgr, { requestIds: [] });
    expect(r.ok).toBe(false);
  });
});
