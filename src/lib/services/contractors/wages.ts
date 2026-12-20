// Contract labour wage sheet: pure arithmetic, no database. Amounts in rupees.
//
// Rules (Contract Labour (R&A) Act 1970 and Central Rules 1971, EPF and ESI):
//  - Daily-rated: wages = days worked × daily rate; a half day counts 0.5.
//  - Overtime at twice the ordinary rate: OT hours × (daily rate ÷ 8) × 2.
//  - PF: employee and employer share on wages up to the PF ceiling (overtime excluded).
//  - ESI: when the month's gross is within the ESI ceiling; employee share is
//    waived for an average daily wage at or below the low-wage threshold.
//    ESI rounds up to the next rupee.
//  - The contractor pays wages within 7 days of the end of the wage month
//    (rule 63, under 1,000 workers), and the principal employer checks it.
import { defaultRates, pickVersion } from "@/lib/payroll/engine";

/** P present, H half day, A absent, W weekly off (unpaid), "" not marked. */
export const MUSTER_CODES = ["P", "H", "A", "W", ""] as const;
export type MusterCode = (typeof MUSTER_CODES)[number];

export type WageWorker = {
  id: string;
  code: string;
  name: string;
  dailyWage: number;
  uan: string | null;
  esicIp: string | null;
  days: string[];
  otHours: number;
};

export type WageRow = {
  workerId: string;
  code: string;
  name: string;
  present: number;
  halfDays: number;
  absent: number;
  daysWorked: number;
  dailyWage: number;
  wages: number;
  otHours: number;
  otPay: number;
  gross: number;
  pfWage: number;
  pfEmployee: number;
  pfEmployer: number;
  esiCovered: boolean;
  esiEmployee: number;
  esiEmployer: number;
  net: number;
  notes: string[];
};

