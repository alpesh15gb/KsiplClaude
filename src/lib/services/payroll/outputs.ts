// Payroll: payslips, statutory files, bank file, registers and the employee tax view (spec §9.8-9.10, §9.12-9.14).
import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { fail, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import {
  bankTransferRows,
  buildBankTransferCsv,
  buildEcr,
  buildEsiContribution,
  buildLwfReturn,
  buildPayslip,
  buildPtReturn,
  buildSalaryRegister,
  buildTaxProjection,
  compareRegimes,
  complianceCalendar,
  defaultRates,
  type ComplianceItem,
  type DeclarationItem,
  type MonthlyPayInput,
  type MonthlyPayResult,
  type PayslipData,
  type ReportEmployee,
} from "@/lib/payroll/engine";
import {
  canSeeCompanyPay,
  currentMonth,
  fiscalMonths,
  fiscalYear,
  isoDate,
  monthLabel,
  noCompanyAccess,
  payrollAccess,
  payrollEmployees,
  profileOf,
  r2,
  ratesOf,
  salariesForMonth,
  salaryInputFor,
  toRupees,
  type PayrollEmployee,
  salaryPaymentMode,
} from "./common";

const VISIBLE = ["PUBLISHED", "PAID", "LOCKED"] as const;

// ─── Payslips ──────────────────────────────────────────────────────────────

export type PayslipListItem = { id: string; month: string; monthLabel: string; net: number; gross: number; deductions: number; payDate: string | null; isNew: boolean; held: boolean };

/** The signed-in person's published payslips, newest first. */
export async function myPayslips(ctx: AppContext): Promise<Result<PayslipListItem[]>> {
  const me = ctx.user.employeeId;
  if (!me) return fail(403, "Your login isn't linked to an employee record, so there are no payslips to show.");
  const rows = await prisma.payrollResult.findMany({
    where: { tenantId: ctx.tenant.id, employeeId: me, payAction: { not: "HOLD_PROCESSING" }, run: { isParallel: false, status: { in: [...VISIBLE] } } },
    select: { id: true, netPaise: true, grossPaise: true, deductionsPaise: true, firstViewedAt: true, payAction: true, run: { select: { month: true, payDate: true } } },
    orderBy: { run: { month: "desc" } },
  });
  return ok(
    rows.map((r) => ({
      id: r.id,
      month: r.run.month,
      monthLabel: monthLabel(r.run.month, true),
      net: toRupees(r.netPaise),
      gross: toRupees(r.grossPaise),
      deductions: toRupees(r.deductionsPaise),
      payDate: isoDate(r.run.payDate) ?? null,
      isNew: !r.firstViewedAt,
      held: r.payAction === "HOLD_PAYOUT",
    })),
  );
}

export type PayslipView = { data: PayslipData; runId: string; employeeId: string; isOwn: boolean; status: string; isParallel: boolean; held: boolean };

export async function getPayslip(ctx: AppContext, resultId: string, opts: { markViewed?: boolean } = {}): Promise<Result<PayslipView>> {
  const a = payrollAccess(ctx);
  const r = await prisma.payrollResult.findFirst({ where: { id: resultId, tenantId: ctx.tenant.id }, include: { run: true } });
  const notFound = fail(404, "We couldn't find that payslip.");
  if (!r) return notFound;
  const isOwn = r.employeeId === ctx.user.employeeId;
  const company = canSeeCompanyPay(a);
  if (!company) {
    if (!isOwn) return a.salaryHidden ? noCompanyAccess(ctx) : notFound;
    if (r.run.isParallel || !(VISIBLE as readonly string[]).includes(r.run.status) || r.payAction === "HOLD_PROCESSING") return notFound;
  }
  const data = await payslipData(ctx.tenant.id, r);
  if (isOwn && opts.markViewed && !r.firstViewedAt && (VISIBLE as readonly string[]).includes(r.run.status)) {
    await prisma.payrollResult.update({ where: { id: r.id }, data: { firstViewedAt: new Date() } });
  }
  return ok({ data, runId: r.runId, employeeId: r.employeeId, isOwn, status: r.run.status, isParallel: r.run.isParallel, held: r.payAction !== "PAY" });
}

type ResultWithRun = Awaited<ReturnType<typeof prisma.payrollResult.findFirst>> & { run: { month: string; payDate: Date | null; isParallel: boolean } };

async function payslipData(tenantId: string, r: NonNullable<ResultWithRun>): Promise<PayslipData> {
  const month = r.run.month;
  const res = r.result as unknown as MonthlyPayResult;
  const input = r.input as unknown as MonthlyPayInput;
  const [emp] = await payrollEmployees(tenantId, month, [r.employeeId]);
  const ent = await prisma.legalEntity.findFirst({ where: { id: r.legalEntityId ?? undefined, tenantId } });
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
  const profile = emp ? profileOf(emp, month, { regime: input.employee.taxRegime }) : { ...input.employee };
  // YTD before this month, from published runs of the same financial year.
  const months = fiscalMonths(month).filter((m) => m < month);
  const prior = months.length
    ? await prisma.payrollResult.findMany({
        where: { tenantId, employeeId: r.employeeId, payAction: { not: "HOLD_PROCESSING" }, run: { month: { in: months }, isParallel: r.run.isParallel, status: { in: r.run.isParallel ? ["APPROVED", "LOCKED"] : [...VISIBLE] } } },
        select: { grossPaise: true, netPaise: true, deductionsPaise: true, pfEePaise: true, esiEePaise: true, ptPaise: true, tdsPaise: true },
      })
    : [];
  const sum = (k: keyof (typeof prior)[number]) => r2(prior.reduce((t, p) => t + toRupees(p[k] as bigint), 0));
  const loans = await prisma.payrollLoan.findMany({ where: { tenantId, employeeId: r.employeeId, status: "ACTIVE" } });
  const bank = emp?.bankAccounts[0];
  const address = ent ? [ent.addressLine1, ent.addressLine2, ent.city, ent.stateCode, ent.pincode].filter(Boolean).join(", ") : undefined;
  return buildPayslip(res, {
    company: { name: ent?.name ?? tenant?.name ?? "", address, logoUrl: ent?.logoUrl ?? undefined, pfCode: ent?.pfEstablishmentCode ?? undefined, esiCode: ent?.esicCode ?? undefined, tan: ent?.tan ?? undefined },
    employee: { ...profile, pan: emp?.panLast4 ? `XXXXXX${emp.panLast4}` : undefined, bankAccount: bank ? `XXXXXX${bank.accountLast4}` : undefined },
    employeeExtras: {
      relationName: emp?.fatherOrSpouseName ?? undefined,
      branch: r.branch ?? undefined,
      location: emp?.branch?.city ?? undefined,
      grade: emp?.grade?.name ?? undefined,
      bankName: bank?.bankName ?? undefined,
      paymentMode: (() => {
        const m = emp ? salaryPaymentMode(emp) : "BANK_TRANSFER";
        return m === "CHEQUE" ? "Cheque" : m === "CASH" ? "Cash" : "Bank transfer";
      })(),
    },
    options: {
      showEmployerContributions: true,
      ytd: { gross: sum("grossPaise"), netPay: sum("netPaise"), totalDeductions: sum("deductionsPaise"), pf: sum("pfEePaise"), esi: sum("esiEePaise"), pt: sum("ptPaise"), tds: sum("tdsPaise") },
      loans: loans.map((l) => ({ type: l.kind === "LOAN" ? "Loan" : "Salary advance", principal: toRupees(l.principalPaise), emi: toRupees(l.emiPaise), outstanding: toRupees(l.balancePaise) })),
      arrears: input.variable?.arrears && Object.keys(input.variable.arrears).length ? input.variable.arrears : undefined,
      overtimeHours: input.attendance?.overtimeHours ?? 0,
      lopReversalDays: input.attendance?.lopReversalDays ?? 0,
      payDate: isoDate(r.run.payDate),
      version: r.payslipVersion,
      note: r.run.isParallel ? "Parallel run: for comparison only, not paid." : undefined,
    },
  });
}

// ─── Run outputs ───────────────────────────────────────────────────────────

async function runRows(ctx: AppContext, runId: string, withSecrets = false) {
  const run = await prisma.payrollRun.findFirst({ where: { id: runId, tenantId: ctx.tenant.id } });
  if (!run) return null;
  const results = await prisma.payrollResult.findMany({ where: { runId: run.id }, orderBy: { employeeCode: "asc" } });
  const emps = await payrollEmployees(ctx.tenant.id, run.month, results.map((r) => r.employeeId));
  const empBy = new Map(emps.map((e) => [e.id, e]));
  const rows = results
    .filter((r) => empBy.has(r.employeeId))
    .map((r) => {
      const e = empBy.get(r.employeeId)!;
      const result = r.result as unknown as MonthlyPayResult;
      return { row: r, emp: e, result, profile: profileOf(e, run.month, { withSecrets }) };
    });
  return { run, rows };
}

export type StatutorySummary = {
  month: string;
  runId: string;
  status: string;
  isParallel: boolean;
  ecr: { members: number; eeShare: number; erEpf: number; eps: number; edli: number; total: number; skipped: number; errors: string[]; warnings: string[] };
  esi: { ips: number; wages: number; ee: number; er: number; total: number; skipped: number; errors: string[] };
  pt: { state: string; name?: string; employees: number; deducted: number; unconfirmed: boolean; dueText?: string }[];
  lwf: { state: string; name?: string; employees: number; total: number; unconfirmed: boolean; dueText?: string; applies: boolean }[];
  tds: { employees: number; total: number; noPan: number };
  calendar: ComplianceItem[];
  filings: Record<string, { status: string; filedAt: string | null; reference: string | null }>;
};

const issueText = (list: { message?: string }[]) => list.map((i) => i.message ?? String(i)).slice(0, 20);

export async function statutorySummary(ctx: AppContext, runId: string): Promise<Result<StatutorySummary>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const loaded = await runRows(ctx, runId);
  if (!loaded) return fail(404, "That payroll run isn't there any more.");
  const { run, rows } = loaded;
  const paid = rows.filter((x) => x.row.payAction !== "HOLD_PROCESSING");
  const rates = defaultRates();
  const ecr = buildEcr(paid.map((x) => ({ employee: x.profile, result: x.result })), { rates, month: run.month });
  const esi = buildEsiContribution(paid.map((x) => ({ employee: x.profile, result: x.result })), { month: run.month });
  const states = [...new Set(paid.map((x) => x.result.professionalTax.state ?? x.profile.state))].sort();
  const pt = states.map((st) => {
    const ret = buildPtReturn(paid.map((x) => ({ employee: x.profile, result: x.result })), st, { rates });
    return { state: st, name: ret.name, employees: ret.employeesDeducted, deducted: ret.totalDeducted, unconfirmed: ret.unconfirmed, dueText: ret.dueText };
  });
  const lwf = states.map((st) => {
    const ret = buildLwfReturn(paid.map((x) => ({ employee: x.profile, result: x.result })), st, { rates });
    return { state: st, name: ret.name, employees: ret.totals.employees, total: ret.totals.total, unconfirmed: ret.unconfirmed, dueText: ret.dueText, applies: ret.totals.total > 0 };
  });
  const filings = await prisma.payrollFiling.findMany({ where: { tenantId: ctx.tenant.id, month: run.month } });
  return ok({
    month: run.month,
    runId: run.id,
    status: run.status,
    isParallel: run.isParallel,
    ecr: { members: ecr.totals.members, eeShare: ecr.totals.eeShare, erEpf: ecr.totals.erEpf, eps: ecr.totals.eps, edli: ecr.totals.edli, total: r2(ecr.totals.eeShare + ecr.totals.erEpf + ecr.totals.eps), skipped: ecr.skipped.length, errors: issueText(ecr.errors), warnings: issueText(ecr.warnings) },
    esi: { ...esi.totals, skipped: esi.skipped.length, errors: issueText(esi.errors) },
    pt,
    lwf,
    tds: {
      employees: paid.filter((x) => Number(x.row.tdsPaise) > 0).length,
      total: r2(paid.reduce((t, x) => t + toRupees(x.row.tdsPaise), 0)),
      noPan: paid.filter((x) => x.result.flags.includes("PAN_MISSING")).length,
    },
    calendar: complianceCalendar(run.month, { states, rates }),
    filings: Object.fromEntries(filings.map((f) => [`${f.kind}:${f.stateCode}`, { status: f.status, filedAt: f.filedAt?.toISOString() ?? null, reference: f.reference }])),
  });
}

