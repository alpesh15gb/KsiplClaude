// Maps payroll views to the phone API contract in src/shared/payroll.ts.
import "server-only";
import type { ApiPayslip, ApiPayslipLine } from "@/shared/payroll";
import type { PayslipLine } from "@/lib/payroll/engine/reports/payslip";
import type { PayslipView } from "./outputs";
import { ApiError } from "@/lib/api/http";
import type { Result } from "@/lib/services/org-common";

const line = (l: PayslipLine): ApiPayslipLine => ({
  code: l.code,
  label: l.label,
  amount: l.amount,
  ...(l.rate != null ? { rate: l.rate } : {}),
  ...(l.isArrears ? { isArrears: true, arrearsForMonth: l.arrearsForMonth } : {}),
  ...(l.carriedForward ? { carriedForward: l.carriedForward } : {}),
});

export function toApiPayslip(id: string, v: PayslipView): ApiPayslip {
  const d = v.data;
  const e = d.employee;
  return {
    id,
    month: d.month,
    monthLabel: d.monthLabel,
    payDate: d.payDate ?? null,
    held: v.held,
    isOwn: v.isOwn,
    company: { name: d.header.name, address: d.header.address ?? null },
    employee: {
      name: e.name ?? null,
      code: e.code ?? null,
      designation: e.designation ?? null,
      department: e.department ?? null,
      branch: e.branch ?? e.location ?? null,
      state: e.state,
      uan: e.uan ?? null,
      esicIp: e.esicIp ?? null,
      pan: e.pan ?? null,
      bankAccountMasked: e.bankAccountMasked ?? null,
      taxRegime: e.taxRegime === "old" ? "old" : "new",
    },
    attendance: { periodDays: d.attendance.periodDays, payableDays: d.attendance.payableDays, lopDays: d.attendance.lopDays, overtimeHours: d.attendance.overtimeHours },
    earnings: d.earnings.map(line),
    deductions: d.deductions.map(line),
    memo: d.memo.map(line),
    totals: { gross: d.totals.grossEarnings, deductions: d.totals.totalDeductions, net: d.totals.netPay, netInWords: d.totals.netPayInWords },
    employer: d.employerContributions ? { lines: d.employerContributions.lines.map(line), total: d.employerContributions.total, costMonthly: d.employerContributions.employerCostMonthly } : null,
    tax: d.tax
      ? { regime: d.tax.regime === "old" ? "old" : "new", annualTaxableIncome: d.tax.annualTaxableIncome, annualTax: d.tax.annualTax, monthlyTds: d.tax.monthlyTds, deductedSoFar: d.tax.tdsDeductedYtd ?? null, remaining: d.tax.remainingTax ?? null }
      : null,
    ytd: d.ytd ?? null,
    loans: (d.loans ?? []).map((l) => ({ type: l.type, emi: l.emi ?? null, outstanding: l.outstanding })),
    note: d.note ?? null,
    footer: d.footer,
    pdfPath: `/api/v1/payroll/payslips/${id}/pdf`,
  };
}

/** Turns a service failure into the API error envelope. */
export function unwrap<T>(r: Result<T>): T {
  if (r.ok) return r.data;
  if (r.status === 403) throw new ApiError(403, "forbidden", r.error);
  if (r.status === 404) throw new ApiError(404, "not_found", r.error);
  if (r.status === 409) throw new ApiError(409, "conflict", r.error);
  const fields = r.fieldErrors ? Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [k, v?.[0] ?? ""])) : undefined;
  throw new ApiError(fields ? 422 : 400, fields ? "validation_failed" : "bad_request", r.error, fields);
}
