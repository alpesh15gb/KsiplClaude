// Expenses: claims, approval, paying through payroll, salary advances and site cash,
// and who may do what, on the demo company.
import { execSync } from "node:child_process";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { assertTestDatabaseUrl } from "../helpers/env";
import { contextForUser } from "@/lib/services/payroll/context-for";
import * as X from "@/lib/services/expenses";
import { settleExpensesForRun, CLAIM_REF } from "@/lib/services/expenses/payroll-link";
import type { AppContext } from "@/lib/auth/session";

const root = path.resolve(__dirname, "../..");
const as: Record<string, AppContext> = {};
let siteId = "";
let jan = "";

async function login(email: string) {
  const u = await prisma.user.findFirst({ where: { email } });
  if (!u) throw new Error(`No demo user ${email}`);
  return contextForUser(u.id);
}
function must<T>(r: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
const today = X.todayIST();

beforeAll(async () => {
  const url = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  if (process.env.DATABASE_URL !== url) throw new Error("Tests must run on the test database.");
  execSync("npx tsx prisma/seed.ts", { cwd: root, stdio: "pipe", env: { ...process.env, DATABASE_URL: url } });
  as.kavita = await login("kavita.joshi@shreeinfra.in");
  as.anil = await login("anil.mehta@shreeinfra.in");
  as.arjun = await login("arjun.deshmukh@shreeinfra.in");
  siteId = (await prisma.project.findFirstOrThrow({ where: { code: "HJW-TB" } })).id;
  // The demo December run waits for approval; open it again so claims can go in.
  jan = (await prisma.payrollRun.findFirstOrThrow({ where: { month: "2026-12", runType: "REGULAR" } })).id;
  await prisma.payrollRun.update({ where: { id: jan }, data: { status: "COMPUTED" } });
}, 180_000);

describe("claims", () => {
  let claimId = "";
  it("lets an employee claim with a bill and stops a duplicate", async () => {
    const bill = new Uint8Array(Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"));
    claimId = must(await X.submitClaim(as.arjun, { category: "LOCAL_CONVEYANCE", spentOn: today, amount: "450", description: "Auto to Hinjewadi site", projectId: siteId }, { name: "bill.pdf", bytes: bill })).id;
    const row = await prisma.expenseClaim.findUniqueOrThrow({ where: { id: claimId } });
    expect(row.amountPaise).toBe(BigInt(45000));
    expect(row.receiptEnc).not.toBeNull();
    expect(Buffer.from(row.receiptEnc!).includes(Buffer.from("%PDF"))).toBe(false);
    const dup = await X.submitClaim(as.arjun, { category: "LOCAL_CONVEYANCE", spentOn: today, amount: "450", description: "Auto again" });
    expect(dup.ok).toBe(false);
  });
  it("refuses a future date and a bill that isn't a picture or PDF", async () => {
    const r = await X.submitClaim(as.arjun, { category: "FOOD", spentOn: "2099-01-01", amount: "100", description: "Lunch" });
    expect(r.ok).toBe(false);
    const bad = await X.submitClaim(as.arjun, { category: "FOOD", spentOn: today, amount: "120", description: "Lunch at site" }, { name: "x.exe", bytes: new Uint8Array(Buffer.from("MZ\x90\x00binary")) });
    expect(bad.ok).toBe(false);
  });
  it("doesn't let people approve their own claim or someone else's without the right", async () => {
    const self = await X.decideClaim(as.arjun, claimId, { approve: true });
    expect(self.ok).toBe(false);
    const ownByKavita = must(await X.submitClaim(as.kavita, { category: "PHONE", spentOn: today, amount: "299", description: "Phone recharge" })).id;
    expect((await X.decideClaim(as.kavita, ownByKavita, { approve: true })).ok).toBe(false);
  });
  it("needs a reason to send back, and only the owner or HR sees the bill", async () => {
    expect((await X.decideClaim(as.kavita, claimId, { approve: false })).ok).toBe(false);
    expect((await X.claimReceipt(as.arjun, claimId)).ok).toBe(true);
    expect(must(await X.claimReceipt(as.kavita, claimId)).bytes.subarray(0, 4).toString()).toBe("%PDF");
    must(await X.decideClaim(as.kavita, claimId, { approve: true }));
  });
  it("adds approved claims to payroll as reimbursements and marks them paid when payroll locks", async () => {
    const res = must(await X.addClaimsToPayroll(as.kavita, { month: "2026-12", claimIds: [claimId] }));
    expect(res.added).toBe(1);
    const line = await prisma.payrollInput.findFirstOrThrow({ where: { runId: jan, sourceRef: CLAIM_REF(claimId) } });
    expect(line.type).toBe("REIMBURSEMENT");
    expect(line.amountPaise).toBe(BigInt(45000));
    expect((await X.addClaimsToPayroll(as.kavita, { month: "2026-12", claimIds: [claimId] })).ok).toBe(false);
    await prisma.$transaction((tx) => settleExpensesForRun(tx, jan, new Set([line.employeeId])));
    const paid = await prisma.expenseClaim.findUniqueOrThrow({ where: { id: claimId } });
    expect(paid.status).toBe("PAID");
    expect(paid.paidVia).toBe("PAYROLL");
    expect(paid.paidMonth).toBe("2026-12");
  });
  it("puts a claim back to approved when the person wasn't paid in that run", async () => {
    const id = must(await X.submitClaim(as.arjun, { category: "FOOD", spentOn: today, amount: "180", description: "Dinner on late pour" })).id;
    must(await X.decideClaim(as.kavita, id, { approve: true }));
    must(await X.addClaimsToPayroll(as.kavita, { month: "2026-12", claimIds: [id] }));
    await prisma.$transaction((tx) => settleExpensesForRun(tx, jan, new Set()));
    const row = await prisma.expenseClaim.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("APPROVED");
    expect(row.payrollInputId).toBeNull();
    expect(row.paidVia).toBeNull();
  });
  it("lets the MD see but not put claims into payroll", async () => {
    const o = must(await X.expenseOverview(as.anil));
    expect(o.access.view).toBe(true);
    expect((await X.addClaimsToPayroll(as.anil, { month: "2026-12" })).ok).toBe(false);
    expect(must(await X.expenseOverview(as.arjun)).toPay).toHaveLength(0);
  });
});

describe("salary advance", () => {
  it("turns a paid advance into instalments recovered from the next month", async () => {
    const id = must(await X.requestAdvance(as.arjun, { kind: "SALARY_ADVANCE", amount: "10000", months: "3", reason: "Family function" })).id;
    expect((await X.requestAdvance(as.arjun, { kind: "SALARY_ADVANCE", amount: "5000", months: "1", reason: "More" })).ok).toBe(false);
    must(await X.decideAdvance(as.kavita, id, { approve: true }));
    must(await X.payAdvance(as.kavita, id, { paidOn: "2026-12-10", ref: "UTR123" }));
    const adv = await prisma.employeeAdvance.findUniqueOrThrow({ where: { id } });
    const loan = await prisma.payrollLoan.findUniqueOrThrow({ where: { id: adv.loanId! } });
    expect(loan.kind).toBe("ADVANCE");
    expect(loan.startMonth).toBe("2027-01");
    expect(loan.emiPaise).toBe(BigInt(333400));
    expect(loan.balancePaise).toBe(BigInt(1000000));
  });
});

describe("site cash", () => {
  it("counts bills against the cash and recovers what wasn't spent through salary", async () => {
    const id = must(await X.requestAdvance(as.arjun, { kind: "SITE_CASH", amount: "5000", projectId: siteId, reason: "Small purchases for slab work" })).id;
    expect((await X.requestAdvance(as.arjun, { kind: "SITE_CASH", amount: "2000", projectId: siteId, reason: "More" })).ok).toBe(false);
    must(await X.decideAdvance(as.kavita, id, { approve: true }));
    must(await X.payAdvance(as.kavita, id, { paidOn: today, ref: "Cash voucher 17" }));
    const c = must(await X.submitClaim(as.arjun, { category: "SITE_PURCHASE", spentOn: today, amount: "3200", description: "Binding wire and nails", projectId: siteId, advanceId: id })).id;
    expect((await X.closeSiteCash(as.kavita, id, { how: "PAYROLL", month: "2026-12" })).ok).toBe(false);
    must(await X.decideClaim(as.kavita, c, { approve: true }));
    const bal = await X.siteCashBalance(as.kavita.tenant.id, id, BigInt(500000));
    expect(bal.left).toBe(BigInt(180000));
    must(await X.closeSiteCash(as.kavita, id, { how: "PAYROLL", month: "2026-12" }));
    const line = await prisma.payrollInput.findFirstOrThrow({ where: { runId: jan, sourceRef: `exp:adv:${id}` } });
    expect(line.type).toBe("DEDUCTION");
    expect(line.amountPaise).toBe(BigInt(180000));
    expect((await prisma.expenseClaim.findUniqueOrThrow({ where: { id: c } })).paidVia).toBe("SITE_CASH");
    expect((await prisma.employeeAdvance.findUniqueOrThrow({ where: { id } })).status).toBe("CLOSED");
  });
  it("shows up in a final settlement as money to recover", async () => {
    const emp = as.arjun.actor.employeeId!;
    const id = must(await X.requestAdvance(as.arjun, { kind: "SITE_CASH", amount: "2000", projectId: siteId, reason: "Tea and water for crew" })).id;
    must(await X.decideAdvance(as.kavita, id, { approve: true }));
    must(await X.payAdvance(as.kavita, id, { paidOn: today, ref: "Cash voucher 18" }));
    const dues = await X.openDuesFor(as.kavita.tenant.id, emp);
    expect(dues.siteCashLeft).toBe(BigInt(200000));
  });
});
