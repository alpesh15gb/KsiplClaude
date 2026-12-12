// Assets services (src/lib/services/assets/*) against hrms_test.
// One tenant for the whole file, deleted afterwards (other test files may run
// against the same database, so nothing outside this tenant is touched).
//
// People used throughout:
//   md (MD, read-only register)      hr (HR Admin, manages assets)
//   mgr ── e1, e2                     other (no manager)
//   auditor (Auditor, no employee record: no access to assets)
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import { createSession } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import { decideApproval } from "@/lib/services/approvals";
import type { Result } from "@/lib/services/org-common";
import { createCategory, listCategories } from "@/lib/services/assets/categories";
import { createAsset, getAsset, listAssets, updateAsset } from "@/lib/services/assets/register";
import { changeAssetStatus, issueAsset, returnAsset, teamHoldings } from "@/lib/services/assets/assignments";
import { assetRequestQueue, createAssetRequest, myAssetRequests, withdrawAssetRequest } from "@/lib/services/assets/requests";
import { assetsHeldBy, employeeAssetHistory } from "@/lib/services/assets";
import { createTenant, createUser, prisma, type TestTenant } from "../helpers/db";

const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let t: TestTenant;
const emp: Record<string, string> = {};
const ctx: Record<string, AppContext> = {};
let laptops = "";
let phones = "";

