// Minimum wage check: rate picking, VDA staleness, and the check on the demo company
// (skill by designation and by person, zones, readiness count and who may change rates).
import { execSync } from "node:child_process";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { assertTestDatabaseUrl } from "../helpers/env";
import { contextForUser } from "@/lib/services/payroll/context-for";
import * as M from "@/lib/services/payroll/minimum-wage";
import { readiness } from "@/lib/services/payroll/run";
import type { AppContext } from "@/lib/auth/session";

const root = path.resolve(__dirname, "../..");
const as: Record<string, AppContext> = {};
const MONTH = "2026-12";
let empId = "";
let desigId = "";
let stateCode = "";
let wages = BigInt(0);

async function login(email: string) {
  const u = await prisma.user.findFirst({ where: { email } });
  if (!u) throw new Error(`No demo user ${email}`);
  return contextForUser(u.id);
}
function must<T>(r: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("rate picking", () => {
  const rates: M.RateLike[] = [
    { stateCode: "TG", zone: "Zone I", skill: "UNSKILLED", monthlyPaise: BigInt(1500000), dailyPaise: null, effectiveFrom: d("2026-04-01") },
    { stateCode: "TG", zone: "Zone II", skill: "UNSKILLED", monthlyPaise: BigInt(1400000), dailyPaise: BigInt(54000), effectiveFrom: d("2026-04-01") },
    { stateCode: "TG", zone: "Zone I", skill: "UNSKILLED", monthlyPaise: BigInt(1550000), dailyPaise: null, effectiveFrom: d("2026-10-01") },
    { stateCode: "MH", zone: "", skill: "SKILLED", monthlyPaise: BigInt(1800000), dailyPaise: null, effectiveFrom: d("2026-07-01") },
  ];
  it("takes the zone's newest rate in force on the date", () => {
    expect(M.pickRate(rates, "TG", "Zone I", "UNSKILLED", d("2026-09-30"))?.monthly).toBe(BigInt(1500000));
    expect(M.pickRate(rates, "TG", "Zone I", "UNSKILLED", d("2026-10-31"))?.monthly).toBe(BigInt(1550000));
    expect(M.pickRate(rates, "TG", "Zone II", "UNSKILLED", d("2026-10-31"))?.daily).toBe(BigInt(54000));
  });
  it("uses the highest zone when the branch has none, and says so", () => {
    const p = M.pickRate(rates, "TG", null, "UNSKILLED", d("2026-10-31"));
    expect(p?.monthly).toBe(BigInt(1550000));
    expect(p?.note).toContain("highest zone");
  });
  it("divides the monthly rate by 26 for a daily rate, rounding up", () => {
    expect(M.dailyOf({ monthlyPaise: BigInt(1800000), dailyPaise: null })).toBe(BigInt(69231));
  });
  it("returns nothing before the first rate or for another skill", () => {
    expect(M.pickRate(rates, "MH", null, "SKILLED", d("2026-06-30"))).toBeNull();
    expect(M.pickRate(rates, "MH", null, "UNSKILLED", d("2026-12-31"))).toBeNull();
  });
  it("flags states whose newest rate is older than the last 1 April or 1 October", () => {
    expect(M.lastRevisionDate(d("2026-12-21")).toISOString().slice(0, 10)).toBe("2026-10-01");
    expect(M.lastRevisionDate(d("2026-02-10")).toISOString().slice(0, 10)).toBe("2025-10-01");
    expect(M.staleStates(rates, ["TG", "MH"], d("2026-12-21")).map((s) => s.stateCode)).toEqual(["MH"]);
  });
});

describe("minimum wage check on the demo company", () => {
  beforeAll(async () => {
    const url = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
    if (process.env.DATABASE_URL !== url) throw new Error("Tests must run on the test database.");
    execSync("npx tsx prisma/seed.ts", { cwd: root, stdio: "pipe", env: { ...process.env, DATABASE_URL: url } });
    for (const [k, email] of Object.entries({ kavita: "kavita.joshi@shreeinfra.in", anil: "anil.mehta@shreeinfra.in", arjun: "arjun.deshmukh@shreeinfra.in" })) as[k] = await login(email);
    const c = must(await M.minimumWageCheck(as.kavita, MONTH));
    expect(c.rateCount).toBe(0);
    // Pick a salaried person with a designation and a branch.
    const emp = await prisma.employee.findFirstOrThrow({ where: { id: { in: c.employees.filter((e) => e.wages != null && e.stateCode).map((e) => e.employeeId) }, designationId: { not: null } }, select: { id: true, designationId: true, branch: { select: { stateCode: true } } } });
    empId = emp.id;
    desigId = emp.designationId!;
    stateCode = emp.branch!.stateCode;
    wages = c.employees.find((e) => e.employeeId === empId)!.wages!;
    expect(wages).toBeGreaterThan(BigInt(0));
  }, 180_000);

  it("can't check anyone until a skill level is set", async () => {
    must(await M.saveRate(as.kavita, { stateCode, skill: "SKILLED", monthly: String(Number(wages) / 100 + 500), effectiveFrom: "2026-10-01", source: "Test notification" }));
    const c = must(await M.minimumWageCheck(as.kavita, MONTH));
    expect(c.employees.find((e) => e.employeeId === empId)?.status).toBe("NO_SKILL");
    expect(c.counts.below).toBe(0);
  });

  it("finds the shortfall once the designation has a skill level", async () => {
    must(await M.saveDesignationSkills(as.kavita, { [desigId]: "SKILLED" }));
    const c = must(await M.minimumWageCheck(as.kavita, MONTH));
    const row = c.employees.find((e) => e.employeeId === empId)!;
    expect(row.status).toBe("BELOW");
    expect(row.skillFrom).toBe("designation");
    expect(row.shortfall).toBe(BigInt(50000));
    expect(c.employees[0].status).toBe("BELOW");
    expect(must(await readiness(as.kavita, MONTH)).belowMinimumWage).toBeGreaterThanOrEqual(1);
  });

  it("uses a person's own skill level over the designation", async () => {
    must(await M.saveRate(as.kavita, { stateCode, skill: "UNSKILLED", monthly: "1000", effectiveFrom: "2026-10-01" }));
    must(await M.saveEmployeeSkill(as.kavita, empId, "UNSKILLED"));
    const row = must(await M.minimumWageCheck(as.kavita, MONTH)).employees.find((e) => e.employeeId === empId)!;
    expect(row.status).toBe("OK");
    expect(row.skillFrom).toBe("employee");
    must(await M.saveEmployeeSkill(as.kavita, empId, ""));
    expect(must(await M.minimumWageCheck(as.kavita, MONTH)).employees.find((e) => e.employeeId === empId)!.status).toBe("BELOW");
  });

  it("prefers the branch zone's rate when the branch has one", async () => {
    const branch = await prisma.employee.findUniqueOrThrow({ where: { id: empId }, select: { branchId: true } });
    must(await M.saveRate(as.kavita, { stateCode, zone: "Zone Z", skill: "SKILLED", monthly: "100", effectiveFrom: "2026-10-01" }));
    must(await M.saveBranchZones(as.kavita, { [branch.branchId!]: "Zone Z" }));
    const row = must(await M.minimumWageCheck(as.kavita, MONTH)).employees.find((e) => e.employeeId === empId)!;
    expect(row.status).toBe("OK");
    expect(row.zone).toBe("Zone Z");
    must(await M.saveBranchZones(as.kavita, { [branch.branchId!]: "" }));
  });

  it("refuses a second rate for the same state, zone, skill and date", async () => {
    const r = await M.saveRate(as.kavita, { stateCode, skill: "SKILLED", monthly: "1", effectiveFrom: "2026-10-01" });
    expect(r.ok).toBe(false);
  });

  it("lets the MD look but not change rates, and keeps employees out", async () => {
    expect(must(await M.minimumWageCheck(as.anil, MONTH)).canManage).toBe(false);
    expect((await M.saveRate(as.anil, { stateCode, skill: "SKILLED", monthly: "1", effectiveFrom: "2026-11-01" })).ok).toBe(false);
    expect((await M.minimumWageCheck(as.arjun, MONTH)).ok).toBe(false);
  });

  it("exports the check as Excel", async () => {
    const x = must(await M.minimumWageWorkbook(as.kavita, MONTH));
    expect(x.name).toBe(`minimum-wage-${MONTH}.xlsx`);
    expect(x.file.subarray(0, 2).toString()).toBe("PK");
  });

  it("records changes in the audit log", async () => {
    const n = await prisma.auditLog.count({ where: { tenantId: as.kavita.tenant.id, action: { startsWith: "payroll.minwage." } } });
    expect(n).toBeGreaterThanOrEqual(6);
  });
});
