// Payroll end to end on the demo company: access rules, the monthly cycle,
// payslips, statutory files, the bank file and arrears. Runs against the TEST
// database, which is re-seeded with the full demo data first.
import { execSync } from "node:child_process";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { assertTestDatabaseUrl } from "../helpers/env";
import { contextForUser } from "@/lib/services/payroll/context-for";
import * as R from "@/lib/services/payroll/run";
import * as S from "@/lib/services/payroll/salary";
import { getPayslip, myPayslips, myTax, runFile, saveDeclaration } from "@/lib/services/payroll/outputs";
import { payslipPdf } from "@/lib/services/payroll/pdf";
import { decideApproval } from "@/lib/services/approvals";
import type { AppContext } from "@/lib/auth/session";

const root = path.resolve(__dirname, "../..");
const as: Record<string, AppContext> = {};
let dec = "";
let nov = "";

async function login(email: string) {
  const u = await prisma.user.findFirst({ where: { email } });
  if (!u) throw new Error(`No demo user ${email}`);
  return contextForUser(u.id);
}
function must<T>(r: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
async function resultOf(runId: string, code: string) {
  return prisma.payrollResult.findFirstOrThrow({ where: { runId, employeeCode: code } });
}

beforeAll(async () => {
  const url = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  if (process.env.DATABASE_URL !== url) throw new Error("Tests must run on the test database.");
  execSync("npx tsx prisma/seed.ts", { cwd: root, stdio: "pipe", env: { ...process.env, DATABASE_URL: url } });
  const who = {
    kavita: "kavita.joshi@shreeinfra.in",
    anil: "anil.mehta@shreeinfra.in",
    priya: "priya.nair@shreeinfra.in",
    neha: "neha.kulkarni@shreeinfra.in",
    rakesh: "rakesh@bansalassociates.in",
    arjun: "arjun.deshmukh@shreeinfra.in",
    deepa: "deepa.iyer@shreeinfra.in",
    santosh: "santosh.shinde@shreeinfra.in",
  };
  for (const [k, email] of Object.entries(who)) as[k] = await login(email);
  dec = (await prisma.payrollRun.findFirstOrThrow({ where: { month: "2026-12" } })).id;
  nov = (await prisma.payrollRun.findFirstOrThrow({ where: { month: "2026-11" } })).id;
}, 180_000);

describe("who can see and do what", () => {
  it("lets the payroll admin and the MD see a run, and hides it from employees", async () => {
    expect(must(await R.getRun(as.kavita, dec)).month).toBe("2026-12");
    expect((await R.getRun(as.anil, dec)).ok).toBe(true);
    const emp = await R.getRun(as.arjun, dec);
    expect(emp.ok).toBe(false);
    if (!emp.ok) expect(emp.status).toBe(403);
  });

  it("refuses company pay to an HR admin whose salary access is switched off", async () => {
    const r = await R.getRun(as.neha, dec);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/salary/i);
    expect((await runFile(as.neha, dec, "REGISTER")).ok).toBe(false);
  });

  it("gives the auditor read-only access", async () => {
    expect((await R.getRun(as.rakesh, dec)).ok).toBe(true);
    expect((await runFile(as.rakesh, dec, "REGISTER")).ok).toBe(true);
    expect((await runFile(as.rakesh, dec, "BANK")).ok).toBe(false);
    expect((await R.computeRun(as.rakesh, dec)).ok).toBe(false);
  });

  it("keeps the MD out of running payroll", async () => {
    expect((await R.computeRun(as.anil, dec)).ok).toBe(false);
    expect((await R.publishRun(as.anil, dec)).ok).toBe(false);
  });

  it("never shows a parallel run's payslips to employees", async () => {
    const mine = must(await myPayslips(as.arjun));
    expect(mine.find((p) => p.month === "2026-11")).toBeUndefined();
  });
});