async function person(key: string, opts: { managerKey?: string; roles?: ("MD" | "HR_ADMIN" | "AUDITOR")[]; noEmployee?: boolean } = {}): Promise<User> {
  const u = await createUser(t, {
    name: `Asset ${key}`,
    email: `asset-${key}-${uniq}@example.test`,
    withEmployee: !opts.noEmployee,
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

/** decideApproval outside a request: its audit line is recorded as a job. */
async function decide(c: AppContext, input: Parameters<typeof decideApproval>[1]) {
  const r = await decideApproval(c, input);
  if (!r.ok) throw new Error(`expected ok, got ${r.status}: ${r.error}`);
}

function failure<T>(r: Result<T>) {
  if (r.ok) throw new Error("expected a failure");
  return r;
}

async function newLaptop(name = "Test laptop") {
  return must(await createAsset(ctx.hr, { categoryId: laptops, name, condition: "NEW", purchaseCost: 85000 }));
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
  t = await createTenant(`Assets Services Test ${uniq}`);
  const users: Record<string, User> = {};
  users.md = await person("md", { roles: ["MD"] });
  users.hr = await person("hr", { roles: ["HR_ADMIN"] });
  users.mgr = await person("mgr");
  users.e1 = await person("e1", { managerKey: "mgr" });
  users.e2 = await person("e2", { managerKey: "mgr" });
  users.other = await person("other");
  users.auditor = await person("auditor", { roles: ["AUDITOR"], noEmployee: true });
  for (const [k, u] of Object.entries(users)) ctx[k] = await contextFor(u);
  laptops = must(await createCategory(ctx.hr, { code: "lap", name: "Laptop", icon: "laptop" })).id;
  phones = must(await createCategory(ctx.hr, { code: "PHN", name: "Phone", icon: "smartphone" })).id;
});

afterAll(async () => {
  if (t) await deleteTenantRows(t.tenant.id);
});

describe("register", () => {
  it("adds an asset with an auto tag, cost in paise and an ADDED event", async () => {
    const a = await newLaptop("Dell Latitude");
    expect(a.tag).toBe("LAP-0001");
    const row = await prisma.asset.findUniqueOrThrow({ where: { id: a.id } });
    expect(row).toMatchObject({ status: "IN_STOCK", condition: "NEW", purchaseCostPaise: 8_500_000, holderEmployeeId: null });
    expect(await prisma.assetEvent.count({ where: { assetId: a.id, type: "ADDED" } })).toBe(1);
    expect((await newLaptop()).tag).toBe("LAP-0002");
  });

  it("rejects a duplicate tag and a category code clash", async () => {
    const dup = failure(await createAsset(ctx.hr, { categoryId: laptops, name: "Copy", tag: "LAP-0001" }));
    expect(dup.status).toBe(409);
    expect(failure(await createCategory(ctx.hr, { code: "LAP", name: "Another" })).status).toBe(409);
  });

  it("lets only HR add or edit; MD can read the register but not change it", async () => {
    expect(failure(await createAsset(ctx.md, { categoryId: laptops, name: "Nope" })).status).toBe(403);
    expect(failure(await createAsset(ctx.e1, { categoryId: laptops, name: "Nope" })).status).toBe(403);
    expect(failure(await createCategory(ctx.md, { code: "XX", name: "Nope" })).status).toBe(403);
    const list = must(await listAssets(ctx.md, {}));
    expect(list.total).toBeGreaterThanOrEqual(2);
    expect(failure(await listAssets(ctx.e1, {})).status).toBe(403);
    expect(failure(await listAssets(ctx.mgr, {})).status).toBe(403);
    expect(failure(await listAssets(ctx.auditor, {})).status).toBe(403);
    expect(failure(await listCategories(ctx.auditor)).status).toBe(403);
  });
});

describe("issue and take back", () => {
  it("issues an in-stock asset and refuses to issue it again", async () => {
    const a = await newLaptop("Issue me");
    const r = must(await issueAsset(ctx.hr, a.id, { employeeId: emp.e1, condition: "NEW", note: "Joining kit" }));
    const row = await prisma.asset.findUniqueOrThrow({ where: { id: a.id } });
    expect(row).toMatchObject({ status: "ISSUED", holderEmployeeId: emp.e1 });
    const asg = await prisma.assetAssignment.findUniqueOrThrow({ where: { id: r.assignmentId } });
    expect(asg).toMatchObject({ employeeId: emp.e1, conditionAtIssue: "NEW", issueNote: "Joining kit", returnedAt: null });

    const again = failure(await issueAsset(ctx.hr, a.id, { employeeId: emp.e2 }));
    expect(again.status).toBe(409);
    expect(again.error).toContain("already issued");
    expect(await prisma.assetAssignment.count({ where: { assetId: a.id, returnedAt: null } })).toBe(1);
  });

  it("only HR can issue or take back", async () => {
    const a = await newLaptop("Guarded");
    expect(failure(await issueAsset(ctx.e1, a.id, { employeeId: emp.e1 })).status).toBe(403);
    expect(failure(await issueAsset(ctx.md, a.id, { employeeId: emp.e1 })).status).toBe(403);
    expect(failure(await issueAsset(ctx.mgr, a.id, { employeeId: emp.e1 })).status).toBe(403);
    must(await issueAsset(ctx.hr, a.id, { employeeId: emp.e1 }));
    expect(failure(await returnAsset(ctx.e1, a.id, { condition: "GOOD" })).status).toBe(403);
    expect(failure(await returnAsset(ctx.md, a.id, { condition: "GOOD" })).status).toBe(403);
  });

  it("taking back closes the assignment and keeps the history", async () => {
    const a = await newLaptop("Round trip");
    const first = must(await issueAsset(ctx.hr, a.id, { employeeId: emp.e1, condition: "NEW" }));
    must(await returnAsset(ctx.hr, a.id, { condition: "GOOD", note: "Moved to other site" }));

    const closed = await prisma.assetAssignment.findUniqueOrThrow({ where: { id: first.assignmentId } });
    expect(closed.returnedAt).not.toBeNull();
    expect(closed).toMatchObject({ conditionAtReturn: "GOOD", returnNote: "Moved to other site" });
    expect(await prisma.asset.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "IN_STOCK", holderEmployeeId: null, condition: "GOOD" });

    // Nothing left to take back.
    expect(failure(await returnAsset(ctx.hr, a.id, { condition: "GOOD" })).status).toBe(409);

    // Issue to someone else: both assignments stay, newest open.
    must(await issueAsset(ctx.hr, a.id, { employeeId: emp.e2 }));
    const asgs = await prisma.assetAssignment.findMany({ where: { assetId: a.id }, orderBy: { issuedAt: "asc" } });
    expect(asgs.map((x) => [x.employeeId, x.returnedAt === null])).toEqual([
      [emp.e1, false],
      [emp.e2, true],
    ]);
    const events = await prisma.assetEvent.findMany({ where: { assetId: a.id }, orderBy: { at: "asc" } });
    expect(events.map((e) => e.type)).toEqual(["ADDED", "ISSUED", "RETURNED", "ISSUED"]);

    const detail = must(await getAsset(ctx.hr, a.id));
    expect(detail.assignments).toHaveLength(2);
    const hist = must(await employeeAssetHistory(ctx.hr, emp.e1));
    expect(hist.history.some((h) => h.asset.id === a.id && h.returnedAt)).toBe(true);
    expect(hist.held.some((h) => h.assetId === a.id)).toBe(false);
  });

  it("a NOT_WORKING return goes to repair, not stock", async () => {
    const a = await newLaptop("Broken");
    must(await issueAsset(ctx.hr, a.id, { employeeId: emp.e2 }));
    const r = must(await returnAsset(ctx.hr, a.id, { condition: "NOT_WORKING" }));
    expect(r.status).toBe("IN_REPAIR");
    expect(failure(await issueAsset(ctx.hr, a.id, { employeeId: emp.e2 })).status).toBe(409);
    must(await changeAssetStatus(ctx.hr, a.id, { action: "repaired" }));
    must(await issueAsset(ctx.hr, a.id, { employeeId: emp.e2 }));
  });

  it("won't retire an issued asset; lost closes the holder's assignment; retired can't be edited", async () => {
    const a = await newLaptop("Lost one");
    must(await issueAsset(ctx.hr, a.id, { employeeId: emp.other }));
    expect(failure(await changeAssetStatus(ctx.hr, a.id, { action: "retire", note: "Scrapped" })).status).toBe(409);
    expect(failure(await changeAssetStatus(ctx.hr, a.id, { action: "lost" })).status).toBe(400); // note required
    must(await changeAssetStatus(ctx.hr, a.id, { action: "lost", note: "Left on the bus" }));
    expect(await prisma.assetAssignment.count({ where: { assetId: a.id, returnedAt: null } })).toBe(0);
    expect(await prisma.asset.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: "LOST", holderEmployeeId: null });
    must(await changeAssetStatus(ctx.hr, a.id, { action: "retire", note: "Written off" }));
    expect(failure(await updateAsset(ctx.hr, a.id, { categoryId: laptops, name: "Renamed" })).status).toBe(409);
    expect(failure(await issueAsset(ctx.hr, a.id, { employeeId: emp.e1 })).status).toBe(409);
  });
});

