// Contract labour: wage arithmetic, checks, and the services against hrms_test.
// One tenant for the whole file, deleted afterwards.
//   hr (HR Admin)  md (MD, read-only)  mgr (supervisor of site A) ── e1   other (no access)
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import { createSession } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import type { Result } from "@/lib/services/org-common";
import { complianceChecks, totalsOf, wageRow, wagesDueBy } from "@/lib/services/contractors/wages";
import { getContractor, getMuster, listContractors, reopenSheet, saveContractor, saveMuster, saveSheetFacts, saveWorker, verifySheet } from "@/lib/services/contractors";
import { contractRegisters } from "@/lib/services/contractors/registers";
import { createTenant, createUser, prisma, type TestTenant } from "../helpers/db";

const uniq = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let t: TestTenant;
const emp: Record<string, string> = {};
const ctx: Record<string, AppContext> = {};

async function person(key: string, opts: { managerKey?: string; roles?: ("MD" | "HR_ADMIN")[] } = {}): Promise<User> {
  const u = await createUser(t, { name: `CL ${key}`, email: `cl-${key}-${uniq}@example.test`, withEmployee: true, managerId: opts.managerKey ? emp[opts.managerKey] : null, roles: opts.roles ?? [] });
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
const days = (n: number, fill: (d: number) => string) => Array.from({ length: n }, (_, i) => fill(i + 1));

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

describe("wage arithmetic", () => {
  const base = { id: "w", code: "CW-0001", name: "Ramesh", uan: "100000000001", esicIp: "1000000001", otHours: 0 };
  it("pays days worked, overtime at double rate, PF and ESI", () => {
    const r = wageRow({ ...base, dailyWage: 700, days: [...days(26, () => "P"), "W", "W", "W", "W", "W"], otHours: 4 }, "2027-01");
    expect(r.daysWorked).toBe(26);
    expect(r.wages).toBe(18200);
    expect(r.otPay).toBe(700);
    expect(r.gross).toBe(18900);
    expect(r.pfEmployee).toBe(2184);
    expect(r.pfEmployer).toBe(2184);
    expect(r.esiCovered).toBe(true);
    expect(r.esiEmployee).toBe(142); // 0.75%, rounded up
    expect(r.esiEmployer).toBe(615); // 3.25%, rounded up
    expect(r.net).toBe(16574);
    expect(r.notes).toEqual([]);
  });
  it("counts half days, waives the worker's ESI on a low daily wage and flags a missing UAN", () => {
    const r = wageRow({ ...base, uan: null, dailyWage: 170, days: ["P", "H", "A", "H", ""], otHours: 0 }, "2027-01");
    expect(r.daysWorked).toBe(2);
    expect(r.wages).toBe(340);
    expect(r.esiEmployee).toBe(0);
    expect(r.esiEmployer).toBe(12);
    expect(r.notes.join(" ")).toMatch(/No UAN/);
  });
  it("keeps PF to the ceiling and leaves high earners out of ESI", () => {
    const r = wageRow({ ...base, dailyWage: 1200, days: days(31, () => "P") }, "2027-01");
    expect(r.wages).toBe(37200);
    expect(r.pfWage).toBe(25000);
    expect(r.pfEmployee).toBe(3000);
    expect(r.esiCovered).toBe(false);
  });
  it("checks the licence, the headcount and when wages were paid", () => {
    const rows = [1, 2, 3].map((i) => wageRow({ ...base, id: `w${i}`, dailyWage: 600, days: ["P"] }, "2027-01"));
    const totals = totalsOf(rows);
    expect(wagesDueBy("2027-01")).toBe("2027-02-07");
    expect(wagesDueBy("2027-12")).toBe("2028-01-07");
    const checks = complianceChecks({ month: "2027-01", today: "2027-02-10", licenceNumber: "L-1", licenceValidTo: "2027-01-20", licenceMaxWorkers: 2, totals, wagesPaidOn: "2027-02-09", pfChallanRef: null, esiChallanRef: "E1" });
    const tone = Object.fromEntries(checks.map((c) => [c.key, c.tone]));
    expect(tone).toEqual({ licence: "problem", headcount: "problem", paid: "problem", pf: "warning", esi: "ok" });
    const fine = complianceChecks({ month: "2027-01", today: "2027-02-03", licenceNumber: "L-1", licenceValidTo: "2028-03-31", licenceMaxWorkers: 20, totals, wagesPaidOn: "2027-02-05", pfChallanRef: "P1", esiChallanRef: "E1" });
    expect(fine.every((c) => c.tone === "ok")).toBe(true);
  });
});

describe("contract labour services", () => {
  let contractorId = "";
  let w1 = "";
  let w2 = "";
  let w3 = "";
  const month = "2027-01";

  beforeAll(async () => {
    t = await createTenant(`Contract Labour Test ${uniq}`);
    const users: Record<string, User> = {};
    users.hr = await person("hr", { roles: ["HR_ADMIN"] });
    users.md = await person("md", { roles: ["MD"] });
    users.mgr = await person("mgr");
    users.e1 = await person("e1", { managerKey: "mgr" });
    users.other = await person("other");
    for (const [k, u] of Object.entries(users)) ctx[k] = await contextFor(u);
    const siteA = await prisma.project.create({ data: { tenantId: t.tenant.id, code: "A", name: "Site A", managerEmployeeId: emp.mgr } });
    const siteB = await prisma.project.create({ data: { tenantId: t.tenant.id, code: "B", name: "Site B" } });
    contractorId = must(await saveContractor(ctx.hr, null, { name: "Sai Labour Contractors", licenceNumber: "CLRA/2026/77", licenceValidTo: "2027-12-31", licenceMaxWorkers: "20", status: "ACTIVE" })).id;
    const a = must(await saveWorker(ctx.hr, contractorId, null, { fullName: "Ramesh Kumar", dailyWage: "700", projectId: siteA.id, startDate: "2026-12-01", uan: "100000000001", esicIp: "1000000001" }));
    const b = must(await saveWorker(ctx.hr, contractorId, null, { fullName: "Suresh Yadav", dailyWage: "650", projectId: siteB.id, startDate: "2027-01-11" }));
    const c = must(await saveWorker(ctx.hr, contractorId, null, { fullName: "Left Earlier", dailyWage: "600", projectId: siteA.id, startDate: "2026-06-01", endDate: "2026-11-30" }));
    w1 = a.id;
    w2 = b.id;
    w3 = c.id;
    expect([a.code, b.code, c.code]).toEqual(["CW-0001", "CW-0002", "CW-0003"]);
  });

  afterAll(async () => {
    if (t) await deleteTenantRows(t.tenant.id);
  });

  it("only HR adds contractors and workers, and names are unique", async () => {
    expect((await saveContractor(ctx.md, null, { name: "X Contractors" })).ok).toBe(false);
    expect((await saveWorker(ctx.mgr, contractorId, null, { fullName: "Nope", dailyWage: "500", startDate: "2027-01-01" })).ok).toBe(false);
    const dup = await saveContractor(ctx.hr, null, { name: "sai labour contractors" });
    expect(dup.ok).toBe(false);
    const bad = await saveWorker(ctx.hr, contractorId, null, { fullName: "Bad UAN", dailyWage: "500", startDate: "2027-01-01", uan: "100000000001" });
    expect(bad.ok).toBe(false);
  });

  it("saves the muster inside each worker's dates and works out the wage sheet", async () => {
    const all = days(31, (d) => (d % 7 === 3 ? "W" : "P")); // 2027-01-03 is a Sunday
    must(await saveMuster(ctx.hr, contractorId, month, { entries: [{ workerId: w1, days: all, otHours: 4 }, { workerId: w2, days: all, otHours: 0 }, { workerId: w3, days: all, otHours: 0 }] }));
    const v = must(await getMuster(ctx.hr, contractorId, month));
    expect(v.workers.map((w) => w.code)).toEqual(["CW-0001", "CW-0002"]); // CW-0003 left before January
    const suresh = v.workers.find((w) => w.id === w2)!;
    expect(suresh.firstDay).toBe(11);
    expect(suresh.days.slice(0, 10).every((d) => d === "")).toBe(true);
    const ramesh = v.rows.find((r) => r.workerId === w1)!;
    expect(ramesh.daysWorked).toBe(26);
    expect(ramesh.wages).toBe(18200);
    expect(ramesh.otPay).toBe(700);
    expect(v.totals.workers).toBe(2);
    expect(v.checks.find((c) => c.key === "licence")?.tone).toBe("ok");
  });

  it("lets a site supervisor mark only their site's workers, without pay figures", async () => {
    const list = must(await listContractors(ctx.mgr));
    expect(list.map((c) => c.activeWorkers)).toEqual([1]);
    const v = must(await getMuster(ctx.mgr, contractorId, month));
    expect(v.workers.map((w) => w.id)).toEqual([w1]);
    expect(v.showPay).toBe(false);
    expect(v.rows).toEqual([]);
    expect(v.workers[0].dailyWage).toBe(0);
    expect(v.canEditMuster).toBe(true);
    must(await saveMuster(ctx.mgr, contractorId, month, { entries: [{ workerId: w1, days: days(31, () => "P"), otHours: 0 }, { workerId: w2, days: days(31, () => "A"), otHours: 0 }] }));
    const hr = must(await getMuster(ctx.hr, contractorId, month));
    expect(hr.rows.find((r) => r.workerId === w1)?.daysWorked).toBe(31);
    expect(hr.rows.find((r) => r.workerId === w2)?.absent).toBe(0); // the supervisor's change to site B was ignored
    expect((await getContractor(ctx.other, contractorId)).ok).toBe(false);
    expect((await listContractors(ctx.other)).ok).toBe(false);
    expect((await saveMuster(ctx.md, contractorId, month, { entries: [] })).ok).toBe(false);
  });

  it("verifying locks the muster and keeps the figures; reopening unlocks it", async () => {
    must(await saveSheetFacts(ctx.hr, contractorId, month, { wagesPaidOn: "2027-02-05", pfChallanRef: "TRRN123", esiChallanRef: "ESI456" }));
    must(await verifySheet(ctx.hr, contractorId, month));
    const v = must(await getMuster(ctx.hr, contractorId, month));
    expect(v.sheet?.status).toBe("VERIFIED");
    expect(v.canEditMuster).toBe(false);
    expect(v.checks.find((c) => c.key === "paid")?.tone).toBe("ok");
    const locked = await saveMuster(ctx.hr, contractorId, month, { entries: [{ workerId: w1, days: [], otHours: 0 }] });
    expect(locked.ok).toBe(false);
    expect((await verifySheet(ctx.md, contractorId, month)).ok).toBe(false);
    const xl = must(await contractRegisters(ctx.md, contractorId, month));
    expect(xl.file.subarray(0, 2).toString()).toBe("PK");
    expect(xl.name).toBe("contract-labour-Sai-Labour-Contractors-2027-01.xlsx");
    expect((await contractRegisters(ctx.mgr, contractorId, month)).ok).toBe(false);
    must(await reopenSheet(ctx.hr, contractorId, month));
    expect(must(await getMuster(ctx.hr, contractorId, month)).canEditMuster).toBe(true);
  });
});