export type FileOut = { fileName: string; contentType: string; body: string };

const FILE_KINDS = ["ECR", "ESI", "PT", "LWF", "TDS", "REGISTER", "BANK"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

function csvLine(cells: (string | number | null | undefined)[]) {
  return cells.map((c) => {
    const v = c == null ? "" : String(c);
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(",");
}

/** Builds a download for a run. Bank file needs payroll.run and an approved, non-parallel run. */
export async function runFile(ctx: AppContext, runId: string, kind: string, state?: string | null): Promise<Result<FileOut>> {
  const a = payrollAccess(ctx);
  if (!(FILE_KINDS as readonly string[]).includes(kind)) return fail(404, "Unknown file.");
  if (kind === "BANK" ? !a.run : !canSeeCompanyPay(a)) return noCompanyAccess(ctx);
  const loaded = await runRows(ctx, runId, kind === "BANK" || kind === "TDS");
  if (!loaded) return fail(404, "That payroll run isn't there any more.");
  const { run, rows } = loaded;
  if (!run.computedAt) return fail(409, "Compute the payroll first.");
  const paid = rows.filter((x) => x.row.payAction !== "HOLD_PROCESSING");
  const rates = defaultRates();
  const mm = run.month.replace("-", "");
  let out: FileOut;
  switch (kind as FileKind) {
    case "ECR": {
      const ecr = buildEcr(paid.map((x) => ({ employee: x.profile, result: x.result })), { rates, month: run.month });
      out = { fileName: `ECR_${mm}.txt`, contentType: "text/plain; charset=utf-8", body: ecr.text };
      break;
    }
    case "ESI": {
      const esi = buildEsiContribution(paid.map((x) => ({ employee: x.profile, result: x.result })), { month: run.month });
      out = { fileName: `ESI_MC_${mm}.csv`, contentType: "text/csv; charset=utf-8", body: esi.csv };
      break;
    }
    case "PT": {
      if (!state) return fail(400, "Pick a state.");
      const ret = buildPtReturn(paid.map((x) => ({ employee: x.profile, result: x.result })), state, { rates });
      const lines = [csvLine(["Employee code", "Name", "Month", "PT basis", "PT deducted", "Note"])];
      for (const l of ret.list) lines.push(csvLine([rows.find((x) => x.emp.id === l.employeeId)?.emp.code, l.name, l.month, l.basis, l.amount, l.note]));
      lines.push("", csvLine(["Slab from", "Slab to", "Rate", "Employees", "Deducted"]));
      for (const sl of ret.bySlab) lines.push(csvLine([sl.min, sl.max ?? "and above", sl.slabAmount, sl.count, sl.deducted]));
      lines.push(csvLine(["Total", "", "", ret.employeesDeducted, ret.totalDeducted]));
      out = { fileName: `PT_${state}_${mm}.csv`, contentType: "text/csv; charset=utf-8", body: lines.join("\n") };
      break;
    }
    case "LWF": {
      if (!state) return fail(400, "Pick a state.");
      const ret = buildLwfReturn(paid.map((x) => ({ employee: x.profile, result: x.result })), state, { rates });
      const lines = [csvLine(["Employee code", "Name", "Employee share", "Employer share"])];
      for (const x of paid.filter((x) => (x.result.lwf.state ?? "") === state && x.result.lwf.ee + x.result.lwf.er > 0)) lines.push(csvLine([x.emp.code, x.emp.fullName, x.result.lwf.ee, x.result.lwf.er]));
      lines.push(csvLine(["Total", ret.totals.employees, ret.totals.employee, ret.totals.employer]));
      out = { fileName: `LWF_${state}_${mm}.csv`, contentType: "text/csv; charset=utf-8", body: lines.join("\n") };
      break;
    }
    case "TDS": {
      const lines = [csvLine(["Employee code", "Name", "PAN", "Regime", "Gross", "Taxable (projected annual)", "Annual tax", "TDS this month"])];
      for (const x of paid) {
        const t = x.result.tds;
        lines.push(csvLine([x.emp.code, x.emp.fullName, x.profile.pan ?? "PAN NOT AVAILABLE", t?.regime ?? "new", x.result.gross, t?.annualTaxableIncome ?? 0, t?.annualTax ?? 0, toRupees(x.row.tdsPaise)]));
      }
      out = { fileName: `TDS_24Q_data_${mm}.csv`, contentType: "text/csv; charset=utf-8", body: lines.join("\n") };
      break;
    }
    case "REGISTER": {
      const lookup: Record<string, ReportEmployee> = Object.fromEntries(rows.map((x) => [x.emp.id, { ...x.profile, branch: x.emp.branch?.name }]));
      const reg = buildSalaryRegister(rows.map((x) => x.result), lookup);
      const head = ["Code", "Name", "Department", "State", "Paid days", "LOP", ...reg.columns.map((c) => c.label), "Gross", "Deductions", "Net pay", "Employer cost", "Pay action"];
      const lines = [csvLine(head)];
      rows.forEach((x) => {
        const amounts = reg.columns.map((c) => x.result.lines.filter((l) => l.code === c.code && (l.kind === (c as { kind?: string }).kind || !(c as { kind?: string }).kind)).reduce((t, l) => t + l.amount, 0));
        lines.push(csvLine([x.emp.code, x.emp.fullName, x.emp.department?.name, x.profile.state, x.result.paidDays, x.result.lopDays, ...amounts, x.result.gross, x.result.totalDeductions, x.result.netPay, x.result.employerCost, x.row.payAction]));
      });
      lines.push(csvLine(["Total", `${reg.totals.headcount} people`, "", "", "", "", ...reg.columns.map((c) => reg.totals.amounts[c.code] ?? ""), reg.totals.gross, reg.totals.totalDeductions, reg.totals.netPay, reg.totals.employerCost, ""]));
      out = { fileName: `Salary_register_${mm}.csv`, contentType: "text/csv; charset=utf-8", body: lines.join("\n") };
      break;
    }
    case "BANK": {
      if (run.isParallel) return fail(400, "This is a parallel run, so there's no bank file. Pay from your current payroll this month.");
      if (!["APPROVED", "PUBLISHED", "PAID", "LOCKED"].includes(run.status)) return fail(409, "The bank file is ready once the MD approves the payroll.");
      // Cash and cheque people are paid outside the bank file.
      const toPay = rows.filter((x) => x.row.payAction === "PAY" && x.result.netPay > 0 && salaryPaymentMode(x.emp) === "BANK_TRANSFER");
      const lookup: Record<string, ReportEmployee> = Object.fromEntries(toPay.map((x) => [x.emp.id, { ...x.profile, name: x.emp.bankAccounts[0]?.holderName ?? x.emp.fullName }]));
      // The company's salary account, if set in Payroll settings (otherSettings.salaryDebitAccount). Blank is fine for most net-banking uploads.
      const setting = await prisma.payrollSetting.findUnique({ where: { tenantId: ctx.tenant.id }, select: { otherSettings: true } });
      const debit = (setting?.otherSettings as { salaryDebitAccount?: unknown } | null)?.salaryDebitAccount;
      const file = buildBankTransferCsv(bankTransferRows(toPay.map((x) => x.result), lookup), { template: "generic", month: run.month, debitAccount: typeof debit === "string" ? debit : undefined });
      if (file.recordCount === 0) {
        const first = file.issues.find((i) => i.index >= 0) ?? file.issues[0];
        const who = first && first.index >= 0 ? toPay[first.index]?.emp.fullName : undefined;
        return fail(409, `No one passed the bank checks, so there's no file to upload.${first ? ` For example, ${who ? `${who}: ` : ""}${first.message.replace(/\.?$/, ".")}` : ""} Fix the bank details under People, then download again.`);
      }
      const sha = createHash("sha256").update(file.csv).digest("hex");
      await prisma.$transaction([
        prisma.payrollBankFile.updateMany({ where: { runId: run.id, supersededAt: null }, data: { supersededAt: new Date() } }),
        prisma.payrollBankFile.create({ data: { tenantId: ctx.tenant.id, runId: run.id, fileName: file.fileName, sha256: sha, recordCount: file.recordCount, totalPaise: BigInt(Math.round(file.totalAmount * 100)), excluded: file.excluded.length, createdById: ctx.user.id } }),
      ]);
      await writeAudit(ctx, "payroll.bank_file.generate", "PayrollRun", run.id, { after: { records: file.recordCount, total: file.totalAmount, sha256: sha, excluded: file.excluded.length } });
      out = { fileName: file.fileName, contentType: "text/csv; charset=utf-8", body: file.csv };
      break;
    }
  }
  if (["ECR", "ESI", "PT", "LWF", "TDS"].includes(kind)) {
    await prisma.payrollFiling.upsert({
      where: { tenantId_month_kind_stateCode: { tenantId: ctx.tenant.id, month: run.month, kind, stateCode: state ?? "" } },
      create: { tenantId: ctx.tenant.id, month: run.month, kind, stateCode: state ?? "" },
      update: { generatedAt: new Date() },
    });
    await writeAudit(ctx, "payroll.statutory.download", "PayrollRun", run.id, { after: { kind, state } });
  }
  return ok(out!);
}

const filedSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  kind: z.enum(["ECR", "ESI", "PT", "LWF", "TDS"]),
  stateCode: z.string().max(4).optional().default(""),
  reference: z.string().trim().max(80).nullish(),
  filed: z.boolean().default(true),
});

/** HR records that a return was filed on the portal (the filing itself happens outside the app). */
export async function markFiled(ctx: AppContext, input: unknown): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const p = parse(filedSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const key = { tenantId_month_kind_stateCode: { tenantId: ctx.tenant.id, month: d.month, kind: d.kind, stateCode: d.stateCode } };
  await prisma.payrollFiling.upsert({
    where: key,
    create: { tenantId: ctx.tenant.id, month: d.month, kind: d.kind, stateCode: d.stateCode, status: d.filed ? "FILED" : "GENERATED", filedAt: d.filed ? new Date() : null, filedById: d.filed ? ctx.user.id : null, reference: d.reference ?? null },
    update: { status: d.filed ? "FILED" : "GENERATED", filedAt: d.filed ? new Date() : null, filedById: d.filed ? ctx.user.id : null, reference: d.reference ?? null },
  });
  await writeAudit(ctx, d.filed ? "payroll.statutory.mark_filed" : "payroll.statutory.unmark_filed", "PayrollFiling", `${d.month}:${d.kind}:${d.stateCode}`, { after: d });
  return ok(undefined, d.filed ? "Marked as filed." : "Marked as not filed.");
}

// ─── Employee tax view ─────────────────────────────────────────────────────

export const DECLARATION_FIELDS: { code: DeclarationItem["code"]; label: string; hint: string; max?: number }[] = [
  { code: "rent", label: "Rent paid in the year", hint: "For the HRA exemption. Keep rent receipts; PAN of the landlord is needed above ₹1 lakh a year." },
  { code: "s123", label: "Investments (old 80C)", hint: "PPF, ELSS, life insurance, children's tuition, home loan principal. Your PF is counted already.", max: 150000 },
  { code: "s124_3", label: "Your own NPS (old 80CCD(1B))", hint: "Up to ₹50,000 more.", max: 50000 },
  { code: "s126", label: "Medical insurance (old 80D)", hint: "For you, family and parents, within the limits." },
  { code: "home_loan_interest", label: "Home loan interest (self-occupied)", hint: "Up to ₹2 lakh.", max: 200000 },
  { code: "education_loan", label: "Education loan interest (old 80E)", hint: "Interest only." },
];

export type TaxView = {
  fiscalYear: string;
  regime: "NEW" | "OLD";
  status: string;
  items: { code: string; label: string; hint: string; declared: number; max?: number }[];
  metro: boolean;
  projection: { annualGross: number; annualTaxable: number; annualTax: number; deducted: number; remaining: number; monthly: { month: string; label: string; tds: number }[] } | null;
  comparison: { newTax: number; oldTax: number; better: "new" | "old"; saving: number } | null;
  hasSalary: boolean;
};

export async function myTax(ctx: AppContext): Promise<Result<TaxView>> {
  const me = ctx.user.employeeId;
  if (!me) return fail(403, "Your login isn't linked to an employee record.");
  return taxViewFor(ctx.tenant.id, me);
}

export async function taxViewFor(tenantId: string, employeeId: string, month = currentMonth()): Promise<Result<TaxView>> {
  const fy = fiscalYear(month);
  const [emp] = await payrollEmployees(tenantId, month, [employeeId]);
  const decl = await prisma.payrollTaxDeclaration.findUnique({ where: { tenantId_employeeId_fiscalYear: { tenantId, employeeId, fiscalYear: fy } } });
  const items = (Array.isArray(decl?.items) ? decl!.items : []) as unknown as DeclarationItem[];
  const regime = decl?.regime ?? "NEW";
  const base: TaxView = {
    fiscalYear: fy,
    regime,
    status: decl?.status ?? "DRAFT",
    items: DECLARATION_FIELDS.map((f) => ({ ...f, declared: items.find((i) => i.code === f.code)?.declared ?? 0 })),
    metro: decl?.metro ?? false,
    projection: null,
    comparison: null,
    hasSalary: false,
  };
  if (!emp) return ok(base);
  const sal = (await salariesForMonth(tenantId, month, [employeeId])).get(employeeId);
  const si = sal ? salaryInputFor(sal, month) : null;
  if (!si) return ok(base);
  const rates = defaultRates();
  const monthlyRates = ratesOf(si.current);
  const monthly = Object.values(monthlyRates).reduce((a, b) => a + b, 0);
  const months = fiscalMonths(month).filter((m) => m < month);
  const prior = await prisma.payrollResult.findMany({
    where: { tenantId, employeeId, run: { month: { in: months }, isParallel: false, status: { in: [...VISIBLE] } } },
    select: { grossPaise: true, tdsPaise: true },
  });
  const opening = await prisma.payrollOpeningYtd.findUnique({ where: { tenantId_employeeId_fiscalYear: { tenantId, employeeId, fiscalYear: fy } } });
  const ytdGross = prior.reduce((t, p) => t + toRupees(p.grossPaise), 0) + toRupees(opening?.taxableGrossPaise);
  const ytdTds = prior.reduce((t, p) => t + toRupees(p.tdsPaise), 0) + toRupees(opening?.tdsPaise);
  const profile = profileOf(emp, month);
  const taxBase = { metro: decl?.metro ?? false, annualHra: (monthlyRates.HRA ?? 0) * 12, annualBasicDa: ((monthlyRates.BASIC ?? 0) + (monthlyRates.DA ?? 0)) * 12 };
  const proj = buildTaxProjection(rates, {
    fromMonth: month,
    dob: profile.dob,
    regime: regime === "OLD" ? "old" : "new",
    hasPan: profile.hasPan,
    monthlyTaxable: monthly,
    ytdTaxableGross: ytdGross,
    tdsDeductedToDate: ytdTds,
    base: taxBase,
    declarations: items,
    basis: "declared",
  });
  const remainingMonths = fiscalMonths(month).filter((m) => m >= month).length;
  const annualGross = r2(ytdGross + monthly * remainingMonths);
  const { applyDeclarations } = await import("@/lib/payroll/engine");
  const cmp = compareRegimes(rates, month, profile.dob, annualGross, applyDeclarations(taxBase, items, "declared"));
  return ok({
    ...base,
    hasSalary: true,
    projection: {
      annualGross,
      annualTaxable: proj.annualTaxableIncome,
      annualTax: proj.annualTax,
      deducted: r2(ytdTds),
      remaining: proj.tdsRemaining,
      monthly: proj.months.map((m) => ({ month: m.month, label: monthLabel(m.month), tds: m.tds })),
    },
    comparison: { newTax: cmp.newRegime.tax, oldTax: cmp.oldRegime.tax, better: cmp.better, saving: cmp.saving },
  });
}

const declSchema = z.object({
  regime: z.enum(["NEW", "OLD"]),
  metro: z.boolean().default(false),
  items: z.array(z.object({ code: z.enum(["rent", "s123", "s124_3", "s126", "home_loan_interest", "education_loan"]), declared: z.coerce.number().min(0, "Can't be negative").max(10_000_000) })).max(10),
  submit: z.boolean().default(false),
});

export async function saveDeclaration(ctx: AppContext, input: unknown): Promise<Result<undefined>> {
  const me = ctx.user.employeeId;
  if (!me || !payrollAccess(ctx).self) return fail(403, "Your login isn't linked to an employee record.");
  const p = parse(declSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const fy = fiscalYear(currentMonth());
  const over = d.items.find((i) => {
    const f = DECLARATION_FIELDS.find((x) => x.code === i.code);
    return f?.max != null && i.declared > f.max;
  });
  if (over) {
    const f = DECLARATION_FIELDS.find((x) => x.code === over.code)!;
    return fail(400, `${f.label} can be up to ₹${f.max!.toLocaleString("en-IN")}.`, { [over.code]: [`Up to ₹${f.max!.toLocaleString("en-IN")}`] });
  }
  const items = d.items.filter((i) => i.declared > 0).map((i) => ({ code: i.code, declared: i.declared, status: "declared" }));
  const data = { regime: d.regime, metro: d.metro, items, status: d.submit ? ("SUBMITTED" as const) : ("DRAFT" as const), submittedAt: d.submit ? new Date() : null };
  const before = await prisma.payrollTaxDeclaration.findUnique({ where: { tenantId_employeeId_fiscalYear: { tenantId: ctx.tenant.id, employeeId: me, fiscalYear: fy } } });
  if (before?.status === "VERIFIED") return fail(409, "Payroll has already verified your declaration for this year. Ask them if something changed.");
  await prisma.payrollTaxDeclaration.upsert({
    where: { tenantId_employeeId_fiscalYear: { tenantId: ctx.tenant.id, employeeId: me, fiscalYear: fy } },
    create: { tenantId: ctx.tenant.id, employeeId: me, fiscalYear: fy, ...data },
    update: data,
  });
  await writeAudit(ctx, "payroll.tax_declaration.save", "PayrollTaxDeclaration", `${me}:${fy}`, { before, after: data });
  return ok(undefined, d.submit ? "Sent to payroll. TDS from the next payroll uses these figures." : "Saved as a draft.");
}

export type { PayrollEmployee };