describe("who can see whose assets", () => {
  it("employees see their own; managers their team; HR and MD everyone; others nothing", async () => {
    const a = await newLaptop("Visible");
    must(await issueAsset(ctx.hr, a.id, { employeeId: emp.e1 }));

    expect(must(await assetsHeldBy(ctx.e1, emp.e1)).some((h) => h.assetId === a.id)).toBe(true);
    expect(must(await assetsHeldBy(ctx.mgr, emp.e1)).some((h) => h.assetId === a.id)).toBe(true);
    expect(must(await assetsHeldBy(ctx.hr, emp.e1)).some((h) => h.assetId === a.id)).toBe(true);
    expect(must(await assetsHeldBy(ctx.md, emp.e1)).some((h) => h.assetId === a.id)).toBe(true);
    expect(failure(await assetsHeldBy(ctx.e2, emp.e1)).status).toBe(403);
    expect(failure(await assetsHeldBy(ctx.other, emp.e1)).status).toBe(403);
    expect(failure(await assetsHeldBy(ctx.auditor, emp.e1)).status).toBe(403);

    // Asset detail: holder and their manager yes (without cost), a colleague no.
    const mine = must(await getAsset(ctx.e1, a.id));
    expect(mine.canManage).toBe(false);
    expect(mine.purchaseCostPaise ?? null).toBeNull();
    expect(must(await getAsset(ctx.mgr, a.id)).tag).toBe(mine.tag);
    expect(failure(await getAsset(ctx.e2, a.id)).status).toBe(403);
    expect(must(await getAsset(ctx.hr, a.id)).purchaseCostPaise).toBe(8_500_000);

    const team = must(await teamHoldings(ctx.mgr, { scope: "direct" }));
    expect(team.people.map((p) => p.person.id).sort()).toEqual([emp.e1, emp.e2].sort());
    expect(failure(await teamHoldings(ctx.e1)).status).toBe(403);
  });
});