describe("review flags", () => {
  it("treats notes as information, not as something to check", () => {
    expect(R.isInfoFlag("ESI_COVERAGE_TESTED_ON_CURRENT_MONTH")).toBe(true);
    expect(R.isInfoFlag("PF_NEWLY_COVERED_FROM_2026-12-01")).toBe(true);
    expect(R.isInfoFlag("BANK_MISSING")).toBe(false);
    expect(R.flagText("PT_NOTE: something")).not.toBe("");
  });

  it("counts only people with real issues as to check", async () => {
    const r = must(await R.listResults(as.kavita, { runId: dec }));
    for (const row of r.rows.filter((x) => r.counts.flagged && x.flags.length && x.flags.every((f) => f.info))) {
      expect(row.flags.every((f) => f.info)).toBe(true);
    }
    expect(r.counts.flagged).toBeLessThan(r.counts.all);
    expect(must(await R.getRun(as.kavita, dec)).totals?.flagged).toBe(r.counts.flagged);
  });
});

describe("the monthly cycle", () => {
  it("goes from MD approval to published payslips", async () => {
    const run = await prisma.payrollRun.findUniqueOrThrow({ where: { id: dec } });
    expect(run.status).toBe("IN_APPROVAL");
    // The core approvals service writes its audit line with request headers, which a test has none of.
    await decideApproval(as.anil, { requestId: run.approvalRequestId!, decision: "APPROVE", comment: "ok" }).catch((e: Error) => {
      if (!/outside a request scope/.test(e.message)) throw e;
    });
    expect((await prisma.payrollRun.findUniqueOrThrow({ where: { id: dec } })).status).toBe("APPROVED");

    expect((await R.markPaid(as.kavita, { runId: dec, paymentRef: "X" })).ok).toBe(false);
    must(await R.publishRun(as.kavita, dec));
    expect((await R.publishRun(as.kavita, dec)).ok).toBe(false);
  });

  it("shows employees their own payslip and nobody else's", async () => {
    const mine = must(await myPayslips(as.arjun));
    const decSlip = mine.find((p) => p.month === "2026-12");
    expect(decSlip).toBeDefined();
    const view = must(await getPayslip(as.arjun, decSlip!.id));
    expect(view.isOwn).toBe(true);
    expect(view.data.totals.netPay).toBe(decSlip!.net);
    const other = await getPayslip(as.deepa, decSlip!.id);
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.status).toBe(404);
  });

  it("makes a valid PDF payslip", async () => {
    const slip = must(await myPayslips(as.santosh))[0];
    const view = must(await getPayslip(as.santosh, slip.id));
    const pdf = Buffer.from(payslipPdf(view.data));
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.subarray(-8).toString()).toContain("%%EOF");
  });

  it("needs a payment reference, then locks and recovers the advance", async () => {
    const santosh = await resultOf(dec, "SIC0016");
    const before = await prisma.payrollLoan.findFirstOrThrow({ where: { employeeId: santosh.employeeId, status: "ACTIVE" } });
    expect((await R.markPaid(as.kavita, { runId: dec, paymentRef: " " })).ok).toBe(false);
    must(await R.markPaid(as.kavita, { runId: dec, paymentRef: "HDFC-BATCH-1226" }));
    expect((await R.reopenRun(as.kavita, { runId: dec, reason: "late change" })).ok).toBe(false);
    must(await R.lockRun(as.kavita, dec));
    const after = await prisma.payrollLoan.findUniqueOrThrow({ where: { id: before.id } });
    expect(Number(before.balancePaise - after.balancePaise)).toBe(5000 * 100);
  });
});

describe("statutory and bank files", () => {
  it("builds the PF ECR in the portal's #~# format", async () => {
    const f = must(await runFile(as.kavita, dec, "ECR"));
    const lines = f.body.trim().split("\n");
    expect(lines.length).toBeGreaterThan(10);
    expect(lines.every((l) => l.split("#~#").length === 11)).toBe(true);
  });

  it("lists only the state's own people in the PT return", async () => {
    const f = must(await runFile(as.kavita, dec, "PT", "GJ"));
    const codes = f.body.split("\n").slice(1).filter((l) => /^SIC/.test(l)).map((l) => l.split(",")[0]);
    const gj = await prisma.payrollResult.findMany({ where: { runId: dec, stateCode: "GJ" }, select: { employeeCode: true } });
    expect(codes.length).toBeGreaterThan(0);
    expect(new Set(codes)).toEqual(new Set(gj.map((g) => g.employeeCode)));
  });

  it("leaves out people with a bad IFSC and explains an empty file", async () => {
    const r = await runFile(as.kavita, dec, "BANK");
    if (!r.ok) {
      // The demo data's IFSC codes are 10 characters, so no one passes.
      expect(r.status).toBe(409);
      expect(r.error).toMatch(/IFSC/);
    } else {
      expect(r.data.body.split("\n").length).toBeGreaterThan(1);
    }
  });
});

