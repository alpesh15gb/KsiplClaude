// Payroll: the full and final settlement statement as a one-page A4 PDF.
import "server-only";
import { amountInWords } from "@/lib/payroll/engine/reports/words";
import { H, INK, LINE, M, MARIGOLD, MARIGOLD_SOFT, MUTED, Page, TEAL, TEAL_SOFT, W, WHITE, dmy, money, writePdf } from "./pdf";
import type { SettlementView } from "./settlement";

type Data = SettlementView & { company: string; reasonLabel: string };

export function settlementPdf(d: Data): Uint8Array {
  const s = d.statement!;
  const e = d.employee;
  const pg = new Page();
  pg.rect(0, 0, W, 76, TEAL);
  pg.text(d.company || "Full and final settlement", M, 34, { size: 15, bold: true, color: WHITE, maxWidth: 340 });
  pg.text("FULL AND FINAL SETTLEMENT", W - M, 32, { size: 9, bold: true, color: MARIGOLD, align: "right" });
  pg.text(d.settlement?.statusLabel ?? "Draft, not prepared", W - M, 52, { size: 9, color: [0.85, 0.95, 0.95], align: "right" });

  let y = 100;
  const left: [string, string | undefined][] = [
    ["Name", e.name], ["Employee code", e.code], ["Designation", e.designation], ["Department", e.department], ["Location", e.branch],
  ];
  const right: [string, string | undefined][] = [
    ["Date of joining", dmy(e.dateOfJoining)], ["Last working day", dmy(e.lastWorkingDay)], ["Reason", d.reasonLabel],
    ["Service", `${s.gratuity.years} years ${s.gratuity.months} months`], ["Notice period", e.noticeDays != null ? `${e.noticeDays} days` : "-"],
  ];
  const colW = (W - 2 * M) / 2;
  left.forEach(([k, v], i) => {
    pg.text(k, M, y + i * 15, { size: 8, color: MUTED });
    pg.text(v || "-", M + 88, y + i * 15, { size: 9, bold: k === "Name", maxWidth: colW - 96 });
  });
  right.forEach(([k, v], i) => {
    pg.text(k, M + colW + 8, y + i * 15, { size: 8, color: MUTED });
    pg.text(v || "-", M + colW + 100, y + i * 15, { size: 9, maxWidth: colW - 104 });
  });
  y += 5 * 15 + 12;

  const table = (title: string, rows: { label: string; amount: number; hint?: string }[], total: number, totalLabel: string) => {
    pg.rect(M, y, W - 2 * M, 20, TEAL_SOFT);
    pg.text(title, M + 8, y + 13.5, { size: 9, bold: true, color: TEAL });
    pg.text("Rs.", W - M - 8, y + 13.5, { size: 8, bold: true, color: TEAL, align: "right" });
    y += 20;
    if (!rows.length) {
      y += 15;
      pg.text("None", M + 8, y - 4, { size: 8.5, color: MUTED });
    }
    for (const r of rows) {
      y += 15;
      pg.text(r.label, M + 8, y - 4, { size: 8.5, maxWidth: 250 });
      if (r.hint) pg.text(r.hint, M + 270, y - 4, { size: 8, color: MUTED, maxWidth: 160 });
      pg.text(money(r.amount), W - M - 8, y - 4, { size: 8.5, align: "right" });
    }
    y += 6;
    pg.line(M, y, W - M);
    y += 13;
    pg.text(totalLabel, M + 8, y, { size: 9, bold: true });
    pg.text(money(total), W - M - 8, y, { size: 9, bold: true, align: "right" });
    y += 16;
  };
  table("Payable", s.payables, s.totalPayable, "Total payable");
  table("Recoveries and deductions", s.deductions, s.totalDeductions, "Total recoveries");

  pg.rect(M, y, W - 2 * M, 52, MARIGOLD_SOFT);
  pg.rect(M, y, 4, 52, MARIGOLD);
  pg.text("Net settlement", M + 16, y + 20, { size: 9, color: MUTED });
  pg.text(`Rs. ${money(s.net)}`, M + 16, y + 40, { size: 18, bold: true });
  pg.text(amountInWords(s.net), W - M - 12, y + 30, { size: 8.5, color: MUTED, align: "right", maxWidth: 300 });
  y += 68;

  const facts: string[] = [
    d.facts.finalMonth.note,
    `Wages and leave encashment due by ${dmy(s.dueDates.wages)}${s.dueDates.leaveEncashment !== s.dueDates.wages ? ` (leave encashment by ${dmy(s.dueDates.leaveEncashment)})` : ""}; gratuity by ${dmy(s.dueDates.gratuity)}.`,
    ...s.notes,
  ];
  if (d.settlement?.paidOn) facts.push(`Paid on ${dmy(d.settlement.paidOn)}, reference ${d.settlement.paymentRef ?? "-"}.`);
  pg.text("Notes", M, y, { size: 8.5, bold: true, color: TEAL });
  y += 14;
  for (const f of facts) {
    pg.text(`- ${f}`, M, y, { size: 8, color: INK, maxWidth: W - 2 * M });
    y += 12;
  }

  const sy = H - 120;
  const sw = (W - 2 * M - 40) / 3;
  [["Prepared by", d.settlement?.preparedBy], ["Approved by", d.settlement?.approvedBy], ["Received by (employee)", undefined]].forEach(([k, v], i) => {
    const x = M + i * (sw + 20);
    if (v) pg.text(v, x, sy - 6, { size: 9, maxWidth: sw });
    pg.line(x, sy, x + sw, LINE, 0.8);
    pg.text(k ?? "", x, sy + 12, { size: 8, color: MUTED });
  });
  pg.line(M, H - 54, W - M);
  pg.text("I have received the amount above in full and final settlement of all my dues, subject to the notes above.", M, H - 40, { size: 7.5, color: MUTED, maxWidth: W - 2 * M });
  return writePdf(pg.ops.join("\n"), `Full and final settlement ${e.code}`);
}
