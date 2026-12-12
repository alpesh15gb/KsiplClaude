"use client";
import * as React from "react";
import { Calculator, CheckCircle2, Lock, LockOpen, Pencil, Plus, RefreshCw, Send, Trash2, Undo2, Upload, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActionButton, CsvImportSheet, FormSheet, type ActionResult } from "@/components/payroll/client";
import * as A from "../../../actions";

type Status = "DRAFT" | "ATTENDANCE_LOCKED" | "COMPUTED" | "IN_APPROVAL" | "APPROVED" | "PUBLISHED" | "PAID" | "LOCKED";

/** The one main step for where the run stands, plus its quieter companions. */
export function RunNextStep({ runId, status, isParallel, canEdit, needsRecompute, monthLabel, held }: { runId: string; status: Status; isParallel: boolean; canEdit: boolean; needsRecompute: boolean; monthLabel: string; held: number }) {
  if (!canEdit) return null;
  switch (status) {
    case "DRAFT":
      return (
        <div className="flex flex-wrap gap-2">
          <ActionButton label="Lock attendance" icon={<Lock aria-hidden />} action={() => A.lockAttendanceAction(runId)} confirm={{ title: `Lock attendance for ${monthLabel}?`, description: "Leave without pay and overtime are fixed for this payroll. You can unlock it until pay is computed.", confirmLabel: "Lock attendance" }} />
          <ActionButton variant="secondary" label="Refresh days" icon={<RefreshCw aria-hidden />} action={() => A.refreshAttendanceAction(runId)} />
        </div>
      );
    case "ATTENDANCE_LOCKED":
      return (
        <div className="flex flex-wrap gap-2">
          <ActionButton label="Compute pay" pendingLabel="Computing…" icon={<Calculator aria-hidden />} action={() => A.computeRunAction(runId)} />
          <ActionButton variant="secondary" label="Unlock attendance" icon={<LockOpen aria-hidden />} action={() => A.unlockAttendanceAction(runId)} />
        </div>
      );
    case "COMPUTED":
      return (
        <div className="flex flex-wrap gap-2">
          {needsRecompute ? (
            <ActionButton label="Compute again" pendingLabel="Computing…" icon={<Calculator aria-hidden />} action={() => A.computeRunAction(runId)} />
          ) : (
            <ActionButton
              label="Send to the MD"
              icon={<Send aria-hidden />}
              action={() => A.submitRunAction(runId)}
              confirm={{ title: `Send ${monthLabel} payroll for approval?`, description: `The MD gets it in Approvals.${held ? ` ${held} ${held === 1 ? "person is" : "people are"} on hold.` : ""} You can take it back until it's approved.`, confirmLabel: "Send to the MD" }}
            />
          )}
          {!needsRecompute && <ActionButton variant="secondary" label="Compute again" pendingLabel="Computing…" icon={<Calculator aria-hidden />} action={() => A.computeRunAction(runId)} />}
        </div>
      );
    case "IN_APPROVAL":
      return <ActionButton variant="secondary" label="Take back" icon={<Undo2 aria-hidden />} action={() => A.withdrawRunAction(runId)} confirm={{ title: "Take this payroll back from the MD?", description: "The approval request is withdrawn. Make your changes and send it again.", confirmLabel: "Take back" }} />;
    case "APPROVED":
      return isParallel ? (
        <ActionButton label="Lock parallel run" icon={<Lock aria-hidden />} action={() => A.lockRunAction(runId)} confirm={{ title: `Lock the ${monthLabel} parallel run?`, description: "It stays as a record of the comparison. Nothing is paid from it, and employees don't see these payslips.", confirmLabel: "Lock" }} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <ActionButton label="Publish payslips" icon={<Send aria-hidden />} action={() => A.publishRunAction(runId)} confirm={{ title: `Publish ${monthLabel} payslips?`, description: "Everyone being paid can see their payslip on the web and the phone app straight away.", confirmLabel: "Publish" }} />
          <ReopenButton runId={runId} />
        </div>
      );
    case "PUBLISHED":
      return (
        <div className="flex flex-wrap gap-2">
          <FormSheet
            title="Mark as paid"
            description="Once the bank has processed the transfer, add its batch or UTR reference."
            trigger={<Button><Wallet aria-hidden /> Mark as paid</Button>}
            submitLabel="Mark as paid"
            fields={[{ name: "paymentRef", label: "Bank batch or UTR reference", required: true }]}
            action={(v) => A.markPaidAction({ runId, paymentRef: v.paymentRef })}
          />
          <ReopenButton runId={runId} />
        </div>
      );
    case "PAID":
      return <ActionButton label="Lock the month" icon={<Lock aria-hidden />} action={() => A.lockRunAction(runId)} confirm={{ title: `Lock ${monthLabel}?`, description: "Loan balances are updated and nothing in this month can change. Corrections go into next month.", confirmLabel: "Lock month" }} />;
    default:
      return null;
  }
}

