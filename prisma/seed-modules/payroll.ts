// Demo data for the payroll module. Owned by the payroll module thread (see MODULES.md).
// It drives the real payroll services, so the demo also exercises them end to end:
// structures, salaries for everyone, opening YTD, November as the parallel run (approved and
// locked, with the current payroll's figures loaded for comparison), and December as the first
// live payroll, computed and waiting for the MD. A pay revision above 15% waits for the MD too.
import Module from "node:module";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { ModuleSeed, SeedContext } from "./types";

/** Payroll services carry Next's "server-only" guard; under tsx it resolves to the empty build. */
function allowServerOnly() {
  const M = Module as unknown as { _resolveFilename: (r: string, ...a: unknown[]) => string; __payrollPatched?: boolean };
  if (M.__payrollPatched) return;
  const empty = path.join(path.dirname(require.resolve("server-only")), "empty.js");
  const orig = M._resolveFilename;
  M._resolveFilename = function (req: string, ...rest: unknown[]) {
    return req === "server-only" ? empty : orig.call(this, req, ...rest);
  };
  M.__payrollPatched = true;
}

// Annual CTC (₹) by designation code. ESI-covered staff get a site-worker CTC under the ESI limit.
const CTC: Record<string, number> = {
  MD: 6_000_000, HOD: 2_400_000, PM: 2_100_000, PTR: 2_000_000, SQS: 1_250_000, SSUP: 1_050_000, SIC: 900_000,
  QS: 780_000, BENG: 720_000, PLNG: 660_000, HRE: 540_000, ACCT: 520_000, PURE: 560_000, JQS: 420_000, SENG: 300_000, FOR: 250_000, OA: 230_000,
};
const ESI_CTC = [216_000, 228_000, 240_000, 222_000, 234_000];

type R<T> = { ok: true; data: T } | { ok: false; error: string };
function must<T>(r: R<T>, what: string): T {
  if (!r.ok) throw new Error(`payroll seed: ${what}: ${r.error}`);
  return r.data;
}

async function wipe(prisma: PrismaClient) {
  await prisma.approvalStep.deleteMany({ where: { request: { module: "payroll" } } });
  await prisma.approvalRequest.deleteMany({ where: { module: "payroll" } });
  await prisma.payrollFiling.deleteMany();
  await prisma.payrollTaxDeclaration.deleteMany();
  await prisma.payrollOpeningYtd.deleteMany();
  await prisma.payrollParallelEntry.deleteMany();
  await prisma.payrollBankFile.deleteMany();
  await prisma.payrollArrear.deleteMany();
  await prisma.payrollResult.deleteMany();
  await prisma.payrollInput.deleteMany();
  await prisma.payrollAttendanceEntry.deleteMany();
  await prisma.payrollRun.deleteMany();
  await prisma.payrollLoan.deleteMany();
  await prisma.payrollEmployeeSalaryLine.deleteMany();
  await prisma.payrollEmployeeSalary.deleteMany();
  await prisma.payrollSalaryTemplateLine.deleteMany();
  await prisma.payrollSalaryTemplate.deleteMany();
  await prisma.payrollComponent.deleteMany();
}

