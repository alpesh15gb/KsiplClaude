// Contract labour on site: machine punches fill the muster, and supervisors mark a day.
import { beforeEach, describe, expect, it } from "vitest";
import { createTenant, createUser, prisma, resetDb, type TestTenant } from "../helpers/db";
import { contextForUser } from "@/lib/services/payroll/context-for";
import { machineMark, markSiteDay, siteDay, syncMachinePunches } from "@/lib/services/contractors/daily";

const NOW = new Date("2026-12-15T12:30:00Z"); // 6 PM IST on 15 Dec
const local = (s: string) => new Date(`${s}Z`); // punchLocal is the IST wall clock stored as-is

describe("machine marks", () => {
  it("counts one punch or a full day as present and a short day as half", () => {
    expect(machineMark([])).toBeNull();
    expect(machineMark([local("2026-12-15T09:00:00")])).toBe("P");
    expect(machineMark([local("2026-12-15T09:00:00"), local("2026-12-15T18:00:00")])).toBe("P");
    expect(machineMark([local("2026-12-15T09:00:00"), local("2026-12-15T12:00:00")])).toBe("H");
  });
});

let t: TestTenant;
let supervisorUser: string;
let otherSupervisor: string;
let siteId: string;
let workerId: string;

async function punch(code: string, at: string, n: number) {
  await prisma.rawPunch.create({
    data: { tenantId: t.tenant.id, dedupeKey: `t-${code}-${at}-${n}`, source: "WEBHOOK", ebioCode: code, punchLocal: local(at), punchUtc: new Date(local(at).getTime() - 5.5 * 3600_000), flags: ["UNMAPPED_EMPLOYEE"], payload: {} },
  });
}

beforeEach(async () => {
  await resetDb();
  t = await createTenant();
  // Supervisors are managers: people with someone reporting to them.
  const sup = await createUser(t, { withEmployee: true, name: "Site Supervisor" });
  const other = await createUser(t, { withEmployee: true, name: "Other Supervisor" });
  await createUser(t, { withEmployee: true, managerId: sup.employeeId, name: "Site Engineer A" });
  await createUser(t, { withEmployee: true, managerId: other.employeeId, name: "Site Engineer B" });
  supervisorUser = sup.id;
  otherSupervisor = other.id;
  const T = t.tenant.id;
  siteId = (await prisma.project.create({ data: { tenantId: T, code: "S1", name: "Tower A", managerEmployeeId: sup.employeeId } })).id;
  await prisma.project.create({ data: { tenantId: T, code: "S2", name: "Tower B", managerEmployeeId: other.employeeId } });
  const c = await prisma.contractor.create({ data: { tenantId: T, name: "Sai Labour" } });
  workerId = (await prisma.contractWorker.create({ data: { tenantId: T, contractorId: c.id, code: "CW-0001", fullName: "Ramesh", dailyWagePaise: BigInt(70000), projectId: siteId, machineCode: "9001", startDate: new Date("2026-12-01T00:00:00Z") } })).id;
});

describe("contract labour by the day", () => {
  it("fills empty days from the machine and never overwrites a person's mark", async () => {
    await punch("9001", "2026-12-14T08:55:00", 1);
    await punch("9001", "2026-12-14T11:30:00", 2); // short day: half
    await punch("9001", "2026-12-15T09:05:00", 3); // today, one punch so far: present
    await punch("9001", "2026-12-13T09:00:00", 4);
    const ctx = await contextForUser(supervisorUser);
    // The supervisor already marked the 13th absent by hand.
    expect((await markSiteDay(ctx, { date: "2026-12-13", marks: [{ workerId, mark: "A" }] }, NOW)).ok).toBe(true);

    const r = await syncMachinePunches(NOW);
    expect(r.marked).toBe(2);
    const row = await prisma.contractAttendance.findUniqueOrThrow({ where: { workerId_month: { workerId, month: "2026-12" } } });
    expect(row.days[12]).toBe("A");
    expect(row.days[13]).toBe("H");
    expect(row.days[14]).toBe("P");
    expect(row.machineDays).toEqual([14, 15]);

    // A later out punch turns the machine's half day into a full day; a re-run changes nothing more.
    await punch("9001", "2026-12-14T17:40:00", 5);
    expect((await syncMachinePunches(NOW)).marked).toBe(1);
    expect((await syncMachinePunches(NOW)).marked).toBe(0);

    // The supervisor corrects today: the machine no longer owns that day.
    expect((await markSiteDay(ctx, { date: "2026-12-15", marks: [{ workerId, mark: "H" }] }, NOW)).ok).toBe(true);
    await punch("9001", "2026-12-15T18:10:00", 6);
    await syncMachinePunches(NOW);
    const after = await prisma.contractAttendance.findUniqueOrThrow({ where: { workerId_month: { workerId, month: "2026-12" } } });
    expect(after.days[13]).toBe("P");
    expect(after.days[14]).toBe("H");
    expect(after.machineDays).toEqual([14]);

    const view = await siteDay(ctx, null, NOW);
    expect(view.ok).toBe(true);
    if (!view.ok) return;
    expect(view.data.date).toBe("2026-12-15");
    expect(view.data.sites.map((s) => s.name)).toEqual(["Tower A"]);
    expect(view.data.counts).toMatchObject({ half: 1, total: 1 });
  });

  it("keeps supervisors to their own sites and refuses future days", async () => {
    const other = await contextForUser(otherSupervisor);
    const view = await siteDay(other, "2026-12-15", NOW);
    expect(view.ok && view.data.counts.total).toBe(0);
    const res = await markSiteDay(other, { date: "2026-12-15", marks: [{ workerId, mark: "P" }] }, NOW);
    expect(res.ok ? 200 : res.status).toBe(409);
    const future = await markSiteDay(await contextForUser(supervisorUser), { date: "2026-12-16", marks: [{ workerId, mark: "P" }] }, NOW);
    expect(future.ok ? 200 : future.status).toBe(400);
  });
});
