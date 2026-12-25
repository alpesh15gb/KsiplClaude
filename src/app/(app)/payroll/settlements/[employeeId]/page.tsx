import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, CheckCircle2, FileDown, Info } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { BackLink, Figure, KeyValues, rupees } from "@/components/payroll/ui";
import { ActionButton, FormSheet } from "@/components/payroll/client";
import { SettlementEditor, type EditorInputs } from "@/components/payroll/settlement-editor";
import { FNF_REASONS, FNF_REASON_LABEL, getSettlement } from "@/lib/services/payroll/settlement";
import { monthLabel } from "@/lib/services/payroll/common";
import { formatDate } from "@/lib/utils";
import { approveSettlementAction, cancelSettlementAction, paySettlementAction, saveSettlementAction } from "../../actions";

export const metadata = { title: "Final settlement" };

const TONE = { DRAFT: "info", APPROVED: "warning", PAID: "success", CANCELLED: "neutral" } as const;
const PAID_BY: Record<string, string> = { BANK_TRANSFER: "Bank transfer", CHEQUE: "Cheque", CASH: "Cash" };

export default async function SettlementPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const ctx = await requirePermission(["payroll.view", "payroll.approve"]);
  const { employeeId } = await params;
  const res = await getSettlement(ctx, employeeId);
  if (!res.ok) {
    if (res.status === 404) notFound();
    return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  }
  const { employee: e, settlement: s, statement: st, inputs, facts, can, blocked } = res.data;
  const reasons = FNF_REASONS.map((r) => ({ value: r, label: FNF_REASON_LABEL[r] }));
  const sid = s?.id ?? "";
  const editor = can.prepare && !blocked ? (
    <SettlementEditor
      initial={inputs as EditorInputs}
      reasons={reasons}
      hasHeld={facts.held.length > 0}
      label={s ? "Change figures" : "Prepare settlement"}
      action={async (v) => { "use server"; return saveSettlementAction(v); }}
    />
  ) : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={<BackLink href="/payroll/settlements" label="Final settlements" />}
        title={e.name}
        description={[e.code, e.designation, e.department, e.lastWorkingDay ? `last day ${formatDate(e.lastWorkingDay)}` : null].filter(Boolean).join(" · ")}
        actions={
          <>
            {st && (
              <Button variant="secondary" asChild>
                <Link href={`/payroll/settlements/${e.id}/pdf`} target="_blank" prefetch={false}><FileDown aria-hidden /> Statement PDF</Link>
              </Button>
            )}
            {editor}
          </>
        }
      />

      {blocked ? (
        <Card><EmptyState icon={AlertTriangle} title={blocked} /></Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="flex flex-col gap-4 lg:col-span-2">
            {st && (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                <Figure label="Net settlement" value={rupees(st.net)} tone="primary" hint={s ? s.statusLabel : "Not prepared yet"} />
                <Figure label="Payable" value={rupees(st.totalPayable)} />
                <Figure label="Recoveries" value={rupees(st.totalDeductions)} tone="accent" hint={st.recoverable ? `${rupees(st.recoverable)} still owed` : undefined} />
              </div>
            )}
            {st && (
              <Card>
                <CardHeader title="Payable" />
                <CardBody>
                  {st.payables.length ? (
                    <KeyValues items={[...st.payables.map((l) => ({ label: l.hint ? `${l.label} (${l.hint})` : l.label, value: rupees(l.amount) })), { label: "Total payable", value: rupees(st.totalPayable), strong: true }]} />
                  ) : <EmptyState compact icon={Info} title="Nothing to pay besides the last month's salary in payroll." />}
                </CardBody>
              </Card>
            )}
            {st && (
              <Card>
                <CardHeader title="Recoveries and deductions" />
                <CardBody>
                  {st.deductions.length ? (
                    <KeyValues items={[...st.deductions.map((l) => ({ label: l.hint ? `${l.label} (${l.hint})` : l.label, value: rupees(l.amount) })), { label: "Total recoveries", value: rupees(st.totalDeductions), strong: true }]} />
                  ) : <EmptyState compact icon={CheckCircle2} title="No recoveries." />}
                </CardBody>
              </Card>
            )}
            {st && st.notes.length > 0 && (
              <Card>
                <CardBody className="flex flex-col gap-2">
                  {st.notes.map((n) => (
                    <p key={n} className="flex items-start gap-2 text-sm"><Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />{n}</p>
                  ))}
                </CardBody>
              </Card>
            )}
          </div>

          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader title="Where it stands" action={s ? <StatusPill tone={TONE[s.status]}>{s.statusLabel}</StatusPill> : <StatusPill tone="neutral">Not prepared</StatusPill>} />
              <CardBody className="flex flex-col gap-3">
                <KeyValues
                  items={[
                    ...(s?.preparedBy ? [{ label: "Prepared by", value: `${s.preparedBy}, ${formatDate(s.preparedAt)}` }] : []),
                    ...(s?.approvedBy ? [{ label: "Approved by", value: `${s.approvedBy}, ${formatDate(s.approvedAt)}` }] : []),
                    ...(s?.paidOn ? [{ label: "Paid on", value: `${formatDate(s.paidOn)}, ${s.paymentRef ?? ""}` }] : []),
                    ...(st ? [{ label: "Wages due by", value: formatDate(st.dueDates.wages) }, { label: "Gratuity due by", value: formatDate(st.dueDates.gratuity) }] : []),
                    { label: "Paid by", value: PAID_BY[e.paidBy] ?? e.paidBy },
                  ]}
                />
                {s?.note && <p className="text-sm">“{s.note}”</p>}
                <div className="flex flex-wrap gap-2">
                  {can.approve && (
                    <ActionButton
                      label="Approve"
                      icon={<CheckCircle2 aria-hidden />}
                      action={async () => { "use server"; return approveSettlementAction(sid); }}
                      confirm={{ title: `Approve ${rupees(st?.net ?? 0)} for ${e.name}?`, description: "Payroll can then pay it and record the payment.", confirmLabel: "Approve" }}
                    />
                  )}
                  {can.pay && (
                    <FormSheet
                      title="Record the payment"
                      description={`${rupees(st?.net ?? 0)} to ${e.name}. Loan balances, encashed leave and held salary are settled when you save.`}
                      trigger={<Button>Record payment</Button>}
                      submitLabel="Mark as paid"
                      fields={[
                        { name: "paidOn", label: "Paid on", type: "date", required: true },
                        { name: "paymentRef", label: "UTR, cheque number or voucher", required: true },
                      ]}
                      initial={{ paidOn: new Date().toISOString().slice(0, 10) }}
                      action={async (v) => { "use server"; return paySettlementAction({ ...v, settlementId: sid }); }}
                    />
                  )}
                  {can.prepare && s && s.status !== "PAID" && (
                    <ActionButton
                      variant="ghost"
                      label="Cancel settlement"
                      action={async () => { "use server"; return cancelSettlementAction(sid); }}
                      confirm={{ title: "Cancel this settlement?", description: "The figures are kept in the audit log. You can prepare a new one.", confirmLabel: "Cancel settlement", danger: true }}
                    />
                  )}
                </div>
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Worked out from" />
              <CardBody className="flex flex-col gap-3 text-sm">
                <p>{facts.finalMonth.note}{facts.finalMonth.net != null ? ` Net ${rupees(facts.finalMonth.net)}.` : ""}</p>
                <KeyValues
                  items={[
                    { label: "Notice period", value: e.noticeDays != null ? `${e.noticeDays} days` : "Not set" },
                    { label: "Notice given", value: e.noticeGivenOn ? formatDate(e.noticeGivenOn) : "Not on record" },
                    ...(e.exitReason ? [{ label: "Exit reason in People", value: e.exitReason }] : []),
                    ...facts.leave.map((l) => ({ label: `${l.name} balance`, value: `${l.available} days, ${l.encashable} encashable` })),
                    ...facts.loans.map((l) => ({ label: l.kind === "LOAN" ? "Loan outstanding" : "Advance outstanding", value: rupees(l.outstanding) })),
                    ...facts.held.map((h) => ({ label: `Held salary, ${monthLabel(h.month)}`, value: rupees(h.net) })),
                  ]}
                />
                {facts.assets.length > 0 && (
                  <div className="rounded-[10px] border border-warning/35 bg-warning-soft px-4 py-3">
                    <p className="font-medium">Assets not returned</p>
                    <p className="mt-1 text-xs">{facts.assets.map((a) => `${a.name} (${a.tag})`).join(", ")}. Take them back in Assets, or add a recovery.</p>
                  </div>
                )}
              </CardBody>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
