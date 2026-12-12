// Payroll: employee pay setup, revisions and loans (spec §9.3-9.4, §9.11).
import "server-only";
import { z } from "zod";
import type { Prisma, PayrollRevisionType } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { fail, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import {
  canSeeCompanyPay,
  currentMonth,
  engineContext,
  isoDate,
  mdApproverIds,
  monthLabel,
  monthOf,
  noCompanyAccess,
  PAYROLL_EMPLOYEE_SELECT,
  payrollAccess,
  payrollEmployees,
  profileOf,
  r2,
  toPaise,
  toRupees,
} from "./common";
import { splitCtc, templateLines, type SplitResult, ensureDefaultComponents } from "./structures";

/** Revisions that change monthly gross by more than this go to the MD. */
export const REVISION_APPROVAL_PCT = 15;

export const REVISION_LABEL: Record<PayrollRevisionType, string> = {
  JOINING: "Joining salary",
  ANNUAL: "Annual increment",
  PROMOTION: "Promotion",
  CORRECTION: "Correction",
  OTHER: "Other change",
};

// ─── List ──────────────────────────────────────────────────────────────────

export type SalaryListRow = {
  employeeId: string;
  code: string;
  name: string;
  designation: string | null;
  department: string | null;
  branch: string | null;
  status: string;
  annualCtc: number | null;
  monthlyGross: number | null;
  effectiveFrom: string | null;
  templateName: string | null;
  pending: boolean;
};

const listSchema = z.object({
  q: z.string().max(80).optional().default(""),
  filter: z.enum(["all", "missing", "pending"]).optional().default("all"),
});

export async function listEmployeeSalaries(ctx: AppContext, input: unknown): Promise<Result<{ rows: SalaryListRow[]; counts: { all: number; missing: number; pending: number } }>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const p = parse(listSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const people = await prisma.employee.findMany({
    where: { tenantId: T, status: { in: ["ACTIVE", "ON_NOTICE", "INVITED", "DRAFT"] } },
    select: { id: true, code: true, fullName: true, status: true, designation: { select: { name: true } }, department: { select: { name: true } }, branch: { select: { name: true } } },
    orderBy: { code: "asc" },
  });
  const sal = await prisma.payrollEmployeeSalary.findMany({
    where: { tenantId: T, employeeId: { in: people.map((x) => x.id) }, status: { in: ["ACTIVE", "PENDING_APPROVAL"] } },
    orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
    select: { employeeId: true, status: true, annualCtcPaise: true, monthlyGrossPaise: true, effectiveFrom: true, templateId: true },
  });
  const templates = new Map((await prisma.payrollSalaryTemplate.findMany({ where: { tenantId: T }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
  const today = new Date();
  const cur = new Map<string, (typeof sal)[number]>();
  const pend = new Set<string>();
  for (const s of sal) {
    if (s.status === "PENDING_APPROVAL") pend.add(s.employeeId);
    else if (s.effectiveFrom <= today || !cur.has(s.employeeId)) cur.set(s.employeeId, s);
  }
  const all: SalaryListRow[] = people.map((e) => {
    const s = cur.get(e.id);
    return {
      employeeId: e.id,
      code: e.code,
      name: e.fullName,
      designation: e.designation?.name ?? null,
      department: e.department?.name ?? null,
      branch: e.branch?.name ?? null,
      status: e.status,
      annualCtc: s ? toRupees(s.annualCtcPaise) : null,
      monthlyGross: s ? toRupees(s.monthlyGrossPaise) : null,
      effectiveFrom: isoDate(s?.effectiveFrom) ?? null,
      templateName: s?.templateId ? (templates.get(s.templateId) ?? null) : null,
      pending: pend.has(e.id),
    };
  });
  const q = p.data.q.trim().toLowerCase();
  const rows = all.filter(
    (r) =>
      (!q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q)) &&
      (p.data.filter === "all" || (p.data.filter === "missing" ? r.annualCtc == null : r.pending)),
  );
  return ok({ rows, counts: { all: all.length, missing: all.filter((r) => r.annualCtc == null).length, pending: all.filter((r) => r.pending).length } });
}

// ─── One employee ──────────────────────────────────────────────────────────

export type SalaryVersion = {
  id: string;
  effectiveFrom: string;
  annualCtc: number;
  monthlyGross: number;
  revisionType: PayrollRevisionType;
  revisionLabel: string;
  reason: string | null;
  status: "ACTIVE" | "PENDING_APPROVAL" | "REJECTED";
  changePct: number | null;
  templateName: string | null;
  createdAt: string;
  lines: { code: string; name: string; monthly: number }[];
  inForce: boolean;
};

export type LoanView = { id: string; kind: "LOAN" | "ADVANCE"; principal: number; emi: number; balance: number; startMonth: string; status: "ACTIVE" | "CLOSED"; note: string | null };

export type EmployeePayView = {
  employee: { id: string; code: string; name: string; designation: string | null; department: string | null; branch: string | null; state: string; doj: string | null; pfOption: string; esi: string; panOnFile: boolean; bankOnFile: boolean };
  versions: SalaryVersion[];
  loans: LoanView[];
  templates: { id: string; name: string }[];
  canEdit: boolean;
  approvalPct: number;
};

export async function getEmployeePay(ctx: AppContext, employeeId: string): Promise<Result<EmployeePayView>> {
  const a = payrollAccess(ctx);
  const self = ctx.user.employeeId === employeeId;
  if (!canSeeCompanyPay(a) && !self) return noCompanyAccess(ctx);
  const T = ctx.tenant.id;
  await ensureDefaultComponents(T);
  const month = currentMonth();
  const e = await prisma.employee.findFirst({ where: { id: employeeId, tenantId: T }, select: PAYROLL_EMPLOYEE_SELECT });
  if (!e) return fail(404, "We couldn't find that person.");
  const [rows, comps, templates, loans] = await Promise.all([
    prisma.payrollEmployeeSalary.findMany({
      where: { tenantId: T, employeeId, ...(self && !canSeeCompanyPay(a) ? { status: "ACTIVE" } : {}) },
      include: { lines: true },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    prisma.payrollComponent.findMany({ where: { tenantId: T }, select: { code: true, name: true, payslipOrder: true } }),
    prisma.payrollSalaryTemplate.findMany({ where: { tenantId: T, active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.payrollLoan.findMany({ where: { tenantId: T, employeeId }, orderBy: { createdAt: "desc" } }),
  ]);
  const cName = new Map(comps.map((c) => [c.code, c]));
  const tName = new Map(templates.map((t) => [t.id, t.name]));
  const allTemplates = new Map((await prisma.payrollSalaryTemplate.findMany({ where: { tenantId: T }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
  const today = new Date();
  const inForceId = rows.find((r) => r.status === "ACTIVE" && r.effectiveFrom <= today)?.id;
  const p = profileOf(e, month);
  const cov = e.esiCoverages[0];
  return ok({
    employee: {
      id: e.id,
      code: e.code,
      name: e.fullName,
      designation: e.designation?.name ?? null,
      department: e.department?.name ?? null,
      branch: e.branch?.name ?? null,
      state: p.state,
      doj: isoDate(e.dateOfJoining) ?? null,
      pfOption: e.pfApplicable ? e.pfOption : "NOT_APPLICABLE",
      esi: cov ? (cov.covered ? `Covered from ${isoDate(cov.periodStart)}` : "Not covered") : "Decided by wages",
      panOnFile: !!e.panEnc,
      bankOnFile: e.bankAccounts.length > 0,
    },
    versions: rows.map((r) => ({
      id: r.id,
      effectiveFrom: isoDate(r.effectiveFrom)!,
      annualCtc: toRupees(r.annualCtcPaise),
      monthlyGross: toRupees(r.monthlyGrossPaise),
      revisionType: r.revisionType,
      revisionLabel: REVISION_LABEL[r.revisionType],
      reason: r.reason,
      status: r.status,
      changePct: r.changePct == null ? null : Number(r.changePct),
      templateName: r.templateId ? (allTemplates.get(r.templateId) ?? tName.get(r.templateId) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
      lines: r.lines
        .map((l) => ({ code: l.componentCode, name: cName.get(l.componentCode)?.name ?? l.componentCode, monthly: toRupees(l.monthlyPaise), o: cName.get(l.componentCode)?.payslipOrder ?? 500 }))
        .sort((x, y) => x.o - y.o)
        .map(({ o: _o, ...l }) => l),
      inForce: r.id === inForceId,
    })),
    loans: loans.map(loanView),
    templates,
    canEdit: a.run,
    approvalPct: REVISION_APPROVAL_PCT,
  });
}

function loanView(l: { id: string; kind: "LOAN" | "ADVANCE"; principalPaise: bigint; emiPaise: bigint; balancePaise: bigint; startMonth: string; status: "ACTIVE" | "CLOSED"; note: string | null }): LoanView {
  return { id: l.id, kind: l.kind, principal: toRupees(l.principalPaise), emi: toRupees(l.emiPaise), balance: toRupees(l.balancePaise), startMonth: l.startMonth, status: l.status, note: l.note };
}

// ─── Assign or revise ──────────────────────────────────────────────────────

const saveSchema = z.object({
  employeeId: z.string().min(1).max(40),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date the salary starts"),
  templateId: z.string().min(1, "Pick a salary structure").max(40),
  annualCtc: z.coerce.number({ error: "Enter the annual CTC" }).positive("Enter the annual CTC").max(1_000_000_000, "That looks too high"),
  revisionType: z.enum(["JOINING", "ANNUAL", "PROMOTION", "CORRECTION", "OTHER"]),
  reason: z.string().trim().max(300).nullish(),
  /** Monthly rupees per component, when the split is edited by hand. Must add up to the same gross. */
  overrides: z.record(z.string(), z.coerce.number().min(0)).nullish(),
  previewOnly: z.boolean().optional(),
});

export type SaveSalaryResult = { id?: string; split: SplitResult; changePct: number | null; needsApproval: boolean; previousGross: number | null; arrearsFrom: string | null };

export async function saveSalary(ctx: AppContext, input: unknown): Promise<Result<SaveSalaryResult>> {
  const a = payrollAccess(ctx);
  const p = parse(saveSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  if (!a.run && !(d.previewOnly && canSeeCompanyPay(a))) return noCompanyAccess(ctx);
  const T = ctx.tenant.id;
  const eff = new Date(`${d.effectiveFrom}T00:00:00.000Z`);
  const effMonth = monthOf(eff);
  const [emp] = await payrollEmployees(T, effMonth, [d.employeeId]);
  const loose = emp ? null : await prisma.employee.findFirst({ where: { id: d.employeeId, tenantId: T }, select: { id: true, dateOfJoining: true, status: true } });
  if (!emp && !loose) return fail(404, "We couldn't find that person.");
  if (emp?.dateOfJoining && eff < emp.dateOfJoining) return fail(400, "The salary can't start before the joining date.", { effectiveFrom: [`Pick ${isoDate(emp.dateOfJoining)} or later`] });
  const lines = await templateLines(T, d.templateId);
  if (!lines) return fail(400, "That salary structure isn't there any more. Pick another.", { templateId: ["Pick a structure"] });
  const comps = await prisma.payrollComponent.findMany({ where: { tenantId: T }, select: { code: true, name: true } });
  const names = Object.fromEntries(comps.map((c) => [c.code, c.name]));
  const engine = await engineContext(T);
  const profile = emp ? profileOf(emp, effMonth) : undefined;
  const split = splitCtc(d.annualCtc, lines, names, profile, engine, effMonth);
  if (!split.ok) return split;
  let monthly = Object.fromEntries(split.data.lines.map((l) => [l.code, l.monthly]));
  if (d.overrides && Object.keys(d.overrides).length) {
    const codes = new Set(lines.map((l) => l.componentCode));
    const bad = Object.keys(d.overrides).find((c) => !codes.has(c));
    if (bad) return fail(400, `${bad} isn't part of this structure.`);
    monthly = { ...monthly, ...Object.fromEntries(Object.entries(d.overrides).map(([k, v]) => [k, Math.round(v)])) };
    const sum = Object.values(monthly).reduce((x, y) => x + y, 0);
    if (Math.abs(sum - split.data.monthlyGross) > 1)
      return fail(400, `The parts add up to ₹${sum.toLocaleString("en-IN")} a month; the structure gives a gross of ₹${split.data.monthlyGross.toLocaleString("en-IN")}. Change the balancing line so they match.`);
    split.data.lines = split.data.lines.map((l) => ({ ...l, monthly: monthly[l.code], annual: monthly[l.code] * 12 }));
  }
  const gross = Object.values(monthly).reduce((x, y) => x + y, 0);

  const prev = await prisma.payrollEmployeeSalary.findFirst({
    where: { tenantId: T, employeeId: d.employeeId, status: "ACTIVE", effectiveFrom: { lte: eff } },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
  });
  const previousGross = prev ? toRupees(prev.monthlyGrossPaise) : null;
  const changePct = previousGross ? r2(((gross - previousGross) / previousGross) * 100) : null;
  const needsApproval = !!prev && d.revisionType !== "CORRECTION" ? Math.abs(changePct ?? 0) > REVISION_APPROVAL_PCT : false;
  // Months already paid at the old salary get arrears in the next run.
  const lockedLater = await prisma.payrollRun.findFirst({
    where: { tenantId: T, runType: "REGULAR", isParallel: false, status: { in: ["PAID", "LOCKED"] }, month: { gte: effMonth } },
    orderBy: { month: "asc" },
    select: { month: true },
  });
  const arrearsFrom = lockedLater ? effMonth : null;
  const res: SaveSalaryResult = { split: split.data, changePct, needsApproval, previousGross, arrearsFrom };
  if (d.previewOnly) return ok(res);

  const busy = await prisma.payrollRun.findFirst({
    where: { tenantId: T, month: effMonth, status: { in: ["IN_APPROVAL", "APPROVED", "PUBLISHED"] } },
    select: { status: true },
  });
  if (busy)
    return fail(409, `${monthLabel(effMonth)} payroll is ${busy.status === "IN_APPROVAL" ? "with the MD for approval" : "already approved"}. Date the change from next month, or reopen that payroll first.`);
  const pendingExisting = await prisma.payrollEmployeeSalary.findFirst({ where: { tenantId: T, employeeId: d.employeeId, status: "PENDING_APPROVAL" } });
  if (pendingExisting) return fail(409, "A revision for this person is already waiting for the MD. Wait for that decision, or withdraw it first.");

  let approvers: string[] = [];
  if (needsApproval) {
    approvers = (await mdApproverIds(T)).filter((x) => x !== ctx.user.employeeId);
    if (!approvers.length) return fail(400, "This change needs the MD's approval, but no one holds the MD role. Ask the MD to sign in once, or set up the MD role.");
    if (!ctx.user.employeeId) return fail(400, "Your login isn't linked to an employee record, so the request can't be sent for approval.");
  }

  const name = emp?.fullName ?? (await prisma.employee.findUnique({ where: { id: d.employeeId }, select: { fullName: true } }))?.fullName ?? "";
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.payrollEmployeeSalary.create({
      data: {
        tenantId: T,
        employeeId: d.employeeId,
        effectiveFrom: eff,
        templateId: d.templateId,
        annualCtcPaise: toPaise(d.annualCtc),
        monthlyGrossPaise: toPaise(gross),
        revisionType: prev ? d.revisionType : "JOINING",
        reason: d.reason ?? null,
        status: needsApproval ? "PENDING_APPROVAL" : "ACTIVE",
        changePct: changePct ?? undefined,
        createdById: ctx.user.id,
        approvedAt: needsApproval ? null : new Date(),
        lines: { create: Object.entries(monthly).map(([code, v]) => ({ tenantId: T, componentCode: code, monthlyPaise: toPaise(v) })) },
      },
    });
    if (needsApproval) {
      const appr = await tx.approvalRequest.create({
        data: {
          tenantId: T,
          module: "payroll",
          requestType: "SALARY_REVISION",
          entityType: "PayrollEmployeeSalary",
          entityId: created.id,
          requesterEmployeeId: ctx.user.employeeId!,
          chainSnapshot: { mode: "ANY_ONE", approvers } as Prisma.InputJsonValue,
          summary: {
            title: `Salary revision for ${name}`,
            when: `From ${d.effectiveFrom}`,
            where: `₹${Math.round(previousGross ?? 0).toLocaleString("en-IN")} → ₹${Math.round(gross).toLocaleString("en-IN")} a month (${changePct! > 0 ? "+" : ""}${changePct}%)`,
            reason: d.reason ?? REVISION_LABEL[d.revisionType],
            employeeId: d.employeeId,
            annualCtc: d.annualCtc,
          },
        },
      });
      await tx.approvalStep.createMany({ data: approvers.map((id) => ({ tenantId: T, requestId: appr.id, order: 1, approverEmployeeId: id, source: "RULE" as const })) });
      await tx.payrollEmployeeSalary.update({ where: { id: created.id }, data: { approvalRequestId: appr.id } });
    }
    return created;
  });
  await writeAudit(ctx, prev ? "payroll.salary.revise" : "payroll.salary.assign", "PayrollEmployeeSalary", row.id, {
    after: { employeeId: d.employeeId, effectiveFrom: d.effectiveFrom, annualCtc: d.annualCtc, monthlyGross: gross, status: row.status },
    reason: d.reason ?? undefined,
  });
  return ok(
    { ...res, id: row.id },
    needsApproval
      ? `Sent to the MD: the change is ${changePct}% and anything above ${REVISION_APPROVAL_PCT}% needs approval.`
      : arrearsFrom
        ? `Salary saved. Arrears from ${monthLabel(arrearsFrom)} will be added to the next payroll.`
        : "Salary saved.",
  );
}

export async function withdrawRevision(ctx: AppContext, salaryId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const T = ctx.tenant.id;
  const row = await prisma.payrollEmployeeSalary.findFirst({ where: { id: salaryId, tenantId: T } });
  if (!row || row.status !== "PENDING_APPROVAL") return fail(409, "That revision is no longer waiting for approval. Refresh to see where it stands.");
  await prisma.$transaction([
    prisma.payrollEmployeeSalary.update({ where: { id: row.id }, data: { status: "REJECTED", reason: `${row.reason ? row.reason + " · " : ""}Withdrawn` } }),
    ...(row.approvalRequestId
      ? [prisma.approvalRequest.updateMany({ where: { id: row.approvalRequestId, tenantId: T, status: "PENDING" }, data: { status: "WITHDRAWN", decidedAt: new Date() } })]
      : []),
  ]);
  await writeAudit(ctx, "payroll.salary.withdraw", "PayrollEmployeeSalary", row.id, { before: { status: row.status }, after: { status: "REJECTED" } });
  return ok(undefined, "Revision withdrawn.");
}

// ─── Loans and advances ────────────────────────────────────────────────────

const loanSchema = z.object({
  employeeId: z.string().min(1).max(40),
  kind: z.enum(["LOAN", "ADVANCE"]),
  principal: z.coerce.number({ error: "Enter the amount" }).positive("Enter the amount").max(10_000_000),
  emi: z.coerce.number({ error: "Enter the monthly recovery" }).positive("Enter the monthly recovery").max(10_000_000),
  startMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick the first recovery month"),
  note: z.string().trim().max(200).nullish(),
});

export async function createLoan(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const p = parse(loanSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  if (d.emi > d.principal) return fail(400, "The monthly recovery can't be more than the amount.", { emi: ["Lower the monthly recovery"] });
  const emp = await prisma.employee.findFirst({ where: { id: d.employeeId, tenantId: ctx.tenant.id }, select: { id: true } });
  if (!emp) return fail(404, "We couldn't find that person.");
  const row = await prisma.payrollLoan.create({
    data: {
      tenantId: ctx.tenant.id,
      employeeId: d.employeeId,
      kind: d.kind,
      principalPaise: toPaise(d.principal),
      emiPaise: toPaise(d.emi),
      balancePaise: toPaise(d.principal),
      startMonth: d.startMonth,
      note: d.note ?? null,
      createdById: ctx.user.id,
    },
  });
  await writeAudit(ctx, "payroll.loan.create", "PayrollLoan", row.id, { after: d });
  const months = Math.ceil(d.principal / d.emi);
  return ok({ id: row.id }, `${d.kind === "LOAN" ? "Loan" : "Advance"} added. ₹${d.emi.toLocaleString("en-IN")} a month from ${monthLabel(d.startMonth)}, about ${months} month${months === 1 ? "" : "s"}.`);
}

export async function closeLoan(ctx: AppContext, loanId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const row = await prisma.payrollLoan.findFirst({ where: { id: loanId, tenantId: ctx.tenant.id } });
  if (!row) return fail(404, "That loan isn't there any more.");
  if (row.status === "CLOSED") return ok(undefined, "Already closed.");
  await prisma.payrollLoan.update({ where: { id: row.id }, data: { status: "CLOSED" } });
  await writeAudit(ctx, "payroll.loan.close", "PayrollLoan", row.id, { before: { status: row.status, balance: row.balancePaise }, after: { status: "CLOSED" } });
  return ok(undefined, "Closed. No more recoveries from the next payroll.");
}