export type WageTotals = {
  workers: number;
  daysWorked: number;
  wages: number;
  otPay: number;
  gross: number;
  pfEmployee: number;
  pfEmployer: number;
  esiEmployee: number;
  esiEmployer: number;
  net: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** "2027-01" → number of days in the month. */
export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Last day of the month as "YYYY-MM-DD". */
export const monthEnd = (month: string) => `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;

/** Seventh day of the following month: when wages must be paid by. */
export function wagesDueBy(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 7));
  return d.toISOString().slice(0, 10);
}

export function wageRow(w: WageWorker, month: string): WageRow {
  const rates = defaultRates();
  const on = monthEnd(month);
  const pf = pickVersion(rates.pf, on, "pf");
  const esi = pickVersion(rates.esi, on, "esi");
  let present = 0;
  let halfDays = 0;
  let absent = 0;
  for (const d of w.days) {
    if (d === "P") present++;
    else if (d === "H") halfDays++;
    else if (d === "A") absent++;
  }
  const daysWorked = present + halfDays * 0.5;
  const wages = r2(daysWorked * w.dailyWage);
  const otPay = r2(w.otHours * (w.dailyWage / 8) * 2);
  const gross = r2(wages + otPay);
  const pfWage = Math.min(wages, pf.wageCeiling);
  const pfEmployee = Math.round(pfWage * pf.employeeRate);
  const pfEmployer = Math.round(pfWage * pf.employerRate);
  const esiCovered = gross > 0 && gross <= esi.wageCeiling;
  const lowWage = w.dailyWage <= esi.lowWageDailyThreshold;
  const esiEmployee = esiCovered && !lowWage ? Math.ceil(gross * esi.employeeRate) : 0;
  const esiEmployer = esiCovered ? Math.ceil(gross * esi.employerRate) : 0;
  const notes: string[] = [];
  if (pfWage > 0 && !w.uan) notes.push("No UAN: PF can't be credited to this worker");
  if (esiCovered && !w.esicIp) notes.push("No ESIC IP number");
  if (esiCovered && lowWage) notes.push("Low daily wage: no ESI deducted from the worker");
  return {
    workerId: w.id,
    code: w.code,
    name: w.name,
    present,
    halfDays,
    absent,
    daysWorked,
    dailyWage: w.dailyWage,
    wages,
    otHours: w.otHours,
    otPay,
    gross,
    pfWage,
    pfEmployee,
    pfEmployer,
    esiCovered,
    esiEmployee,
    esiEmployer,
    net: r2(gross - pfEmployee - esiEmployee),
    notes,
  };
}

export function totalsOf(rows: WageRow[]): WageTotals {
  const t: WageTotals = { workers: 0, daysWorked: 0, wages: 0, otPay: 0, gross: 0, pfEmployee: 0, pfEmployer: 0, esiEmployee: 0, esiEmployer: 0, net: 0 };
  for (const r of rows) {
    if (r.daysWorked > 0 || r.otHours > 0) t.workers++;
    t.daysWorked += r.daysWorked;
    t.wages += r.wages;
    t.otPay += r.otPay;
    t.gross += r.gross;
    t.pfEmployee += r.pfEmployee;
    t.pfEmployer += r.pfEmployer;
    t.esiEmployee += r.esiEmployee;
    t.esiEmployer += r.esiEmployer;
    t.net += r.net;
  }
  for (const k of ["daysWorked", "wages", "otPay", "gross", "net"] as const) t[k] = r2(t[k]);
  return t;
}

export type CheckTone = "problem" | "warning" | "ok";
export type ComplianceCheck = { key: string; tone: CheckTone; text: string };

/** The principal employer's checks on a contractor's month. `today` is "YYYY-MM-DD". */
export function complianceChecks(input: {
  month: string;
  today: string;
  licenceNumber: string | null;
  licenceValidTo: string | null;
  licenceMaxWorkers: number | null;
  totals: WageTotals;
  wagesPaidOn: string | null;
  pfChallanRef: string | null;
  esiChallanRef: string | null;
}): ComplianceCheck[] {
  const out: ComplianceCheck[] = [];
  const end = monthEnd(input.month);
  if (!input.licenceNumber) out.push({ key: "licence", tone: "problem", text: "No labour licence on record for this contractor." });
  else if (!input.licenceValidTo) out.push({ key: "licence", tone: "warning", text: "The licence has no valid-to date on record." });
  else if (input.licenceValidTo < end) out.push({ key: "licence", tone: "problem", text: `The licence ran out on ${input.licenceValidTo}, before the end of this month.` });
  else {
    const soon = new Date(`${input.today}T00:00:00Z`);
    soon.setUTCDate(soon.getUTCDate() + 30);
    if (input.licenceValidTo <= soon.toISOString().slice(0, 10)) out.push({ key: "licence", tone: "warning", text: `The licence runs out on ${input.licenceValidTo}. Ask the contractor to renew it.` });
    else out.push({ key: "licence", tone: "ok", text: `Licence valid until ${input.licenceValidTo}.` });
  }
  if (input.licenceMaxWorkers != null && input.totals.workers > input.licenceMaxWorkers)
    out.push({ key: "headcount", tone: "problem", text: `${input.totals.workers} workers worked this month, more than the ${input.licenceMaxWorkers} the licence allows.` });

  const due = wagesDueBy(input.month);
  if (input.wagesPaidOn) {
    if (input.wagesPaidOn > due) out.push({ key: "paid", tone: "problem", text: `Wages were paid on ${input.wagesPaidOn}, after the ${due} due date.` });
    else out.push({ key: "paid", tone: "ok", text: `Wages paid on ${input.wagesPaidOn}.` });
  } else if (input.today > due) out.push({ key: "paid", tone: "problem", text: `Wages were due by ${due} and no payment date is recorded.` });
  else out.push({ key: "paid", tone: "warning", text: `Wages are due by ${due}.` });

  const pfDue = input.totals.pfEmployee + input.totals.pfEmployer;
  if (pfDue > 0) out.push(input.pfChallanRef ? { key: "pf", tone: "ok", text: `PF challan ${input.pfChallanRef}.` } : { key: "pf", tone: "warning", text: "PF challan reference not entered yet." });
  const esiDue = input.totals.esiEmployee + input.totals.esiEmployer;
  if (esiDue > 0) out.push(input.esiChallanRef ? { key: "esi", tone: "ok", text: `ESI challan ${input.esiChallanRef}.` } : { key: "esi", tone: "warning", text: "ESI challan reference not entered yet." });
  return out;
}
