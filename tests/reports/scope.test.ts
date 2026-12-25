// Who sees which report, and over whom (spec §11.3): company-wide for HR / MD / payroll /
// auditor, team only for supervisors, nothing for plain employees, and the salary register
// only for people allowed to see pay (auditor: totals only).
import { beforeEach, describe, expect, it } from "vitest";
import { createTenant, createUser, prisma, resetDb, type TestTenant } from "../helpers/db";
import { contextForUser } from "@/lib/services/payroll/context-for";
import { availableReports, exportReport, runReport } from "@/lib/services/reports";

const NOW = new Date("2026-12-11T06:30:00Z");

let t: TestTenant;
let ids: { md: string; hr: string; hrNoPay: string; payroll: string; auditor: string; supervisor: string; employee: string; supEmp: string; teamA: string; teamB: string };

beforeEach(async () => {
  await resetDb();
  t = await createTenant();
  const md = await createUser(t, { roles: ["MD"], withEmployee: true, name: "Managing Director" });
  const hr = await createUser(t, { roles: ["HR_ADMIN"], withEmployee: true, name: "HR With Pay" });
  const hrNoPay = await createUser(t, { roles: ["HR_ADMIN"], withEmployee: true, name: "HR Without Pay" });
  await prisma.userRole.updateMany({ where: { userId: hrNoPay.id, role: "HR_ADMIN" }, data: { canSeeSalary: false } });
  const payroll = await createUser(t, { roles: ["PAYROLL_ADMIN"], withEmployee: true, name: "Payroll Admin" });
  const auditor = await createUser(t, { roles: ["AUDITOR"], name: "Outside Auditor" });
  const supervisor = await createUser(t, { withEmployee: true, name: "Site Supervisor" });
  const a = await createUser(t, { withEmployee: true, managerId: supervisor.employeeId, name: "Team Member A" });
  const b = await createUser(t, { withEmployee: true, managerId: supervisor.employeeId, name: "Team Member B" });
  const employee = await createUser(t, { withEmployee: true, name: "Someone Else" });
  ids = {
    md: md.id,
    hr: hr.id,
    hrNoPay: hrNoPay.id,
    payroll: payroll.id,
    auditor: auditor.id,
    supervisor: supervisor.id,
    employee: employee.id,
    supEmp: supervisor.employeeId!,
    teamA: a.employeeId!,
    teamB: b.employeeId!,
  };
});

const ctxOf = (userId: string) => contextForUser(userId);

