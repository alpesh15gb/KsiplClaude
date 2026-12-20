// Contract labour registers as one Excel workbook for a contractor's month:
// Form XIII (register of workmen), Form XVI (muster roll) and Form XVII
// (register of wages), laid out after the Contract Labour (R&A) Central Rules 1971.
import "server-only";
import { writeWorkbook, type WCell, type WSheet } from "@/lib/excel/workbook";
import type { AppContext } from "@/lib/auth/session";
import type { Result } from "@/lib/services/org-common";
import { registerData, SKILL_LABEL } from "./index";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;

const age = (dob: string | null, on: string) => {
  if (!dob) return "";
  let a = Number(on.slice(0, 4)) - Number(dob.slice(0, 4));
  if (on.slice(5) < dob.slice(5)) a--;
  return a;
};
const sex = (g: string | null) => (g === "MALE" ? "M" : g === "FEMALE" ? "F" : g === "OTHER" ? "O" : "");
const title = (v: string): WCell => ({ v, style: "title" });
const bold = (v: string | number): WCell => ({ v, style: "bold" });

export async function contractRegisters(ctx: AppContext, contractorId: string, month: string): Promise<Result<{ file: Buffer; name: string }>> {
  const r = await registerData(ctx, contractorId, month);
  if (!r.ok) return r;
  const { view, contractor: c, workers, company } = r.data;
  const label = monthName(month);
  const head = (form: string, what: string): WCell[][] => [
    [title(`${form}: ${what}`)],
    [`Contractor: ${c.name}${c.address ? `, ${c.address}` : ""}`],
    [`Principal employer: ${company}`],
    [`Licence: ${c.licenceNumber ?? "not on record"}${c.licenceValidTo ? `, valid to ${c.licenceValidTo.toISOString().slice(0, 10)}` : ""}   Wage period: ${label}`],
    [],
  ];

  const inMonth = new Set(view.workers.map((w) => w.id));
  const roll = workers.filter((w) => inMonth.has(w.id) || w.status === "ACTIVE");
  const form13: WSheet = {
    name: "Form XIII Workmen",
    plainWidths: [6, 10, 26, 10, 24, 22, 26, 13, 13, 18],
    rows: [
      ...head("Form XIII", "Register of workmen employed by contractor"),
      ["S. No.", "Code", "Name", "Age / Sex", "Father's name", "Nature of employment", "Site", "Date of start", "Date of leaving", "UAN / ESIC IP"].map(bold),
      ...roll.map((w, i) => [
        i + 1,
        w.code,
        w.fullName,
        [age(w.dateOfBirth, `${month}-01`), sex(w.gender)].filter(Boolean).join(" / "),
        w.fatherName ?? "",
        [SKILL_LABEL[w.skill], w.trade].filter(Boolean).join(", "),
        w.projectName ?? "",
        w.startDate,
        w.endDate ?? "",
        [w.uan, w.esicIp].filter(Boolean).join(" / "),
      ]),
    ],
  };

  const n = view.daysInMonth;
  const form16: WSheet = {
    name: "Form XVI Muster roll",
    plainWidths: [6, 10, 24, ...Array(n).fill(4), 8, 8],
    rows: [
      ...head("Form XVI", "Muster roll"),
      ["S. No.", "Code", "Name", ...Array.from({ length: n }, (_, i) => String(i + 1)), "Days", "OT hrs"].map(bold),
      ...view.workers.map((w, i) => {
        const row = view.rows.find((x) => x.workerId === w.id);
        return [i + 1, w.code, w.name, ...w.days.map((d) => d || ""), row?.daysWorked ?? 0, w.otHours || ""];
      }),
      [],
      ["P present, H half day, A absent, W weekly off."],
    ],
  };

  const t = view.totals;
  const form17: WSheet = {
    name: "Form XVII Wages",
    plainWidths: [6, 10, 24, 18, 8, 10, 12, 8, 11, 12, 10, 10, 12, 10, 10, 12],
    rows: [
      ...head("Form XVII", "Register of wages"),
      ["S. No.", "Code", "Name", "Designation", "Days", "Daily rate", "Basic wages", "OT hrs", "OT pay", "Gross", "PF (worker)", "ESI (worker)", "Net paid", "PF (employer)", "ESI (employer)", "Notes"].map(bold),
      ...view.rows.map((x, i) => {
        const w = view.workers.find((v) => v.id === x.workerId);
        return [i + 1, x.code, x.name, w ? [SKILL_LABEL[w.skill], w.trade].filter(Boolean).join(", ") : "", x.daysWorked, x.dailyWage, x.wages, x.otHours || "", x.otPay, x.gross, x.pfEmployee, x.esiEmployee, x.net, x.pfEmployer, x.esiEmployer, x.notes.join("; ")];
      }),
      [bold(""), bold(""), bold("Total"), bold(""), bold(t.daysWorked), bold(""), bold(t.wages), bold(""), bold(t.otPay), bold(t.gross), bold(t.pfEmployee), bold(t.esiEmployee), bold(t.net), bold(t.pfEmployer), bold(t.esiEmployer), bold("")],
      [],
      [`Wages paid on: ${view.sheet?.wagesPaidOn ?? "not recorded"}   PF challan: ${view.sheet?.pfChallanRef ?? "—"}   ESI challan: ${view.sheet?.esiChallanRef ?? "—"}`],
      [view.sheet?.status === "VERIFIED" ? `Verified by ${view.sheet.verifiedBy ?? "HR"} on ${view.sheet.verifiedAt?.slice(0, 10) ?? ""}` : "Not verified yet (draft figures)."],
    ],
  };

  const checks: WSheet = {
    name: "Checks",
    plainWidths: [12, 90],
    rows: [[title(`Principal employer's checks, ${label}`)], [], ["Status", "Check"].map(bold), ...view.checks.map((x) => [x.tone === "ok" ? "OK" : x.tone === "warning" ? "To do" : "Problem", x.text])],
  };

  const file = writeWorkbook({ sheets: [form13, form16, form17, checks], title: `${c.name} ${label}` });
  const safe = c.name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "contractor";
  return { ok: true, data: { file, name: `contract-labour-${safe}-${month}.xlsx` } };
}
