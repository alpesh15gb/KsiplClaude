// Per-employee payroll numbers for a locked month: sticky name column, right-aligned tabular numbers, totals row.
import Link from "next/link";
import type { SummaryRow } from "@/lib/services/attendance/periods";
import { cn } from "@/lib/utils";
import { fmtDays, fmtHm } from "./format";

type Col = { key: string; label: string; title?: string; get: (r: SummaryRow) => number; fmt?: (n: number) => string; strong?: boolean; tone?: "danger" | "warning"; noTotal?: boolean };

const COLS: Col[] = [
  { key: "days", label: "Days", title: "Days in the month", get: (r) => r.daysInPeriod, noTotal: true },
  { key: "worked", label: "Worked", title: "Days worked", get: (r) => r.daysWorked },
  { key: "payable", label: "Payable", title: "Payable days before late marks", get: (r) => r.payableDays },
  { key: "lop", label: "LOP", title: "Loss of pay days before late marks", get: (r) => r.lopDays, tone: "danger" },
  { key: "late", label: "Late marks", get: (r) => r.lateCount, tone: "warning" },
  { key: "lateded", label: "Late cut", title: "Days cut for late marks", get: (r) => r.lateDeductionDays, tone: "danger" },
  { key: "net", label: "Net payable", title: "Payable days after late marks: what payroll pays", get: (r) => r.netPayableDays, strong: true },
  { key: "netlop", label: "Net LOP", title: "LOP days including late-mark cuts", get: (r) => r.netLopDays, strong: true, tone: "danger" },
  { key: "ot", label: "Overtime", title: "Overtime on working days and off days", get: (r) => r.otWorkingMinutes + r.otOffDayMinutes, fmt: fmtHm },
  { key: "comp", label: "Comp-off", title: "Comp-off days earned", get: (r) => r.compOffDays },
];

export function SummaryTable({ rows }: { rows: SummaryRow[] }) {
  const totals = COLS.map((c) => rows.reduce((s, r) => s + c.get(r), 0));
  const stickyCell = "sticky left-0 z-[1] bg-surface shadow-[1px_0_0_var(--color-border)]";
  return (
    <div className="max-h-[70vh] overflow-auto">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th scope="col" className={cn(stickyCell, "top-0 z-[3] h-11 min-w-44 border-b border-border bg-subtle px-4 text-left text-[13px] font-medium text-fg-muted")}>
              Employee
            </th>
            {COLS.map((c) => (
              <th key={c.key} scope="col" title={c.title} className="sticky top-0 z-[2] h-11 border-b border-border bg-subtle px-3 text-right text-[13px] font-medium whitespace-nowrap text-fg-muted">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.employee.id} className="group">
              <th scope="row" className={cn(stickyCell, "border-b border-border px-4 py-2.5 text-left font-normal group-hover:bg-subtle")}>
                <Link href={`/people/${r.employee.id}`} className="block max-w-56 truncate font-medium hover:text-primary">{r.employee.fullName}</Link>
                <span className="block max-w-56 truncate text-xs text-fg-muted">
                  {[r.employee.code, r.employee.department ?? r.employee.branch].filter(Boolean).join(" · ")}
                </span>
              </th>
              {COLS.map((c) => {
                const v = c.get(r);
                return (
                  <td
                    key={c.key}
                    className={cn(
                      "tnum border-b border-border px-3 py-2.5 text-right whitespace-nowrap group-hover:bg-subtle",
                      c.strong && "font-semibold",
                      v === 0 ? "text-fg-muted/60" : c.tone === "danger" ? "text-danger" : c.tone === "warning" ? "text-warning" : "text-fg",
                    )}
                  >
                    {(c.fmt ?? fmtDays)(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={cn(stickyCell, "bottom-0 z-[2] border-t-2 border-border bg-subtle px-4 py-3 text-left font-semibold")}>
              Total <span className="font-normal text-fg-muted">· {rows.length.toLocaleString("en-IN")} {rows.length === 1 ? "person" : "people"}</span>
            </th>
            {COLS.map((c, i) => (
              <td key={c.key} className="tnum sticky bottom-0 border-t-2 border-border bg-subtle px-3 py-3 text-right font-semibold whitespace-nowrap">
                {c.noTotal ? "" : (c.fmt ?? fmtDays)(totals[i])}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