async function seed(ctx: SeedContext) {
  allowServerOnly();
  const { prisma, tenantId: T, users, emp } = ctx;
  const { contextForUser } = await import("../../src/lib/services/payroll/context-for");
  const structures = await import("../../src/lib/services/payroll/structures");
  const salary = await import("../../src/lib/services/payroll/salary");
  const run = await import("../../src/lib/services/payroll/run");
  const outputs = await import("../../src/lib/services/payroll/outputs");
  const { decideApproval } = await import("../../src/lib/services/approvals");

  const kavita = await contextForUser(users.kavita);
  const anil = await contextForUser(users.anil);

  // ── Components and structures ──
  await structures.ensureDefaultComponents(T);
  const staff = must(await structures.saveTemplate(kavita, {
    name: "Staff (office and site engineers)",
    description: "Basic 50% of CTC keeps wages within the labour-code 50% rule. HRA 40% of Basic.",
    lines: [
      { componentCode: "BASIC", calcType: "PERCENT_OF_CTC", value: 50 },
      { componentCode: "HRA", calcType: "PERCENT_OF_COMPONENT", value: 40, baseComponentCode: "BASIC" },
      { componentCode: "CONV", calcType: "FIXED", value: 1600 },
      { componentCode: "SPECIAL", calcType: "BALANCING", value: 0 },
    ],
  }), "staff structure");
  const site = must(await structures.saveTemplate(kavita, {
    name: "Site workers (ESI covered)",
    description: "For people under the ESI wage limit. Basic and DA follow the state minimum wage.",
    lines: [
      { componentCode: "BASIC", calcType: "PERCENT_OF_CTC", value: 45 },
      { componentCode: "DA", calcType: "PERCENT_OF_CTC", value: 10 },
      { componentCode: "HRA", calcType: "PERCENT_OF_COMPONENT", value: 20, baseComponentCode: "BASIC" },
      { componentCode: "SPECIAL", calcType: "BALANCING", value: 0 },
    ],
  }), "site structure");
  const senior = must(await structures.saveTemplate(kavita, {
    name: "Senior management",
    description: "Heads of department and above. Includes LTA and medical allowance.",
    lines: [
      { componentCode: "BASIC", calcType: "PERCENT_OF_CTC", value: 50 },
      { componentCode: "HRA", calcType: "PERCENT_OF_COMPONENT", value: 50, baseComponentCode: "BASIC" },
      { componentCode: "LTA", calcType: "FIXED", value: 8000 },
      { componentCode: "MEDALW", calcType: "FIXED", value: 1250 },
      { componentCode: "SPECIAL", calcType: "BALANCING", value: 0 },
    ],
  }), "senior structure");

  // ── Salaries for everyone, from the start of the year (or the joining date) ──
  const people = await prisma.employee.findMany({
    where: { tenantId: T, status: { in: ["ACTIVE", "ON_NOTICE", "INVITED"] } },
    select: { id: true, code: true, dateOfJoining: true, designation: { select: { code: true } }, esiCoverages: { where: { covered: true }, select: { id: true } } },
    orderBy: { code: "asc" },
  });
  const opening: string[] = ["code,taxable gross,tds,pt,pf,through"];
  let esiIdx = 0;
  for (const p of people) {
    const esi = p.esiCoverages.length > 0;
    const dcode = p.designation?.code ?? "QS";
    const ctc = esi ? ESI_CTC[esiIdx++ % ESI_CTC.length] : CTC[dcode] ?? 600_000;
    const template = esi ? site.id : ["MD", "HOD", "PM", "PTR"].includes(dcode) ? senior.id : staff.id;
    const doj = p.dateOfJoining ? p.dateOfJoining.toISOString().slice(0, 10) : "2026-04-01";
    const from = doj > "2026-04-01" ? doj : "2026-04-01";
    const res = must(await salary.saveSalary(kavita, { employeeId: p.id, effectiveFrom: from, templateId: template, annualCtc: ctc, revisionType: "JOINING", reason: "Salary as on the old payroll" }), `salary for ${p.code}`);
    // What the old payroll paid from April to November (fewer months for later joiners).
    const paidMonths = from < "2026-12-01" ? Math.min(8, 12 - Number(from.slice(5, 7))) : 0;
    if (!paidMonths) continue;
    const g = res.split.monthlyGross * paidMonths;
    opening.push([p.code, g, Math.round(res.split.estimatedTds * paidMonths), res.split.professionalTax * paidMonths, res.split.employeePf * paidMonths, "2026-11"].join(","));
  }
  must(await run.importOpeningYtd(kavita, { fiscalYear: "2026-27", csv: opening.join("\n") }), "opening YTD");

  // A salary advance for Santosh and a loan for Mahesh.
  if (emp.santosh) must(await salary.createLoan(kavita, { employeeId: emp.santosh, kind: "ADVANCE", principal: 20000, emi: 5000, startMonth: "2026-11", note: "Medical emergency at home" }), "advance");
  if (emp.mahesh) must(await salary.createLoan(kavita, { employeeId: emp.mahesh, kind: "LOAN", principal: 120000, emi: 10000, startMonth: "2026-12", note: "Two-wheeler loan" }), "loan");

  // Tax declarations: Arjun on the old regime with investments, Deepa submitted on the new regime.
  if (users.arjun) must(await outputs.saveDeclaration(await contextForUser(users.arjun), { regime: "OLD", metro: true, submit: true, items: [{ code: "rent", declared: 216000 }, { code: "s123", declared: 150000 }, { code: "s126", declared: 25000 }] }), "Arjun's declaration");
  if (users.deepa) must(await outputs.saveDeclaration(await contextForUser(users.deepa), { regime: "NEW", metro: false, submit: true, items: [] }), "Deepa's declaration");

  // ── November 2026: parallel run beside the current payroll ──
  const nov = must(await run.createRun(kavita, { month: "2026-11" }), "Nov run");
  if (emp.santosh) must(await run.saveAttendance(kavita, { runId: nov.id, employeeId: emp.santosh, lopDays: 1, lopReversalDays: 0, overtimeHours: 12, note: "Site OT, Hinjewadi slab work" }), "Nov attendance");
  must(await run.lockAttendance(kavita, nov.id), "Nov lock attendance");
  if (emp.sunil) must(await run.addInput(kavita, { runId: nov.id, employeeId: emp.sunil, type: "EARNING", componentCode: "INCENT", amount: 25000, label: "Project milestone incentive" }), "Nov incentive");
  must(await run.computeRun(kavita, nov.id), "Nov compute");
  await clearBlocking(prisma, nov.id);
  must(await run.submitRun(kavita, nov.id), "Nov submit");
  await approve(prisma, decideApproval as never, anil, nov.id, "Matches the current payroll apart from the three differences we discussed.");
  // What the current payroll paid: the same for most, small differences for three people.
  const novResults = await prisma.payrollResult.findMany({ where: { runId: nov.id }, orderBy: { employeeCode: "asc" } });
  const legacy = ["code,gross,net,pf,esi,pt,tds"];
  const n = (b: bigint) => Number(b) / 100;
  novResults.forEach((r, i) => {
    let gross = n(r.grossPaise), net = n(r.netPaise), pt = n(r.ptPaise);
    if (i === 2) { net -= 200; pt += 200; } // old payroll still on the old PT slab
    if (i === 5) { gross += 1600; net += 1600; } // conveyance paid twice in the old payroll
    if (i === 9) net += 112; // ESI rounded differently
    legacy.push([r.employeeCode, gross, net, n(r.pfEePaise), n(r.esiEePaise), pt, n(r.tdsPaise)].join(","));
  });
  must(await run.importParallel(kavita, { runId: nov.id, csv: legacy.join("\n") }), "Nov parallel figures");
  must(await run.lockRun(kavita, nov.id), "Nov lock");

  // ── December 2026: first live payroll, waiting for the MD ──
  // Meera's mid-year review is under 15%, so it applies at once.
  if (emp.meera) must(await salary.saveSalary(kavita, { employeeId: emp.meera, effectiveFrom: "2026-12-01", templateId: staff.id, annualCtc: 820_000, revisionType: "ANNUAL", reason: "Mid-year review" }), "Meera's revision");
  // Arjun's promotion is above the 15% limit, so it waits for the MD (from January).
  if (emp.arjun) must(await salary.saveSalary(kavita, { employeeId: emp.arjun, effectiveFrom: "2027-01-01", templateId: staff.id, annualCtc: 960_000, revisionType: "PROMOTION", reason: "Promoted to Senior QS" }), "Arjun's promotion");
  const dec = must(await run.createRun(kavita, { month: "2026-12", isParallel: false, payDate: "2026-12-31" }), "Dec run");
  if (emp.rahul) must(await run.saveAttendance(kavita, { runId: dec.id, employeeId: emp.rahul, lopDays: 2, lopReversalDays: 0, overtimeHours: 6, note: "Absent 8-9 Dec without leave" }), "Dec attendance");
  if (emp.nitin) must(await run.saveAttendance(kavita, { runId: dec.id, employeeId: emp.nitin, lopDays: 0, lopReversalDays: 0, overtimeHours: 16, note: "Thane site concreting" }), "Dec OT");
  must(await run.lockAttendance(kavita, dec.id), "Dec lock attendance");
  if (emp.harish) must(await run.addInput(kavita, { runId: dec.id, employeeId: emp.harish, type: "REIMBURSEMENT", componentCode: "REIMB", amount: 3450, label: "Travel to Bengaluru warehouse" }), "Dec reimbursement");
  if (emp.jignesh) must(await run.addInput(kavita, { runId: dec.id, employeeId: emp.jignesh, type: "DEDUCTION", componentCode: "ASSET_REC", amount: 1500, label: "Lost safety helmet and jacket" }), "Dec recovery");
  must(await run.computeRun(kavita, dec.id), "Dec compute");
  await clearBlocking(prisma, dec.id);
  must(await run.submitRun(kavita, dec.id), "Dec submit");
}