describe("reports scope", () => {
  it("HR sees the whole company; a supervisor sees only their team", async () => {
    const hr = await runReport(await ctxOf(ids.hr), "headcount", {}, NOW);
    expect(hr.ok).toBe(true);
    if (!hr.ok) return;
    // MD, two HR, payroll, supervisor, two team members, one other employee.
    expect(hr.data.data.tables.find((x) => x.key === "branch")!.totals!.headcount).toBe(8);
    expect(hr.data.data.scopeLabel).toMatch(/^Whole company/);

    const sup = await runReport(await ctxOf(ids.supervisor), "headcount", {}, NOW);
    expect(sup.ok).toBe(true);
    if (!sup.ok) return;
    expect(sup.data.access.scope).toBe("team");
    expect(sup.data.data.scopeLabel).toBe("Your team · 2 people");
    expect(sup.data.data.tables.find((x) => x.key === "branch")!.totals!.headcount).toBe(2);
  });

  it("supervisor's tasks and leave reports list only team members", async () => {
    const ctx = await ctxOf(ids.supervisor);
    const team = new Set([ids.teamA, ids.teamB]);
    const names = await prisma.employee.findMany({ where: { id: { in: [...team] } }, select: { fullName: true } });
    const teamNames = new Set(names.map((n) => n.fullName));

    const leave = await runReport(ctx, "leave", { status: "ALL" }, NOW);
    expect(leave.ok).toBe(true);
    if (!leave.ok) return;
    for (const table of leave.data.data.tables) {
      for (const row of table.rows) if (typeof row.name === "string") expect(teamNames.has(row.name)).toBe(true);
    }

    const tasks = await runReport(ctx, "tasks", {}, NOW);
    expect(tasks.ok).toBe(true);
    if (!tasks.ok) return;
    const people = tasks.data.data.tables.find((x) => x.key === "people")!;
    for (const row of people.rows) expect(teamNames.has(String(row.name))).toBe(true);
  });

  it("a supervisor's filter choices don't leak other branches", async () => {
    const branch = await prisma.branch.create({ data: { tenantId: t.tenant.id, legalEntityId: t.legalEntity.id, name: "Other Site", code: "OTH", stateCode: "MH" } });
    await prisma.employee.updateMany({ where: { tenantId: t.tenant.id, id: { notIn: [ids.teamA, ids.teamB] } }, data: { branchId: branch.id } });
    const sup = await runReport(await ctxOf(ids.supervisor), "headcount", {}, NOW);
    expect(sup.ok && sup.data.options.branches.map((b) => b.value)).not.toContain(branch.id);
    // Filtering on a branch outside the team still only covers the team (here: nobody).
    const filtered = await runReport(await ctxOf(ids.supervisor), "headcount", { branch: branch.id }, NOW);
    expect(filtered.ok && filtered.data.data.tables.find((x) => x.key === "branch")!.totals!.headcount).toBe(0);
  });

  it("plain employees get no reports at all", async () => {
    const ctx = await ctxOf(ids.employee);
    for (const key of ["headcount", "attendance", "leave", "payroll", "sites", "tasks"]) {
      const res = await runReport(ctx, key, {}, NOW);
      expect(res.ok ? 200 : res.status).toBe(403);
    }
    expect(availableReports(ctx).reports).toHaveLength(0);
    const exp = await exportReport(ctx, "headcount", {}, { format: "csv" }, NOW);
    expect(exp.ok ? 200 : exp.status).toBe(403);
  });

  it("refuses the salary register to supervisors and to HR without salary access", async () => {
    for (const who of [ids.supervisor, ids.hrNoPay]) {
      const ctx = await ctxOf(who);
      const res = await runReport(ctx, "payroll", {}, NOW);
      expect(res.ok ? 200 : res.status).toBe(403);
      const exp = await exportReport(ctx, "payroll", {}, { format: "xlsx" }, NOW);
      expect(exp.ok ? 200 : exp.status).toBe(403);
      expect(availableReports(ctx).reports.map((r) => r.key)).not.toContain("payroll");
    }
    // HR without salary access still gets the other company reports, and sees why payroll is closed.
    const hrNoPay = availableReports(await ctxOf(ids.hrNoPay));
    expect(hrNoPay.reports.map((r) => r.key).sort()).toEqual(["attendance", "headcount", "leave", "tasks"]);
    expect(hrNoPay.locked.map((l) => l.def.key)).toEqual(["payroll", "sites"]);
    expect(hrNoPay.locked[0].reason).toMatch(/salary/i);
    // No download was recorded for the refused exports.
    expect(await prisma.auditLog.count({ where: { action: "reports.export" } })).toBe(0);
  });

  it("gives payroll people the full register and the auditor totals only", async () => {
    for (const who of [ids.md, ids.hr, ids.payroll]) {
      const res = await runReport(await ctxOf(who), "payroll", {}, NOW);
      expect(res.ok).toBe(true);
      if (res.ok) expect(res.data.access.payroll).toBe("full");
    }
    const aud = await runReport(await ctxOf(ids.auditor), "payroll", { branch: "anything" }, NOW);
    expect(aud.ok).toBe(true);
    if (!aud.ok) return;
    expect(aud.data.access.payroll).toBe("totals");
    expect(aud.data.filtersLocked).toBe(true);
    expect(aud.data.filters.branchId).toBeUndefined();
    expect(aud.data.data.tables.map((x) => x.key)).not.toContain("register");
    expect(aud.data.data.tables.map((x) => x.key)).not.toContain("departments");
  });

  it("exports with the same scope and writes a reports.export audit entry", async () => {
    const ctx = await ctxOf(ids.supervisor);
    const csv = await exportReport(ctx, "headcount", { from: "2026-12-01", to: "2026-12-11" }, { format: "csv" }, NOW);
    expect(csv.ok).toBe(true);
    if (!csv.ok) return;
    expect(csv.data.filename).toBe("headcount-report-2026-12-01-to-2026-12-11.csv");
    expect(csv.data.contentType).toMatch(/^text\/csv/);
    expect(String(csv.data.body).charCodeAt(0)).toBe(0xfeff);

    const xlsx = await exportReport(await ctxOf(ids.hr), "headcount", {}, { format: "xlsx" }, NOW);
    expect(xlsx.ok).toBe(true);
    if (!xlsx.ok) return;
    expect(Buffer.isBuffer(xlsx.data.body)).toBe(true);
    expect((xlsx.data.body as Buffer).readUInt32LE(0)).toBe(0x04034b50);

    const bad = await exportReport(ctx, "headcount", {}, { format: "pdf" }, NOW);
    expect(bad.ok ? 200 : bad.status).toBe(400);

    const logs = await prisma.auditLog.findMany({ where: { action: "reports.export" }, orderBy: { createdAt: "asc" } });
    expect(logs).toHaveLength(2);
    expect(logs[0].afterJson).toMatchObject({ report: "headcount", format: "csv", scope: "team" });
    expect(logs[0].entityId).toBe("headcount");
  });

  it("answers 404 for an unknown report", async () => {
    const res = await runReport(await ctxOf(ids.hr), "nope", {}, NOW);
    expect(res.ok ? 200 : res.status).toBe(404);
  });
});
