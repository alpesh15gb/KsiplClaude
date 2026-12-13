// The payslip, laid out for a 360 px phone first and widening to two columns on desktop.
import * as React from "react";
import type { PayslipData, PayslipLine } from "@/lib/payroll/engine/reports/payslip";
import { rupees } from "./ui";
import { formatDate } from "@/lib/utils";

function Lines({ title, lines, total, totalLabel, negative }: { title: string; lines: PayslipLine[]; total?: number; totalLabel?: string; negative?: boolean }) {
  if (!lines.length && total == null) return null;
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">{title}</h3>
      <ul className="divide-y divide-border">
        {lines.map((l) => (
          <li key={`${l.code}${l.arrearsForMonth ?? ""}`} className="flex items-start justify-between gap-3 py-2 text-sm">
            <span className="min-w-0">
              {l.label}
              {l.isArrears && <span className="ml-1 text-xs text-fg-muted">(arrears{l.arrearsForMonth ? ` for ${l.arrearsForMonth}` : ""})</span>}
              {l.rate != null && l.rate !== l.amount && !l.isArrears && <span className="block text-xs text-fg-muted">Full month {rupees(l.rate, true)}</span>}
              {l.carriedForward ? <span className="block text-xs text-warning">{rupees(l.carriedForward, true)} moves to next month</span> : null}
            </span>
            <span className="shrink-0 tnum">{negative ? "-" : ""}{rupees(l.amount, true)}</span>
          </li>
        ))}
        {total != null && (
          <li className="flex justify-between py-2 text-sm font-semibold">
            <span>{totalLabel}</span>
            <span className="tnum">{negative ? "-" : ""}{rupees(total, true)}</span>
          </li>
        )}
      </ul>
    </section>
  );
}