/** Demo people may have no bank account on file; hold their payout so the run can go to the MD. */
async function clearBlocking(prisma: PrismaClient, runId: string) {
  await prisma.payrollResult.updateMany({
    where: { runId, payAction: "PAY", flags: { has: "BANK_MISSING" } },
    data: { payAction: "HOLD_PAYOUT", note: "No bank account on file yet. Pay once HR adds it." },
  });
}

async function approve(prisma: PrismaClient, decide: (c: unknown, i: unknown) => Promise<{ ok: boolean; message?: string }>, md: unknown, runId: string, comment: string) {
  const r = await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } });
  try {
    const res = await decide(md, { requestId: r.approvalRequestId!, decision: "APPROVE", comment });
    if (!res.ok) throw new Error(`payroll seed: approve: ${res.message}`);
  } catch (e) {
    // The approvals service writes its audit line with request headers, which a seed doesn't have.
    // The decision itself is committed before that, so carry on once the run shows as approved.
    if (!String((e as Error).message).includes("outside a request scope")) throw e;
  }
  const after = await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId }, select: { status: true } });
  if (after.status !== "APPROVED") throw new Error(`payroll seed: run still ${after.status} after approval`);
}

export const payrollSeed: ModuleSeed = { key: "payroll", wipe, seed };