function ReopenButton({ runId }: { runId: string }) {
  return (
    <FormSheet
      title="Reopen payroll"
      description="Payslips are hidden again and the MD approves the new figures. The bank file is cancelled."
      trigger={<Button variant="ghost"><Undo2 aria-hidden /> Reopen</Button>}
      submitLabel="Reopen"
      fields={[{ name: "reason", label: "Why are you reopening it?", type: "textarea", required: true }]}
      action={(v) => A.reopenRunAction({ runId, reason: v.reason })}
    />
  );
}

export function PayDateButton({ runId, payDate }: { runId: string; payDate: string | null }) {
  return (
    <FormSheet
      title="Pay date"
      trigger={<Button variant="ghost" size="sm"><Pencil aria-hidden /> Change</Button>}
      submitLabel="Save"
      initial={{ payDate: payDate ?? "" }}
      fields={[{ name: "payDate", label: "Pay date", type: "date", required: true }]}
      action={(v) => A.setPayDateAction({ runId, payDate: v.payDate })}
    />
  );
}

export function AttendanceEdit({ runId, row }: { runId: string; row: { employeeId: string; name: string; lopDays: number; lopReversalDays: number; overtimeHours: number; note: string | null } }) {
  return (
    <FormSheet
      title={`Days for ${row.name}`}
      description="This overrides what came from leave and attendance for this payroll."
      trigger={<Button variant="ghost" size="sm" aria-label={`Edit days for ${row.name}`}><Pencil aria-hidden /></Button>}
      submitLabel="Save"
      initial={{ lopDays: String(row.lopDays), lopReversalDays: String(row.lopReversalDays), overtimeHours: String(row.overtimeHours), note: row.note ?? "" }}
      fields={[
        { name: "lopDays", label: "Leave without pay (days)", type: "number", step: "0.5", hint: "Half days are fine, like 1.5" },
        { name: "lopReversalDays", label: "LOP to pay back from earlier months (days)", type: "number", step: "0.5" },
        { name: "overtimeHours", label: "Approved overtime (hours)", type: "number", step: "0.5" },
        { name: "note", label: "Note", type: "textarea" },
      ]}
      action={(v) => A.saveAttendanceAction({ runId, employeeId: row.employeeId, ...v })}
    />
  );
}

export function AttendanceImport({ runId }: { runId: string }) {
  return (
    <CsvImportSheet
      title="Import days"
      description="Use this for sites whose attendance isn't in the app yet."
      columns="Employee code, LOP days, OT hours, LOP days to pay back (optional)"
      example={"code,lop,ot,reversal\nSIC0016,1,12,0\nSIC0020,0,8"}
      action={(csv) => A.importAttendanceAction({ runId, csv }) as Promise<ActionResult<{ skipped?: string[] }>>}
    />
  );
}

const TYPE_OPTIONS = [
  { value: "EARNING", label: "One-off pay" },
  { value: "DEDUCTION", label: "Recovery" },
  { value: "REIMBURSEMENT", label: "Reimbursement" },
  { value: "ARREAR", label: "Arrears (manual)" },
];
const CODE_LABEL: Record<string, string> = {
  INCENT: "Incentive", STATBONUS: "Statutory bonus", LEAVENC: "Leave encashment", NOTICEPAY: "Notice pay", GRATUITY: "Gratuity", OT: "Overtime (amount)", LOP_REV: "LOP reversal (amount)",
  ADV_REC: "Advance recovery", NOTICE_REC: "Notice period recovery", ASSET_REC: "Asset recovery", OTHER_DED: "Other recovery", REIMB: "Reimbursement",
  BASIC: "Basic arrears", HRA: "HRA arrears", SPECIAL: "Special allowance arrears", DA: "DA arrears", CONV: "Conveyance arrears",
};

export function AddInput({ runId, people, codes }: { runId: string; people: { id: string; label: string }[]; codes: Record<string, string[]> }) {
  return (
    <div className="flex flex-wrap gap-2">
      {TYPE_OPTIONS.map((t) => (
        <FormSheet
          key={t.value}
          title={`Add ${t.label.toLowerCase()}`}
          trigger={
            <Button variant={t.value === "EARNING" ? "primary" : "secondary"} size="sm">
              <Plus aria-hidden /> {t.label}
            </Button>
          }
          submitLabel="Add"
          initial={{ employeeId: people[0]?.id ?? "", componentCode: codes[t.value]?.[0] ?? "" }}
          fields={[
            { name: "employeeId", label: "Person", type: "select", options: people.map((p) => ({ value: p.id, label: p.label })), required: true },
            { name: "componentCode", label: "What it's for", type: "select", options: (codes[t.value] ?? []).map((c) => ({ value: c, label: CODE_LABEL[c] ?? c })), required: true },
            { name: "amount", label: "Amount (₹)", type: "number", step: "0.01", required: true },
            { name: "label", label: "Shown on the payslip as", hint: "Optional, like \"Diwali incentive\"" },
            { name: "note", label: "Note for payroll", type: "textarea" },
          ]}
          action={(v) => A.addInputAction({ runId, type: t.value, ...v })}
        />
      ))}
    </div>
  );
}

