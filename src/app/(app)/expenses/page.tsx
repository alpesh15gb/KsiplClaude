import { AlertTriangle, Check, Download, FileText, HandCoins, Plus, Receipt, Undo2, X } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { rupees } from "@/components/payroll/ui";
import { ActionButton, FormSheet } from "@/components/payroll/client";
import { ClaimSheet } from "@/components/expenses/claim-sheet";
import { EXPENSES_MANAGE, EXPENSES_SELF, EXPENSES_TEAM, EXPENSES_VIEW } from "@/lib/modules/expenses";
import {
  ADVANCE_KIND_LABEL,
  ADVANCE_STATUS_LABEL,
  CATEGORIES,
  CATEGORY_LABEL,
  CLAIM_STATUS_LABEL,
  expenseOverview,
  todayIST,
  type AdvanceItem,
  type ClaimItem,
} from "@/lib/services/expenses";
import { currentMonth, monthLabel } from "@/lib/services/payroll/common";
import { formatDate } from "@/lib/utils";
import {
  claimPaidOutsideAction,
  claimsToPayrollAction,
  closeSiteCashAction,
  decideAdvanceAction,
  decideClaimAction,
  payAdvanceAction,
  removeFromPayrollAction,
  requestAdvanceAction,
  withdrawClaimAction,
} from "./actions";

export const metadata = { title: "Expenses" };

const money = (p: bigint) => rupees(Number(p) / 100, true);
const CLAIM_TONE = { SUBMITTED: "warning", APPROVED: "info", REJECTED: "danger", PAID: "success" } as const;
const ADV_TONE = { REQUESTED: "warning", APPROVED: "info", REJECTED: "danger", PAID: "success", CLOSED: "neutral" } as const;
const sum = (xs: { amount: bigint }[]) => xs.reduce((t, x) => t + x.amount, BigInt(0));

