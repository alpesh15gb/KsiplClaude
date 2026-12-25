// Site labour cost report: the split arithmetic, and contract labour and expenses by site.
import { beforeEach, describe, expect, it } from "vitest";
import { createTenant, createUser, prisma, resetDb, type TestTenant } from "../helpers/db";
import { contextForUser } from "@/lib/services/payroll/context-for";
import { runReport } from "@/lib/services/reports";
import { overlapDays, splitByWeight } from "@/lib/services/reports/sites";
import { wageRow } from "@/lib/services/contractors/wages";

describe("site cost arithmetic", () => {
  it("splits a cost by weight and keeps the parts adding up to the total", () => {
    const parts = splitByWeight(1000, new Map([["a", 1], ["b", 1], ["c", 1]]));
    expect([...parts.values()]).toEqual([333.33, 333.33, 333.34]);
    expect(splitByWeight(500, new Map([["a", 90], ["b", 30]]))).toEqual(new Map([["a", 375], ["b", 125]]));
    expect(splitByWeight(500, new Map()).size).toBe(0);
  });
  it("counts the days of a posting inside the month", () => {
    const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
    expect(overlapDays("2026-12", d("2026-11-20"), null)).toBe(31);
    expect(overlapDays("2026-12", d("2026-12-10"), d("2026-12-19"))).toBe(10);
    expect(overlapDays("2026-12", d("2027-01-02"), null)).toBe(0);
  });
});

let t: TestTenant;
let hrId: string;
let auditorId: string;

beforeEach(async () => {
  await resetDb();
  t = await createTenant();
  hrId = (await createUser(t, { roles: ["HR_ADMIN"], withEmployee: true, name: "HR With Pay" })).id;
  auditorId = (await createUser(t, { roles: ["AUDITOR"], name: "Outside Auditor" })).id;
});

describe("site labour cost report", () => {
  it("puts contract labour and site expenses on their sites, and the auditor sees totals only", async () => {
    const T = t.tenant.id;
    const site = await prisma.project.create({ data: { tenantId: T, code: "S1", name: "Tower A" } });
    const c = await prisma.contractor.create({ data: { tenantId: T, name: "Sai Labour" } });
    const w = await prisma.contractWorker.create({ data: { tenantId: T, contractorId: c.id, code: "CW-0001", fullName: "Ramesh", dailyWagePaise: BigInt(70000), projectId: site.id, startDate: new Date("2026-12-01T00:00:00Z") } });
    const days = Array.from({ length: 31 }, (_, i) => (i < 20 ? "P" : i < 22 ? "H" : "A"));
    await prisma.contractAttendance.create({ data: { tenantId: T, workerId: w.id, month: "2026-12", days, otHours: 4 } });
    const hr = await prisma.user.findUniqueOrThrow({ where: { id: hrId } });
    await prisma.expenseClaim.create({ data: { tenantId: T, employeeId: hr.employeeId!, projectId: site.id, category: "TRAVEL", spentOn: new Date("2026-12-05T00:00:00Z"), amountPaise: BigInt(150000), description: "Diesel", status: "APPROVED", createdById: hrId } });

    const res = await runReport(await contextForUser(hrId), "sites", { month: "2026-12" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const row = res.data.data.tables.find((x) => x.key === "sites")!.rows.find((r) => r.site === "Tower A")!;
    const wr = wageRow({ id: w.id, code: "CW-0001", name: "Ramesh", dailyWage: 700, uan: null, esicIp: null, days, otHours: 4 }, "2026-12");
    expect(row.workers).toBe(1);
    expect(row.contractDays).toBe(21);
    expect(row.contractCost).toBe(Math.round((wr.gross + wr.pfEmployer + wr.esiEmployer) * 100) / 100);
    expect(row.expenses).toBe(1500);
    expect(res.data.data.notes.join(" ")).toMatch(/payroll hasn't been started/);

    const aud = await runReport(await contextForUser(auditorId), "sites", { month: "2026-12" });
    expect(aud.ok).toBe(true);
    if (!aud.ok) return;
    expect(aud.data.data.tables.map((x) => x.key)).toEqual(["totals"]);
  });
});