export function PayslipView({ data: d, held }: { data: PayslipData; held?: boolean }) {
  const e = d.employee;
  const a = d.attendance;
  return (
    <article className="overflow-hidden rounded-[16px] border border-border bg-surface" aria-label={`Payslip for ${d.monthLabel}`}>
      <header className="bg-navy px-4 py-4 text-white sm:px-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{d.header.name}</p>
            {d.header.address && <p className="truncate text-xs opacity-80">{d.header.address}</p>}
          </div>
          <p className="shrink-0 text-right text-xs opacity-90">Payslip<br /><span className="text-sm font-semibold opacity-100">{d.monthLabel}</span></p>
        </div>
      </header>
      <div className="flex flex-col gap-5 p-4 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-lg font-semibold">{e.name}</p>
            <p className="text-sm text-fg-muted">{[e.code, e.designation, e.department].filter(Boolean).join(" · ")}</p>
            <p className="text-xs text-fg-muted">{[e.branch ?? e.location, e.state].filter(Boolean).join(", ")}</p>
          </div>
          <div className="rounded-[10px] border-l-4 border-accent bg-[color-mix(in_srgb,var(--accent-500)_12%,var(--color-surface))] px-4 py-3 sm:min-w-56 sm:text-right">
            <p className="text-xs text-fg-muted">Net pay{held ? " (payment on hold)" : ""}</p>
            <p className="text-[28px] leading-9 font-semibold tnum">{rupees(d.totals.netPay, true)}</p>
            <p className="text-xs text-fg-muted">{d.totals.netPayInWords}</p>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-[10px] bg-subtle p-3 text-xs sm:grid-cols-4">
          <div><dt className="text-fg-muted">Paid days</dt><dd className="font-semibold tnum">{a.payableDays} of {a.periodDays}</dd></div>
          <div><dt className="text-fg-muted">Leave without pay</dt><dd className="font-semibold tnum">{a.lopDays}</dd></div>
          {d.payDate && <div><dt className="text-fg-muted">Pay date</dt><dd className="font-semibold">{formatDate(d.payDate)}</dd></div>}
          <div><dt className="text-fg-muted">Tax regime</dt><dd className="font-semibold">{e.taxRegime === "old" ? "Old" : "New"}</dd></div>
          {e.uan && <div><dt className="text-fg-muted">UAN</dt><dd className="font-semibold tnum">{e.uan}</dd></div>}
          {e.esicIp && <div><dt className="text-fg-muted">ESI number</dt><dd className="font-semibold tnum">{e.esicIp}</dd></div>}
          {e.pan && <div><dt className="text-fg-muted">PAN</dt><dd className="font-semibold">{e.pan}</dd></div>}
          {e.bankAccountMasked && <div><dt className="text-fg-muted">Bank</dt><dd className="font-semibold">{[e.bankName, e.bankAccountMasked].filter(Boolean).join(" ")}</dd></div>}
          {a.overtimeHours > 0 && <div><dt className="text-fg-muted">Overtime</dt><dd className="font-semibold tnum">{a.overtimeHours} h</dd></div>}
        </dl>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Lines title="Earnings" lines={d.earnings} total={d.totals.grossEarnings} totalLabel="Gross pay" />
          <Lines title="Deductions" lines={d.deductions} total={d.totals.totalDeductions} totalLabel="Total deductions" negative />
        </div>
        {d.memo.length > 0 && <Lines title="Paid outside gross" lines={d.memo} />}

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          {d.employerContributions && (
            <section>
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">Paid by the company for you</h3>
              <ul className="divide-y divide-border text-sm">
                {d.employerContributions.lines.map((l) => (
                  <li key={l.code} className="flex justify-between py-2"><span>{l.label}</span><span className="tnum">{rupees(l.amount, true)}</span></li>
                ))}
                <li className="flex justify-between py-2 font-semibold"><span>Cost to company this month</span><span className="tnum">{rupees(d.employerContributions.employerCostMonthly, true)}</span></li>
              </ul>
            </section>
          )}
          {d.tax && (
            <section>
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">Income tax this year</h3>
              <ul className="divide-y divide-border text-sm">
                <li className="flex justify-between py-2"><span>Projected taxable income</span><span className="tnum">{rupees(d.tax.annualTaxableIncome)}</span></li>
                <li className="flex justify-between py-2"><span>Tax for the year</span><span className="tnum">{rupees(d.tax.annualTax)}</span></li>
                {d.tax.tdsDeductedYtd != null && <li className="flex justify-between py-2"><span>Deducted so far</span><span className="tnum">{rupees(d.tax.tdsDeductedYtd)}</span></li>}
                {d.tax.remainingTax != null && <li className="flex justify-between py-2 font-semibold"><span>Still to deduct</span><span className="tnum">{rupees(d.tax.remainingTax)}</span></li>}
              </ul>
            </section>
          )}
        </div>

        {(d.ytd || d.loans?.length) && (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            {d.ytd && (
              <section>
                <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">This year so far</h3>
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  {([["Gross", d.ytd.gross], ["Net pay", d.ytd.netPay], ["PF", d.ytd.pf], ["Income tax", d.ytd.tds], ...(d.ytd.esi ? [["ESI", d.ytd.esi] as [string, number]] : []), ["Professional tax", d.ytd.pt]] as [string, number][]).map(([k, v]) => (
                    <div key={k} className="rounded-lg bg-subtle px-3 py-2"><dt className="text-xs text-fg-muted">{k}</dt><dd className="font-semibold tnum">{rupees(v)}</dd></div>
                  ))}
                </dl>
              </section>
            )}
            {!!d.loans?.length && (
              <section>
                <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">Loans and advances</h3>
                <ul className="divide-y divide-border text-sm">
                  {d.loans.map((l, i) => (
                    <li key={i} className="flex justify-between py-2"><span>{l.type}{l.emi ? ` (${rupees(l.emi)} a month)` : ""}</span><span className="tnum">{rupees(l.outstanding)} left</span></li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
        {d.note && <p className="rounded-lg bg-subtle px-3 py-2 text-sm">{d.note}</p>}
        <footer className="border-t border-border pt-3 text-[11px] leading-4 text-fg-muted">
          {d.footer}
          <span className="block">{d.formV.form} under {d.formV.rule}</span>
        </footer>
      </div>
    </article>
  );
}