export default async function ExpensesPage() {
  const ctx = await requirePermission([EXPENSES_MANAGE, EXPENSES_VIEW, EXPENSES_TEAM, EXPENSES_SELF]);
  const res = await expenseOverview(ctx);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const o = res.data;
  const a = o.access;
  const month = currentMonth();
  const monthOptions = [month, nextMonth(month)].map((m) => ({ value: m, label: monthLabel(m) }));
  const waiting = o.toDecideClaims.length + o.toDecideAdvances.length;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Expenses"
        description="Claim what you spend for work, ask for a salary advance or cash for a site, and see what's been paid."
        actions={
          <>
            {a.view && (
              <Button variant="secondary" size="sm" asChild>
                <a href={`/expenses/export?month=${month}`}><Download className="size-4" aria-hidden /> Excel</a>
              </Button>
            )}
            {a.self && (
              <FormSheet
                title="Ask for an advance"
                description="A salary advance is taken back from your salary in instalments. Site cash is money for a site that you account for with bills."
                trigger={<Button variant="secondary" size="sm"><HandCoins className="size-4" aria-hidden /> Ask for advance</Button>}
                submitLabel="Send request"
                fields={[
                  { name: "kind", label: "What you need", type: "select", options: [{ value: "SALARY_ADVANCE", label: "Salary advance" }, { value: "SITE_CASH", label: "Cash for a site" }], required: true },
                  { name: "amount", label: "Amount (₹)", type: "number", step: "0.01", required: true },
                  { name: "months", label: "Recover over how many months", type: "number", hint: "Salary advance only, 1 to 12" },
                  { name: "projectId", label: "Site", type: "select", options: [{ value: "", label: "Not for a site" }, ...o.sites], hint: "Needed for site cash" },
                  { name: "reason", label: "What it's for", type: "textarea", required: true },
                ]}
                initial={{ kind: "SALARY_ADVANCE", months: "1", projectId: "" }}
                action={async (v) => { "use server"; return requestAdvanceAction(v); }}
              />
            )}
            {a.self && (
              <ClaimSheet
                trigger={<Button size="sm"><Plus className="size-4" aria-hidden /> Claim expense</Button>}
                categories={CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))}
                sites={o.sites}
                siteCash={o.myOpenCash}
                today={todayIST()}
              />
            )}
          </>
        }
      />

      {waiting > 0 && (
        <Card>
          <CardHeader title={`Waiting for you (${waiting})`} description="Check the bill before you approve. Sending back needs a reason, which they see." />
          <ul className="divide-y divide-border">
            {o.toDecideClaims.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-6">
                <ClaimText c={c} who />
                <div className="flex shrink-0 gap-1">
                  <ActionButton label="Approve" size="sm" icon={<Check className="size-4" aria-hidden />} action={async () => { "use server"; return decideClaimAction(c.id, true); }} />
                  <SendBack title="Send back this claim" action={async (v) => { "use server"; return decideClaimAction(c.id, false, v.reason); }} />
                </div>
              </li>
            ))}
            {o.toDecideAdvances.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-6">
                <AdvanceText r={r} who />
                <div className="flex shrink-0 gap-1">
                  <ActionButton label="Approve" size="sm" icon={<Check className="size-4" aria-hidden />} action={async () => { "use server"; return decideAdvanceAction(r.id, true); }} />
                  <SendBack title="Send back this request" action={async (v) => { "use server"; return decideAdvanceAction(r.id, false, v.reason); }} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {a.view && (
        <Card>
          <CardHeader
            title={`Approved claims to pay${o.toPay.length ? `: ${money(sum(o.toPay))}` : ""}`}
            description="Pay them with salary as a reimbursement, which is not taxed, or mark them paid by accounts."
            action={a.payroll && o.toPay.length ? (
              <FormSheet
                title="Add claims to payroll"
                description={`All ${o.toPay.length} approved claims go into the month's payroll as reimbursements. People not on that payroll are left out.`}
                trigger={<Button size="sm">Add to payroll</Button>}
                submitLabel="Add to payroll"
                fields={[{ name: "month", label: "Payroll month", type: "select", options: monthOptions, required: true }]}
                initial={{ month }}
                action={async (v) => { "use server"; return claimsToPayrollAction(v.month ?? ""); }}
              />
            ) : undefined}
          />
          {o.toPay.length === 0 && o.inPayroll.length === 0 ? (
            <CardBody><EmptyState compact icon={HandCoins} title="Nothing approved is waiting to be paid." /></CardBody>
          ) : (
            <ul className="divide-y divide-border">
              {o.toPay.map((c) => (
                <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-6">
                  <ClaimText c={c} who />
                  {a.manage && (
                    <FormSheet
                      title="Paid by accounts"
                      description={`${c.employee}, ${money(c.amount)}. Use this when the claim was paid outside payroll.`}
                      trigger={<Button size="sm" variant="ghost">Paid outside</Button>}
                      submitLabel="Mark paid"
                      fields={[{ name: "ref", label: "Payment reference", hint: "UTR, cheque or cash voucher number", required: true }]}
                      action={async (v) => { "use server"; return claimPaidOutsideAction(c.id, v.ref ?? ""); }}
                    />
                  )}
                </li>
              ))}
              {o.inPayroll.map((c) => (
                <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-6">
                  <ClaimText c={c} who />
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusPill tone="info">In {c.paidMonth ? monthLabel(c.paidMonth) : ""} payroll</StatusPill>
                    {a.payroll && <ActionButton label="Take out" size="sm" variant="ghost" icon={<Undo2 className="size-4" aria-hidden />} action={async () => { "use server"; return removeFromPayrollAction(c.id); }} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {a.view && (o.advancesToPay.length > 0 || o.openCash.length > 0) && (
        <Card>
          <CardHeader title="Advances and site cash" description="A salary advance starts coming back from the next month's salary once it's paid. Close site cash when the work is done or the bills are in." />
          <ul className="divide-y divide-border">
            {o.advancesToPay.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-6">
                <AdvanceText r={r} who />
                {a.manage && (r.kind === "SITE_CASH" || a.payroll) && (
                  <FormSheet
                    title={`Pay ${ADVANCE_KIND_LABEL[r.kind].toLowerCase()}`}
                    description={`${r.employee}, ${money(r.amount)}.${r.kind === "SALARY_ADVANCE" ? ` Recovered in ${r.months} instalment${r.months === 1 ? "" : "s"} from the next month's salary.` : ""}`}
                    trigger={<Button size="sm">Mark paid</Button>}
                    submitLabel="Mark paid"
                    fields={[
                      { name: "paidOn", label: "Paid on", type: "date", required: true },
                      { name: "ref", label: "Payment reference", hint: "UTR, cheque or cash voucher number", required: true },
                    ]}
                    initial={{ paidOn: todayIST() }}
                    action={async (v) => { "use server"; return payAdvanceAction(r.id, { paidOn: v.paidOn, ref: v.ref }); }}
                  />
                )}
              </li>
            ))}
            {o.openCash.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-6">
                <AdvanceText r={r} who />
                {a.manage && (
                  <FormSheet
                    title="Close site cash"
                    description={r.balance ? closeText(r) : undefined}
                    trigger={<Button size="sm" variant="secondary">Close</Button>}
                    submitLabel="Close site cash"
                    fields={[
                      { name: "how", label: "Settle the difference", type: "select", options: [{ value: "PAYROLL", label: "Through salary" }, { value: "CASH", label: "In cash or by bank" }], required: true },
                      { name: "month", label: "Payroll month", type: "select", options: monthOptions, hint: "When settling through salary" },
                      { name: "ref", label: "Receipt or payment reference", hint: "When settling in cash or by bank" },
                    ]}
                    initial={{ how: "PAYROLL", month }}
                    action={async (v) => { "use server"; return closeSiteCashAction(r.id, v); }}
                  />
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {a.self && (
        <Card>
          <CardHeader title="My claims" />
          {o.myClaims.length === 0 ? (
            <EmptyState icon={Receipt} title="Claims you make show here, with where each one stands." />
          ) : (
            <ul className="divide-y divide-border">
              {o.myClaims.slice(0, 60).map((c) => (
                <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-6">
                  <ClaimText c={c} />
                  {c.status === "SUBMITTED" && (
                    <ActionButton label="Withdraw" size="sm" variant="ghost" icon={<X className="size-4" aria-hidden />}
                      confirm={{ title: "Withdraw this claim?", description: `${CATEGORY_LABEL[c.category]}, ${money(c.amount)} on ${formatDate(c.spentOn)}.`, confirmLabel: "Withdraw" }}
                      action={async () => { "use server"; return withdrawClaimAction(c.id); }} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {a.self && o.myAdvances.length > 0 && (
        <Card>
          <CardHeader title="My advances and site cash" />
          <ul className="divide-y divide-border">
            {o.myAdvances.map((r) => (
              <li key={r.id} className="px-4 py-3 sm:px-6"><AdvanceText r={r} /></li>
            ))}
          </ul>
        </Card>
      )}

      {a.view && o.recentPaid.length > 0 && (
        <Card>
          <CardHeader title="Recently paid" />
          <ul className="divide-y divide-border">
            {o.recentPaid.slice(0, 20).map((c) => (
              <li key={c.id} className="px-4 py-3 sm:px-6"><ClaimText c={c} who /></li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function nextMonth(m: string) {
  const [y, mm] = m.split("-").map(Number);
  return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, "0")}`;
}

function closeText(r: AdvanceItem) {
  const b = r.balance!;
  const left = b.left;
  const base = `${money(b.amount)} given, ${money(b.spent)} spent with approved bills.`;
  if (b.waiting > BigInt(0)) return `${base} Claims of ${money(b.waiting)} still wait for approval; decide them first.`;
  if (left === BigInt(0)) return `${base} Nothing to settle.`;
  return left > BigInt(0) ? `${base} ${money(left)} not spent comes back from them.` : `${base} ${money(-left)} overspent is paid to them.`;
}

function SendBack({ title, action }: { title: string; action: (v: Record<string, string>) => Promise<{ ok: boolean }> }) {
  return (
    <FormSheet
      title={title}
      trigger={<Button size="sm" variant="ghost">Send back</Button>}
      submitLabel="Send back"
      fields={[{ name: "reason", label: "Why", type: "textarea", required: true, hint: "They see this, so say what to fix" }]}
      action={action as never}
    />
  );
}

function ClaimText({ c, who }: { c: ClaimItem; who?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="font-medium">
        {who ? `${c.employee} · ` : ""}{money(c.amount)} <span className="font-normal text-fg-muted">for {CATEGORY_LABEL[c.category].toLowerCase()}</span>
      </p>
      <p className="text-sm text-fg-muted">{formatDate(c.spentOn)}{c.site ? ` · ${c.site}` : ""}{c.againstCash ? " · from site cash" : ""} · {c.description}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <StatusPill tone={CLAIM_TONE[c.status]}>{c.status === "PAID" && c.paidVia === "PAYROLL" && c.paidMonth ? `Paid with ${monthLabel(c.paidMonth)} salary` : c.status === "APPROVED" && c.inPayroll && c.paidMonth ? `In ${monthLabel(c.paidMonth)} salary` : CLAIM_STATUS_LABEL[c.status]}</StatusPill>
        {c.hasBill ? (
          <a href={`/expenses/bill/${c.id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><FileText className="size-3.5" aria-hidden /> Bill</a>
        ) : (
          <span className="text-xs text-fg-muted">No bill</span>
        )}
      </div>
      {c.status === "REJECTED" && c.rejectReason && <p className="mt-1 text-xs text-danger">{c.rejectReason}</p>}
    </div>
  );
}

function AdvanceText({ r, who }: { r: AdvanceItem; who?: boolean }) {
  const b = r.balance;
  return (
    <div className="min-w-0">
      <p className="font-medium">
        {who ? `${r.employee} · ` : ""}{ADVANCE_KIND_LABEL[r.kind]} of {money(r.amount)}{r.site ? <span className="font-normal text-fg-muted"> for {r.site}</span> : null}
      </p>
      <p className="text-sm text-fg-muted">
        {r.reason}
        {r.kind === "SALARY_ADVANCE" ? ` · ${r.months} instalment${r.months === 1 ? "" : "s"}` : ""}
        {r.paidOn ? ` · paid ${formatDate(r.paidOn)}` : ""}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <StatusPill tone={ADV_TONE[r.status]}>{ADVANCE_STATUS_LABEL[r.status]}</StatusPill>
        {b && <span className="text-xs text-fg-muted">{money(b.spent)} spent, {money(b.left)} left{b.waiting > BigInt(0) ? `, ${money(b.waiting)} waiting` : ""}</span>}
        {r.recovered != null && r.status === "PAID" && <span className="text-xs text-fg-muted">{money(r.recovered)} recovered so far</span>}
      </div>
      {r.status === "REJECTED" && r.rejectReason && <p className="mt-1 text-xs text-danger">{r.rejectReason}</p>}
    </div>
  );
}
