import { notFound } from "next/navigation";
import { AlertTriangle, CreditCard, Landmark, ShieldCheck } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { BackLink, Figure, KeyValues, rupees } from "@/components/payroll/ui";
import { ActionButton, FormSheet } from "@/components/payroll/client";
import { getEmployeePay } from "@/lib/services/payroll/salary";
import { currentMonth, addMonths } from "@/lib/services/payroll/common";
import { formatDate } from "@/lib/utils";
import { SalaryForm } from "./_components/salary-form";
import { closeLoanAction, createLoanAction, withdrawRevisionAction } from "../../actions";

export const metadata = { title: "Employee pay" };

const PF_TEXT: Record<string, string> = {
  CEILING: "12% on wages up to ₹25,000",
  FULL_WAGES: "Full wages, both shares",
  FULL_WAGES_EMPLOYEE_ONLY: "Full wages, employer up to ₹25,000",
  EXCLUDED: "Excluded (not a member)",
  NOT_APPLICABLE: "Not applicable",
};

export default async function EmployeePayPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission(["payroll.view", "payroll.approve"]);
  const { id } = await params;
  const res = await getEmployeePay(ctx, id);
  if (!res.ok) {
    if (res.status === 404) notFound();
    return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  }
  const { employee: e, versions, loans, templates, canEdit, approvalPct } = res.data;
  const now = versions.find((v) => v.inForce) ?? null;
  const pending = versions.find((v) => v.status === "PENDING_APPROVAL");
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={<BackLink href="/payroll/employees" label="Employee pay" />}
        title={e.name}
        description={[e.code, e.designation, e.department, e.branch].filter(Boolean).join(" · ")}
        actions={canEdit && !pending ? <SalaryForm employeeId={e.id} name={e.name.split(" ")[0]} templates={templates} current={now ? { templateId: templates.find((t) => t.name === now.templateName)?.id ?? null, annualCtc: now.annualCtc } : null} approvalPct={approvalPct} /> : undefined}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          {now ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              <Figure label="Annual CTC" value={rupees(now.annualCtc)} tone="primary" hint={now.templateName ?? undefined} />
              <Figure label="Gross a month" value={rupees(now.monthlyGross)} hint={`from ${formatDate(now.effectiveFrom)}`} />
              <Figure label="Last change" value={now.changePct != null ? `${now.changePct >= 0 ? "+" : ""}${now.changePct.toFixed(1)}%` : "—"} hint={now.revisionLabel} tone="accent" />
            </div>
          ) : (
            <Card><EmptyState icon={AlertTriangle} title="No salary set yet. They're left out of payroll until one is." /></Card>
          )}
          {pending && (
            <Card className="border-[color-mix(in_srgb,var(--accent-500)_50%,transparent)]">
              <CardHeader title="Waiting for the MD" description={`${pending.revisionLabel} to ${rupees(pending.annualCtc)} a year from ${formatDate(pending.effectiveFrom)}${pending.changePct != null ? `, ${pending.changePct >= 0 ? "up" : "down"} ${Math.abs(pending.changePct).toFixed(1)}%` : ""}`}
                action={canEdit ? <ActionButton variant="ghost" size="sm" label="Withdraw" action={async () => { "use server"; return withdrawRevisionAction(pending.id); }} confirm={{ title: "Withdraw this revision?", description: "The approval request is cancelled and the current salary stays.", confirmLabel: "Withdraw" }} /> : undefined} />
              {pending.reason && <CardBody><p className="text-sm">“{pending.reason}”</p></CardBody>}
            </Card>
          )}
          {now && (
            <Card>
              <CardHeader title="Monthly breakdown" />
              <CardBody>
                <KeyValues items={[...now.lines.map((l) => ({ label: l.name, value: rupees(l.monthly) })), { label: "Gross a month", value: rupees(now.monthlyGross), strong: true }]} />
              </CardBody>
            </Card>
          )}
          <Card>
            <CardHeader title="Salary history" />
            <CardBody>
              <ol className="relative flex flex-col gap-4 border-l border-border pl-4">
                {versions.map((v) => (
                  <li key={v.id} className="text-sm">
                    <span className={`absolute -left-[5px] mt-1.5 size-2.5 rounded-full ${v.inForce ? "bg-primary" : v.status === "PENDING_APPROVAL" ? "bg-accent" : "bg-border"}`} aria-hidden />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium tnum">{rupees(v.annualCtc)} a year</span>
                      {v.inForce && <StatusPill tone="success">Now</StatusPill>}
                      {v.status === "PENDING_APPROVAL" && <StatusPill tone="warning">With the MD</StatusPill>}
                      {v.status === "REJECTED" && <StatusPill tone="danger">Not approved</StatusPill>}
                    </div>
                    <p className="text-xs text-fg-muted">
                      {v.revisionLabel} from {formatDate(v.effectiveFrom)}{v.changePct != null ? ` · ${v.changePct >= 0 ? "+" : ""}${v.changePct.toFixed(1)}%` : ""}{v.templateName ? ` · ${v.templateName}` : ""}
                    </p>
                    {v.reason && <p className="mt-0.5 text-xs">{v.reason}</p>}
                  </li>
                ))}
                {versions.length === 0 && <li className="text-sm text-fg-muted">No salary history yet.</li>}
              </ol>
            </CardBody>
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Statutory" />
            <CardBody>
              <KeyValues
                items={[
                  { label: "Work state", value: e.state },
                  { label: "PF", value: PF_TEXT[e.pfOption] ?? e.pfOption },
                  { label: "ESI", value: e.esi },
                  { label: "PAN", value: e.panOnFile ? <span className="inline-flex items-center gap-1 text-success"><ShieldCheck className="size-4" aria-hidden /> On file</span> : <StatusPill tone="danger">Missing</StatusPill> },
                  { label: "Bank account", value: e.bankOnFile ? <span className="inline-flex items-center gap-1 text-success"><Landmark className="size-4" aria-hidden /> On file</span> : <StatusPill tone="danger">Missing</StatusPill> },
                  ...(e.doj ? [{ label: "Joined", value: formatDate(e.doj) }] : []),
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader
              title="Loans and advances"
              action={
                canEdit ? (
                  <FormSheet
                    title="New loan or advance"
                    description="The monthly amount is recovered in each payroll until it's paid back."
                    trigger={<Button variant="secondary" size="sm"><CreditCard aria-hidden /> Add</Button>}
                    submitLabel="Add"
                    initial={{ kind: "ADVANCE", startMonth: addMonths(currentMonth(), 1) }}
                    fields={[
                      { name: "kind", label: "Type", type: "select", options: [{ value: "ADVANCE", label: "Salary advance" }, { value: "LOAN", label: "Loan" }] },
                      { name: "principal", label: "Amount (₹)", type: "number", required: true },
                      { name: "emi", label: "Recover each month (₹)", type: "number", required: true },
                      { name: "startMonth", label: "First recovery month", type: "month", required: true },
                      { name: "note", label: "Note", type: "textarea" },
                    ]}
                    action={async (v) => {
                      "use server";
                      return createLoanAction({ employeeId: e.id, ...v, note: v.note || null });
                    }}
                  />
                ) : undefined
              }
            />
            <CardBody>
              {loans.length === 0 ? (
                <p className="text-sm text-fg-muted">None.</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {loans.map((l) => {
                    const paid = l.principal - l.balance;
                    return (
                      <li key={l.id} className="text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{l.kind === "LOAN" ? "Loan" : "Advance"} of {rupees(l.principal)}</span>
                          {l.status === "CLOSED" ? <StatusPill tone="neutral">Closed</StatusPill> : canEdit && <ActionButton variant="ghost" size="sm" label="Close" action={async () => { "use server"; return closeLoanAction(l.id); }} confirm={{ title: "Close this loan?", description: `No more recoveries from payroll. ${rupees(l.balance)} is still outstanding.`, confirmLabel: "Close loan" }} />}
                        </div>
                        <div className="mt-1.5 h-1.5 rounded-full bg-subtle"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${Math.min(100, (paid / l.principal) * 100)}%` }} /></div>
                        <p className="mt-1 text-xs text-fg-muted">{rupees(l.emi)} a month from {l.startMonth} · {rupees(l.balance)} left</p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
