// Full and final settlement on the demo company: suggested figures, the prepare -> approve -> pay steps,
// what paying settles (loans, leave), access rules and the PDF.
import { execSync } from "node:child_process";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { assertTestDatabaseUrl } from "../helpers/env";
import { contextForUser } from "@/lib/services/payroll/context-for";
import * as S from "@/lib/services/payroll/salary";
import * as F from "@/lib/services/payroll/settlement";
import { settlementPdf } from "@/lib/services/payroll/settlement-pdf";
import type { AppContext } from "@/lib/auth/session";
import { postLedger } from "@/lib/services/leave/balances";
import { leaveYearOf } from "@/lib/services/leave/engine/dates";

const root = path.resolve(__dirname, "../..");
const as: Record<string, AppContext> = {};
let leaverId = "";
let stayerId = "";

async function login(email: string) {
  const u = await prisma.user.findFirst({ where: { email } });
  if (!u) throw new Error(`No demo user ${email}`);
  return contextForUser(u.id);
}
function must<T>(r: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

beforeAll(async () => {
  const url = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  if (process.env.DATABASE_URL !== url) throw new Error("Tests must run on the test database.");
  execSync("npx tsx prisma/seed.ts", { cwd: root, stdio: "pipe", env: { ...process.env, DATABASE_URL: url } });
  for (const [k, email] of Object.entries({ kavita: "kavita.joshi@shreeinfra.in", anil: "anil.mehta@shreeinfra.in", arjun: "arjun.deshmukh@shreeinfra.in" })) as[k] = await login(email);
  const skip = [as.kavita.actor.employeeId, as.anil.actor.employeeId, as.arjun.actor.employeeId].filter(Boolean) as string[];
  const salaried = await prisma.payrollEmployeeSalary.findMany({ where: { status: "ACTIVE" }, select: { employeeId: true }, distinct: ["employeeId"] });
  const withSalary = await prisma.employee.findMany({
    where: { id: { in: salaried.map((r) => r.employeeId), notIn: skip }, status: "ACTIVE", directReports: { none: {} } },
    select: { id: true },
    orderBy: { code: "asc" },
    take: 2,
  });
  [leaverId, stayerId] = withSalary.map((r) => r.id);
  // Put the leaver on notice: notice given 31 Dec 2026, last day 15 Jan 2027, 30 days' notice.
  const tenantId = as.kavita.tenant.id;
  await prisma.employee.update({ where: { id: leaverId }, data: { status: "ON_NOTICE", dateOfExit: new Date("2027-01-15T00:00:00Z"), noticeDays: 30, dateOfJoining: new Date("2019-06-01T00:00:00Z") } });
  await prisma.auditLog.create({ data: { tenantId, action: "employee.notice", entityType: "Employee", entityId: leaverId, afterJson: { status: "ON_NOTICE", exitReason: "Better opportunity" }, createdAt: new Date("2026-12-31T10:00:00Z") } });
  const el = await prisma.leaveType.findFirstOrThrow({ where: { tenantId, name: "Earned leave" } });
  const t = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  await postLedger(prisma, { tenantId, employeeId: leaverId, leaveTypeId: el.id, leaveYear: leaveYearOf("2027-01-15", t.leaveYearStartMonth), entryType: "ADJUSTMENT", days: 10, effectiveDate: "2027-01-01", sourceType: "TEST", reason: "Test balance" });
  must(await S.createLoan(as.kavita, { employeeId: leaverId, kind: "ADVANCE", principal: 12000, emi: 2000, startMonth: "2027-02" }));
}, 180_000);

describe("final settlement", () => {
  it("suggests the figures from notice, leave and loans", async () => {
    const v = must(await F.getSettlement(as.kavita, leaverId));
    expect(v.inputs.leaveDays).toBe(10);
    expect(v.settlement).toBeNull();
    expect(v.inputs.reason).toBe("resignation");
    expect(v.inputs.noticeShortfallDays).toBe(15);
    expect(v.inputs.recoveries).toEqual([{ label: "Salary advance balance", amount: 12000, source: "ADVANCE" }]);
    expect(v.statement).not.toBeNull();
    const st = v.statement!;
    // More than five years of service: gratuity is due.
    expect(st.gratuity.eligible).toBe(true);
    expect(st.gratuity.amount).toBeGreaterThan(0);
    expect(st.deductions.find((d) => d.label === "Notice period not served")?.amount).toBeGreaterThan(0);
    expect(st.dueDates.wages).toBe("2027-01-18");
    expect(st.dueDates.gratuity).toBe("2027-02-14");
    expect(v.can.prepare).toBe(true);
    expect(v.can.approve).toBe(false);
  });

  it("is hidden from employees and refused for people who aren't leaving", async () => {
    const r = await F.getSettlement(as.arjun, leaverId);
    expect(r.ok).toBe(false);
    const stay = must(await F.getSettlement(as.kavita, stayerId));
    expect(stay.blocked).toMatch(/isn't leaving/);
    const save = await F.saveSettlement(as.kavita, { ...stay.inputs, employeeId: stayerId });
    expect(save.ok).toBe(false);
  });

  it("goes from prepared to approved to paid, and settles the advance", async () => {
    const v = must(await F.getSettlement(as.kavita, leaverId));
    const saved = must(await F.saveSettlement(as.kavita, { ...v.inputs, payables: [{ label: "Pro-rata bonus", amount: 3500 }], note: "Handover done" }));
    const after = must(await F.getSettlement(as.kavita, leaverId));
    expect(after.settlement?.status).toBe("DRAFT");
    expect(after.statement?.payables.find((p) => p.label === "Pro-rata bonus")?.amount).toBe(3500);
    expect(after.statement?.net).toBe(saved.net);
    const st = after.statement!;
    if (!st.recoverable && !st.setOffAgainstGratuity) expect(saved.net).toBeCloseTo(st.totalPayable - st.totalDeductions, 0);

    // Payroll admin can't approve; the MD can.
    expect((await F.approveSettlement(as.kavita, saved.id)).ok).toBe(false);
    expect((await F.markSettlementPaid(as.kavita, { settlementId: saved.id, paidOn: "2027-01-17", paymentRef: "UTR1" })).ok).toBe(false);
    must(await F.approveSettlement(as.anil, saved.id));
    const approved = must(await F.getSettlement(as.anil, leaverId));
    expect(approved.settlement?.status).toBe("APPROVED");
    expect(approved.can.pay).toBe(false);

    must(await F.markSettlementPaid(as.kavita, { settlementId: saved.id, paidOn: "2027-01-17", paymentRef: "UTR123" }));
    const loan = await prisma.payrollLoan.findFirstOrThrow({ where: { employeeId: leaverId, kind: "ADVANCE" } });
    expect(loan.status).toBe("CLOSED");
    expect(loan.balancePaise).toBe(BigInt(0));
    const enc = await prisma.leaveEncashment.findMany({ where: { fnfSettlementId: saved.id } });
    expect(enc.reduce((t, e) => t + Number(e.days), 0)).toBeCloseTo(v.inputs.leaveDays, 2);
    expect(enc.every((e) => e.reason === "EXIT" && e.status === "PAID")).toBe(true);
    const ledger = await prisma.leaveLedgerEntry.findMany({ where: { employeeId: leaverId, sourceType: "FNF" } });
    expect(ledger.reduce((t, e) => t + Number(e.days), 0)).toBe(-10);
    expect(after.statement!.payables.find((p) => p.label === "Leave encashment")?.hint).toBe("10 days");
    const paid = must(await F.getSettlement(as.kavita, leaverId));
    expect(paid.settlement?.status).toBe("PAID");
    expect(paid.can.prepare).toBe(false);
    expect((await F.saveSettlement(as.kavita, paid.inputs)).ok).toBe(false);
    expect((await F.cancelSettlement(as.kavita, { settlementId: saved.id })).ok).toBe(false);

    const list = must(await F.listSettlements(as.kavita));
    expect(list.find((r) => r.employeeId === leaverId)?.settlementStatus).toBe("PAID");
  });

  it("prints the statement", async () => {
    const v = must(await F.settlementForPdf(as.kavita, leaverId));
    const pdf = Buffer.from(settlementPdf(v)).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("FULL AND FINAL SETTLEMENT");
  });

  it("maps exit reasons and pays gratuity on death whatever the service", async () => {
    expect(F.guessReason("Retired")).toBe("retirement");
    expect(F.guessReason("Deceased")).toBe("death");
    expect(F.guessReason("Misconduct")).toBe("termination");
    expect(F.guessReason("Anything", "INVOLUNTARY")).toBe("termination");
    expect(F.guessReason("Higher studies")).toBe("resignation");
    await prisma.employee.update({ where: { id: stayerId }, data: { status: "EXITED", dateOfExit: new Date("2027-01-10T00:00:00Z"), dateOfJoining: new Date("2025-06-01T00:00:00Z") } });
    const v = must(await F.getSettlement(as.kavita, stayerId));
    expect(v.statement!.gratuity.eligible).toBe(false);
    must(await F.saveSettlement(as.kavita, { ...v.inputs, reason: "death" }));
    const d = must(await F.getSettlement(as.kavita, stayerId));
    expect(d.statement!.gratuity.eligible).toBe(true);
    expect(d.statement!.gratuity.amount).toBeGreaterThan(0);
    must(await F.cancelSettlement(as.kavita, { settlementId: d.settlement!.id }));
    expect(must(await F.getSettlement(as.kavita, stayerId)).settlement).toBeNull();
  });
});
