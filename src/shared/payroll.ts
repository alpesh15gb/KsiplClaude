// Payroll API contract for the phone app: payslips, income tax, summary.
// Amounts are rupees (numbers with up to 2 decimals). Months are "YYYY-MM", dates "YYYY-MM-DD".
import { z } from "zod";

export type ApiPayslipListItem = {
  id: string;
  month: string;
  monthLabel: string;
  net: number;
  gross: number;
  deductions: number;
  payDate: string | null;
  /** Published since the employee last opened it. */
  isNew: boolean;
  /** Payslip is out but the payment is on hold. */
  held: boolean;
};

export type ApiPayslipLine = { code: string; label: string; amount: number; rate?: number; isArrears?: boolean; arrearsForMonth?: string; carriedForward?: number };

export type ApiPayslip = {
  id: string;
  month: string;
  monthLabel: string;
  payDate: string | null;
  held: boolean;
  /** True when it is the caller's own payslip. Payroll staff can open anyone's. */
  isOwn: boolean;
  company: { name: string; address: string | null };
  employee: {
    name: string | null;
    code: string | null;
    designation: string | null;
    department: string | null;
    branch: string | null;
    state: string;
    uan: string | null;
    esicIp: string | null;
    pan: string | null;
    bankAccountMasked: string | null;
    taxRegime: "new" | "old";
  };
  attendance: { periodDays: number; payableDays: number; lopDays: number; overtimeHours: number };
  earnings: ApiPayslipLine[];
  deductions: ApiPayslipLine[];
  /** Reimbursements paid outside gross. */
  memo: ApiPayslipLine[];
  totals: { gross: number; deductions: number; net: number; netInWords: string };
  employer: { lines: ApiPayslipLine[]; total: number; costMonthly: number } | null;
  tax: { regime: "new" | "old"; annualTaxableIncome: number; annualTax: number; monthlyTds: number; deductedSoFar: number | null; remaining: number | null } | null;
  ytd: { gross: number; netPay: number; totalDeductions: number; pf: number; esi: number; pt: number; tds: number } | null;
  loans: { type: string; emi: number | null; outstanding: number }[];
  note: string | null;
  footer: string;
  /** Path of the PDF under /api/v1 (bearer auth). */
  pdfPath: string;
};

export type ApiTaxItem = { code: TaxDeclarationCode; label: string; hint: string; declared: number; max?: number };

export type ApiTax = {
  fiscalYear: string;
  regime: "NEW" | "OLD";
  status: "DRAFT" | "SUBMITTED" | "VERIFIED";
  metro: boolean;
  items: ApiTaxItem[];
  projection: { annualGross: number; annualTaxable: number; annualTax: number; deducted: number; remaining: number; monthly: { month: string; label: string; tds: number }[] } | null;
  comparison: { newTax: number; oldTax: number; better: "new" | "old"; saving: number } | null;
  hasSalary: boolean;
};

export type ApiPayrollSummary = {
  latest: ApiPayslipListItem | null;
  unread: number;
  tax: { fiscalYear: string; regime: "NEW" | "OLD"; annualTax: number; remaining: number; declarationStatus: "DRAFT" | "SUBMITTED" | "VERIFIED" } | null;
};

export const TAX_DECLARATION_CODES = ["rent", "s123", "s124_3", "s126", "home_loan_interest", "education_loan"] as const;
export type TaxDeclarationCode = (typeof TAX_DECLARATION_CODES)[number];

/** PUT /api/v1/payroll/tax */
export const TaxDeclarationInputSchema = z
  .object({
    regime: z.enum(["NEW", "OLD"]),
    metro: z.boolean().default(false),
    items: z.array(z.object({ code: z.enum(TAX_DECLARATION_CODES), declared: z.number().min(0).max(10_000_000) }).strict()).max(10),
    /** false saves a draft; true sends it to payroll. */
    submit: z.boolean().default(false),
  })
  .strict();
export type TaxDeclarationInput = z.infer<typeof TaxDeclarationInputSchema>;