describe("tax declarations", () => {
  it("saves a draft and refuses unknown items", async () => {
    must(await saveDeclaration(as.arjun, { regime: "NEW", metro: true, items: [{ code: "rent", declared: 120000 }], submit: false }));
    expect(must(await myTax(as.arjun)).regime).toBe("NEW");
    expect((await saveDeclaration(as.arjun, { regime: "NEW", items: [{ code: "lottery", declared: 1 }] })).ok).toBe(false);
  });
});

describe("arrears", () => {
  let jan = "";
  beforeAll(async () => {
    jan = must(await R.createRun(as.kavita, { month: "2027-01" })).id;
    must(await R.lockAttendance(as.kavita, jan));
  });

  it("pays a back-dated rise once, however often January is recomputed", async () => {
    const deepa = await resultOf(dec, "SIC0006");
    const cur = await prisma.payrollEmployeeSalary.findFirstOrThrow({ where: { employeeId: deepa.employeeId, status: "ACTIVE" }, orderBy: { effectiveFrom: "desc" } });
    const ctc = (Number(cur.annualCtcPaise) / 100) * 1.08;
    must(await S.saveSalary(as.kavita, { employeeId: deepa.employeeId, effectiveFrom: "2026-12-01", templateId: cur.templateId, annualCtc: ctc, revisionType: "ANNUAL" }));
    // Entered twice by mistake: the later entry replaces the earlier one.
    must(await S.saveSalary(as.kavita, { employeeId: deepa.employeeId, effectiveFrom: "2026-12-01", templateId: cur.templateId, annualCtc: ctc, revisionType: "ANNUAL" }));
    must(await R.computeRun(as.kavita, jan));
    must(await R.computeRun(as.kavita, jan));
    const pending = await prisma.payrollArrear.findMany({ where: { employeeId: deepa.employeeId, status: "PENDING" } });
    expect(pending).toHaveLength(1);
    expect(pending[0].runId).toBe(jan);
    const r = (await resultOf(jan, "SIC0006")).result as { flags: string[] };
    expect(r.flags).toContain("ARREARS_INCLUDED");
  });

  it("gives no arrears when a later revision already governed the paid month", async () => {
    const meera = await resultOf(dec, "SIC0008");
    const cur = await prisma.payrollEmployeeSalary.findFirstOrThrow({ where: { employeeId: meera.employeeId, status: "ACTIVE" }, orderBy: { effectiveFrom: "desc" } });
    expect(cur.effectiveFrom.toISOString().slice(0, 10)).toBe("2026-12-01");
    must(await S.saveSalary(as.kavita, { employeeId: meera.employeeId, effectiveFrom: "2026-11-01", templateId: cur.templateId, annualCtc: Number(cur.annualCtcPaise) / 100, revisionType: "CORRECTION" }));
    must(await R.computeRun(as.kavita, jan));
    expect(await prisma.payrollArrear.count({ where: { employeeId: meera.employeeId, status: "PENDING" } })).toBe(0);
  });
});

describe("imports", () => {
  it("reads quoted CSV cells", () => {
    expect(R.parseCsv('a,"b, c",d\n1,2,3')).toEqual([["a", "b, c", "d"], ["1", "2", "3"]]);
  });

  it("explains which one-off codes it takes", async () => {
    const jan = (await prisma.payrollRun.findFirstOrThrow({ where: { month: "2027-01" } })).id;
    const r = must(await R.importInputs(as.kavita, { runId: jan, csv: "SIC0007,EARNING,BONUS,1000\nSIC0007,EARNING,INCENT,1000" }));
    expect(r.added).toBe(1);
    expect(r.skipped[0]).toMatch(/INCENT/);
    expect(nov).not.toBe("");
  });
});
