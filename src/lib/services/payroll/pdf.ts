// Payroll: a small, dependency-free A4 PDF writer for payslips (MODULES.md: no new npm packages).
// Uses the built-in Helvetica fonts with WinAnsi encoding, so "₹" is written as "Rs.".
import "server-only";
import type { PayslipData } from "@/lib/payroll/engine";

type RGB = [number, number, number];
export const TEAL: RGB = [0x0b / 255, 0x6e / 255, 0x73 / 255];
export const TEAL_SOFT: RGB = [0xe6 / 255, 0xf4 / 255, 0xf4 / 255];
export const MARIGOLD: RGB = [0xe9 / 255, 0xa2 / 255, 0x3b / 255];
export const MARIGOLD_SOFT: RGB = [0xfd / 255, 0xf3 / 255, 0xe2 / 255];
export const INK: RGB = [0.11, 0.13, 0.15];
export const MUTED: RGB = [0.42, 0.45, 0.48];
export const LINE: RGB = [0.86, 0.88, 0.9];
export const WHITE: RGB = [1, 1, 1];

export const W = 595.28;
export const H = 841.89;
export const M = 36;

// Helvetica widths (1/1000 em) for ASCII 32..126.
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HELVB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

function clean(s: string) {
  return s
    .replace(/₹\s?/g, "Rs. ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7e]/g, "?");
}
function textWidth(s: string, size: number, bold = false) {
  const t = bold ? HELVB : HELV;
  let w = 0;
  for (const ch of clean(s)) w += t[ch.charCodeAt(0) - 32] ?? 556;
  return (w * size) / 1000;
}
const esc = (s: string) => clean(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
const f = (n: number) => (Math.round(n * 100) / 100).toString();
const rgb = (c: RGB) => c.map((x) => f(x)).join(" ");

export class Page {
  ops: string[] = [];
  fill(c: RGB) { this.ops.push(`${rgb(c)} rg`); }
  stroke(c: RGB) { this.ops.push(`${rgb(c)} RG`); }
  rect(x: number, yTop: number, w: number, h: number, c: RGB) {
    this.fill(c);
    this.ops.push(`${f(x)} ${f(H - yTop - h)} ${f(w)} ${f(h)} re f`);
  }
  line(x1: number, y: number, x2: number, c: RGB = LINE, width = 0.6) {
    this.stroke(c);
    this.ops.push(`${f(width)} w ${f(x1)} ${f(H - y)} m ${f(x2)} ${f(H - y)} l S`);
  }
  text(s: string, x: number, yBase: number, o: { size?: number; bold?: boolean; color?: RGB; align?: "left" | "right" | "center"; maxWidth?: number } = {}) {
    const size = o.size ?? 9;
    let str = clean(s);
    if (o.maxWidth && textWidth(str, size, o.bold) > o.maxWidth) {
      while (str.length > 1 && textWidth(str + "...", size, o.bold) > o.maxWidth) str = str.slice(0, -1);
      str = str.trimEnd() + "...";
    }
    const w = textWidth(str, size, o.bold);
    const xx = o.align === "right" ? x - w : o.align === "center" ? x - w / 2 : x;
    this.fill(o.color ?? INK);
    this.ops.push(`BT /${o.bold ? "F2" : "F1"} ${f(size)} Tf ${f(xx)} ${f(H - yBase)} Td (${esc(str)}) Tj ET`);
  }
}

export const money = (n: number) => {
  const neg = n < 0;
  const [i, d] = Math.abs(n).toFixed(2).split(".");
  const last3 = i.slice(-3);
  const rest = i.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3 : last3;
  return `${neg ? "-" : ""}${grouped}.${d}`;
};
export const dmy = (iso?: string) => {
  if (!iso) return "-";
  const [y, m, d] = iso.slice(0, 10).split("-");
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1];
  return `${d} ${mon} ${y}`;
};

/** Renders one payslip as an A4 PDF and returns the file bytes. */
export function payslipPdf(p: PayslipData): Uint8Array {
  const pg = new Page();
  // Header band
  pg.rect(0, 0, W, 86, TEAL);
  pg.text(p.header.name || "Payslip", M, 34, { size: 16, bold: true, color: WHITE, maxWidth: 340 });
  if (p.header.address) pg.text(p.header.address, M, 50, { size: 8, color: [0.85, 0.95, 0.95], maxWidth: 360 });
  const codes = [p.header.pfCode && `PF ${p.header.pfCode}`, p.header.esiCode && `ESI ${p.header.esiCode}`, p.header.tan && `TAN ${p.header.tan}`].filter(Boolean).join("   ");
  if (codes) pg.text(codes, M, 64, { size: 7.5, color: [0.85, 0.95, 0.95], maxWidth: 360 });
  pg.text("PAYSLIP", W - M, 34, { size: 9, bold: true, color: MARIGOLD, align: "right" });
  pg.text(p.monthLabel, W - M, 54, { size: 14, bold: true, color: WHITE, align: "right" });
  if (p.payDate) pg.text(`Paid on ${dmy(p.payDate)}`, W - M, 68, { size: 8, color: [0.85, 0.95, 0.95], align: "right" });

  // Employee block
  let y = 108;
  const e = p.employee;
  const left: [string, string | undefined][] = [
    ["Name", e.name], ["Employee code", e.code], ["Designation", e.designation], ["Department", e.department], ["Location", [e.branch, e.state].filter(Boolean).join(", ")], ["Date of joining", dmy(e.dateOfJoining)],
  ];
  const right: [string, string | undefined][] = [
    ["PAN", e.pan], ["UAN", e.uan], ["ESI IP number", e.esicIp], ["Bank", [e.bankName, e.bankAccountMasked].filter(Boolean).join(" ")], ["Tax regime", e.taxRegime === "old" ? "Old regime" : "New regime"],
    ["Days paid", `${p.attendance.payableDays} of ${p.attendance.periodDays}${p.attendance.lopDays ? `  (LOP ${p.attendance.lopDays})` : ""}`],
  ];
  const colW = (W - 2 * M) / 2;
  left.forEach(([k, v], i) => {
    pg.text(k, M, y + i * 15, { size: 8, color: MUTED });
    pg.text(v || "-", M + 88, y + i * 15, { size: 9, bold: k === "Name", maxWidth: colW - 96 });
  });
  right.forEach(([k, v], i) => {
    pg.text(k, M + colW + 8, y + i * 15, { size: 8, color: MUTED });
    pg.text(v || "-", M + colW + 96, y + i * 15, { size: 9, maxWidth: colW - 100 });
  });
  y += 6 * 15 + 8;

  // Earnings and deductions side by side
  const gap = 14;
  const tw = (W - 2 * M - gap) / 2;
  const xs = [M, M + tw + gap];
  const heads = ["Earnings", "Deductions"];
  heads.forEach((h, i) => {
    pg.rect(xs[i], y, tw, 20, TEAL_SOFT);
    pg.text(h, xs[i] + 8, y + 13.5, { size: 9, bold: true, color: TEAL });
    pg.text("Rs.", xs[i] + tw - 8, y + 13.5, { size: 8, bold: true, color: TEAL, align: "right" });
  });
  y += 20;
  const rows = Math.max(p.earnings.length, p.deductions.length + (p.memo.length ? p.memo.length + 1 : 0), 1);
  const rowH = 15;
  for (let i = 0; i < rows; i++) {
    const yy = y + rowH * (i + 1) - 4;
    const er = p.earnings[i];
    if (er) {
      pg.text(er.label, xs[0] + 8, yy, { size: 8.5, maxWidth: tw - 90, color: er.isArrears ? MUTED : INK });
      pg.text(money(er.amount), xs[0] + tw - 8, yy, { size: 8.5, align: "right" });
    }
    const dr = p.deductions[i];
    if (dr) {
      pg.text(dr.label, xs[1] + 8, yy, { size: 8.5, maxWidth: tw - 90 });
      pg.text(money(dr.amount), xs[1] + tw - 8, yy, { size: 8.5, align: "right" });
    } else if (p.memo.length && i === p.deductions.length) {
      pg.text("Not part of gross", xs[1] + 8, yy, { size: 7.5, bold: true, color: MUTED });
    } else if (p.memo.length && i > p.deductions.length) {
      const mm = p.memo[i - p.deductions.length - 1];
      if (mm) {
        pg.text(mm.label, xs[1] + 8, yy, { size: 8.5, color: MUTED, maxWidth: tw - 90 });
        pg.text(money(mm.amount), xs[1] + tw - 8, yy, { size: 8.5, color: MUTED, align: "right" });
      }
    }
  }
  y += rows * rowH + 6;
  pg.line(M, y, W - M);
  y += 14;
  pg.text("Gross earnings", xs[0] + 8, y, { size: 9, bold: true });
  pg.text(money(p.totals.grossEarnings), xs[0] + tw - 8, y, { size: 9, bold: true, align: "right" });
  pg.text("Total deductions", xs[1] + 8, y, { size: 9, bold: true });
  pg.text(money(p.totals.totalDeductions), xs[1] + tw - 8, y, { size: 9, bold: true, align: "right" });
  y += 16;

  // Net pay box
  pg.rect(M, y, W - 2 * M, 52, MARIGOLD_SOFT);
  pg.rect(M, y, 4, 52, MARIGOLD);
  pg.text("Net pay", M + 16, y + 20, { size: 9, color: MUTED });
  pg.text(`Rs. ${money(p.totals.netPay)}`, M + 16, y + 40, { size: 18, bold: true });
  pg.text(p.totals.netPayInWords, W - M - 12, y + 30, { size: 8.5, color: MUTED, align: "right", maxWidth: 300 });
  y += 70;

  // Employer contributions, tax, YTD
  const blocks: { title: string; lines: [string, string][] }[] = [];
  if (p.employerContributions?.lines.length) {
    blocks.push({ title: "Paid by the company", lines: [...p.employerContributions.lines.map((l) => [l.label, money(l.amount)] as [string, string]), ["Cost to company (month)", money(p.employerContributions.employerCostMonthly)]] });
  }
  if (p.tax) {
    blocks.push({ title: "Income tax", lines: [["Projected annual income", money(p.tax.projectedAnnualGross)], ["Taxable income", money(p.tax.annualTaxableIncome)], ["Tax for the year", money(p.tax.annualTax)], ["TDS this month", money(p.tax.monthlyTds)]] });
  }
  if (p.ytd) {
    blocks.push({ title: "Year to date", lines: [["Gross", money(p.ytd.gross)], ["PF", money(p.ytd.pf)], ["TDS", money(p.ytd.tds)], ["Net pay", money(p.ytd.netPay)]] });
  }
  const bw = blocks.length ? (W - 2 * M - gap * (blocks.length - 1)) / blocks.length : 0;
  let maxLines = 0;
  blocks.forEach((b, i) => {
    const x = M + i * (bw + gap);
    pg.text(b.title, x, y, { size: 8.5, bold: true, color: TEAL });
    b.lines.forEach(([k, v], j) => {
      pg.text(k, x, y + 15 + j * 13, { size: 8, color: MUTED, maxWidth: bw - 70 });
      pg.text(v, x + bw, y + 15 + j * 13, { size: 8, align: "right" });
    });
    maxLines = Math.max(maxLines, b.lines.length);
  });
  y += 15 + maxLines * 13 + 10;

  if (p.loans?.length) {
    pg.text("Loans and advances", M, y, { size: 8.5, bold: true, color: TEAL });
    p.loans.forEach((l, j) => {
      pg.text(`${l.type}: EMI ${money(l.emi ?? 0)}, balance ${money(l.outstanding ?? 0)}`, M, y + 14 + j * 12, { size: 8, color: MUTED });
    });
    y += 14 + p.loans.length * 12 + 8;
  }
  if (p.note) {
    pg.text(p.note, M, y, { size: 8.5, bold: true, color: MARIGOLD });
    y += 14;
  }

  // Footer
  pg.line(M, H - 54, W - M);
  pg.text(p.footer || "This is a computer-generated payslip and does not need a signature.", M, H - 40, { size: 7.5, color: MUTED, maxWidth: W - 2 * M - 60 });
  pg.text(`Form V (${p.formV.rule})`, M, H - 28, { size: 7, color: MUTED, maxWidth: W - 2 * M - 60 });
  pg.text(`v${p.version}`, W - M, H - 40, { size: 7.5, color: MUTED, align: "right" });

  return writePdf(pg.ops.join("\n"), `Payslip ${p.monthLabel}`);
}

export function writePdf(content: string, title: string): Uint8Array {
  const objs: string[] = [];
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  objs.push(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
  objs.push(`<< /Title (${esc(title)}) /Producer (HRMS payroll) >>`);
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${objs.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}