export function DeleteInput({ id, label }: { id: string; label: string }) {
  return <ActionButton variant="ghost" size="sm" label="" icon={<Trash2 aria-label={`Remove ${label}`} />} action={() => A.deleteInputAction(id)} confirm={{ title: `Remove ${label}?`, description: "It comes out of this month's pay. Compute again afterwards.", confirmLabel: "Remove", danger: true }} />;
}

export function InputsImport({ runId }: { runId: string }) {
  return (
    <CsvImportSheet
      title="Import one-off pay and recoveries"
      description="One row per amount."
      columns="Employee code, type (EARNING, DEDUCTION, REIMBURSEMENT, ARREAR), what it's for, amount, payslip label (optional)"
      example={"code,type,component,amount,label\nSIC0014,EARNING,INCENT,25000,Project milestone\nSIC0033,DEDUCTION,ASSET_REC,1500,Lost helmet"}
      action={(csv) => A.importInputsAction({ runId, csv }) as Promise<ActionResult<{ skipped?: string[] }>>}
    />
  );
}

const PAY_ACTIONS = [
  { value: "PAY", label: "Pay as usual" },
  { value: "HOLD_PAYOUT", label: "Payslip yes, hold the payment" },
  { value: "HOLD_PROCESSING", label: "Hold completely (no payslip, no payment)" },
  { value: "PAID_OUTSIDE", label: "Paid outside the bank file (cheque or cash)" },
];

export function PayActionButton({ resultId, name, payAction, note }: { resultId: string; name: string; payAction: string; note: string | null }) {
  return (
    <FormSheet
      title={`Pay ${name}?`}
      description="Holds need a reason; the MD sees it with the approval."
      trigger={<Button variant="ghost" size="sm">{payAction === "PAY" ? "Hold" : "Change"}</Button>}
      submitLabel="Save"
      initial={{ payAction, note: note ?? "" }}
      fields={[
        { name: "payAction", label: "What happens this month", type: "select", options: PAY_ACTIONS },
        { name: "note", label: "Reason", type: "textarea" },
      ]}
      action={(v) => A.setPayActionAction({ resultId, payAction: v.payAction, note: v.note || null })}
    />
  );
}

export function FlagToggle({ resultId, flag, dismissed }: { resultId: string; flag: string; dismissed: boolean }) {
  return (
    <ActionButton
      variant="ghost"
      size="sm"
      label={dismissed ? "Undo" : "Checked"}
      icon={dismissed ? undefined : <CheckCircle2 aria-hidden />}
      action={() => A.dismissFlagAction({ resultId, flag, dismiss: !dismissed })}
    />
  );
}

export function MarkFiled({ month, kind, stateCode, filed, label }: { month: string; kind: string; stateCode?: string; filed: boolean; label: string }) {
  if (filed)
    return <ActionButton variant="ghost" size="sm" label="Undo" action={() => A.markFiledAction({ month, kind, stateCode: stateCode ?? "", filed: false })} />;
  return (
    <FormSheet
      title={`Mark ${label} as filed`}
      description="Record it here once you've uploaded the file on the portal and paid any challan."
      trigger={<Button variant="secondary" size="sm"><CheckCircle2 aria-hidden /> Mark filed</Button>}
      submitLabel="Mark filed"
      fields={[{ name: "reference", label: "Challan or acknowledgement number", hint: "Optional" }]}
      action={(v) => A.markFiledAction({ month, kind, stateCode: stateCode ?? "", filed: true, reference: v.reference || null })}
    />
  );
}

export function ParallelImport({ runId }: { runId: string }) {
  return (
    <CsvImportSheet
      title="Load your current payroll's figures"
      description="Export this month from your current payroll and paste it here. We compare it person by person."
      columns="Employee code, gross, net, employee PF, employee ESI, PT, TDS"
      example={"code,gross,net,pf,esi,pt,tds\nSIC0002,198200,157245,16824,0,200,23906"}
      trigger={<Button variant="secondary"><Upload aria-hidden /> Load current payroll</Button>}
      action={(csv) => A.importParallelAction({ runId, csv }) as Promise<ActionResult<{ skipped?: string[] }>>}
    />
  );
}