describe("asset requests", () => {
  it("goes manager then HR, then HR fulfils it from stock", async () => {
    const req = must(await createAssetRequest(ctx.e1, { categoryId: phones, reasonKind: "PROJECT_NEED", reason: "Site photos and calls" }));
    expect(req.status).toBe("PENDING");
    const appr = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: req.approvalRequestId! }, include: { steps: true } });
    expect(appr).toMatchObject({ module: "assets", requestType: "ASSET_REQUEST", status: "PENDING" });
    const byOrder = appr.steps.map((s) => [s.order, s.approverEmployeeId]).sort();
    expect(byOrder).toEqual([
      [1, emp.mgr],
      [2, emp.hr],
    ]);

    // One open request per category.
    expect(failure(await createAssetRequest(ctx.e1, { categoryId: phones, reason: "Another one" })).status).toBe(409);
    // HR can't jump the queue: the manager decides first.
    expect(failure(await decideApproval(ctx.hr, { requestId: appr.id, decision: "APPROVE" })).ok).toBe(false);

    await decide(ctx.mgr, { requestId: appr.id, decision: "APPROVE" });
    expect((await prisma.assetRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe("PENDING");
    await decide(ctx.hr, { requestId: appr.id, decision: "APPROVE", comment: "Take one from stock" });
    const approved = await prisma.assetRequest.findUniqueOrThrow({ where: { id: req.id } });
    expect(approved.status).toBe("APPROVED");
    expect(approved.decidedAt).not.toBeNull();

    const queue = must(await assetRequestQueue(ctx.hr));
    expect(queue.ready.map((r) => r.id)).toContain(req.id);
    expect(failure(await assetRequestQueue(ctx.e1)).status).toBe(403);

    const phone = must(await createAsset(ctx.hr, { categoryId: phones, name: "Redmi Note" }));
    // Wrong person or wrong category can't use this request.
    expect(failure(await issueAsset(ctx.hr, phone.id, { employeeId: emp.e2, requestId: req.id })).status).toBe(400);
    must(await issueAsset(ctx.hr, phone.id, { employeeId: emp.e1, requestId: req.id }));
    const done = await prisma.assetRequest.findUniqueOrThrow({ where: { id: req.id } });
    expect(done).toMatchObject({ status: "FULFILLED", fulfilledAssetId: phone.id, fulfilledByUserId: ctx.hr.user.id });
    expect(must(await myAssetRequests(ctx.e1)).find((r) => r.id === req.id)?.status).toBe("FULFILLED");
  });

  it("a rejection reaches the request; the requester can withdraw a pending one", async () => {
    const r1 = must(await createAssetRequest(ctx.e2, { categoryId: laptops, reason: "Mine is slow" }));
    await decide(ctx.mgr, { requestId: r1.approvalRequestId!, decision: "REJECT", comment: "Get the old one repaired" });
    expect(await prisma.assetRequest.findUniqueOrThrow({ where: { id: r1.id } })).toMatchObject({ status: "REJECTED", decisionComment: "Get the old one repaired" });

    const r2 = must(await createAssetRequest(ctx.e2, { categoryId: laptops, reason: "Asking again" }));
    expect(failure(await withdrawAssetRequest(ctx.e1, r2.id)).status).toBe(403);
    must(await withdrawAssetRequest(ctx.e2, r2.id));
    expect((await prisma.assetRequest.findUniqueOrThrow({ where: { id: r2.id } })).status).toBe("WITHDRAWN");
    const appr = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: r2.approvalRequestId! }, include: { steps: true } });
    expect(appr.status).toBe("WITHDRAWN");
    expect(appr.steps.every((s) => s.status === "SKIPPED")).toBe(true);
  });

  it("validates the request and blocks people without assets.self", async () => {
    expect(failure(await createAssetRequest(ctx.e1, { categoryId: laptops, reason: "" })).status).toBe(400);
    expect(failure(await createAssetRequest(ctx.e1, { categoryId: "nope", reason: "Need it" })).status).toBe(400);
    expect(failure(await createAssetRequest(ctx.auditor, { categoryId: laptops, reason: "Need it" })).status).toBe(403);
  });

  it("writes an audit row for each change", async () => {
    const n = await prisma.auditLog.count({ where: { tenantId: t.tenant.id, entityType: { in: ["Asset", "AssetRequest", "AssetCategory"] } } });
    expect(n).toBeGreaterThan(10);
  });
});
