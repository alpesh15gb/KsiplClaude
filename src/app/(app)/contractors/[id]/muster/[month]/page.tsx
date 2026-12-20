import Link from "next/link";
import { AlertTriangle, CheckCircle2, Download, FileCheck2, RotateCcw, Users } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { BackLink, Figure, rupees } from "@/components/payroll/ui";
import { ActionButton, FormSheet } from "@/components/payroll/client";
import { MusterGrid } from "@/components/contractors/muster-grid";
import { CONTRACTORS_MANAGE, CONTRACTORS_MUSTER, CONTRACTORS_VIEW } from "@/lib/modules/contractors";
import { contractorAccess, getMuster } from "@/lib/services/contractors";
import { monthName } from "@/lib/services/contractors/registers";
import { wagesDueBy } from "@/lib/services/contractors/wages";
import { formatDate } from "@/lib/utils";
import { reopenSheetAction, saveMusterAction, saveSheetFactsAction, verifySheetAction } from "../../../actions";

export const metadata = { title: "Muster and wage sheet" };

const TONE = { ok: "success", warning: "warning", problem: "danger" } as const;
const TONE_LABEL = { ok: "OK", warning: "To do", problem: "Problem" } as const;

function shift(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

export default async function MusterPage({ params }: { params: Promise<{ id: string; month: string }> }) {
  const { id, month } = await params;
  const ctx = await requirePermission([CONTRACTORS_MANAGE, CONTRACTORS_VIEW, CONTRACTORS_MUSTER]);
  const access = contractorAccess(ctx);
  const res = await getMuster(ctx, id, month);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const v = res.data;
  const verified = v.sheet?.status === "VERIFIED";
  const t = v.totals;
  const base = `/contractors/${id}/muster`;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={<BackLink href={access.view ? `/contractors/${id}` : "/contractors"} label={access.view ? v.contractor.name : "Contract labour"} />}
        title={`${monthName(month)} muster`}
        description={`${v.contractor.name} · ${v.workers.length} ${v.workers.length === 1 ? "worker" : "workers"} on the roll this month`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="ghost" size="sm"><Link href={`${base}/${shift(month, -1)}`}>Previous month</Link></Button>
            <Button asChild variant="ghost" size="sm"><Link href={`${base}/${shift(month, 1)}`}>Next month</Link></Button>
            {access.view && (
              <Button asChild variant="secondary" size="sm">
                <a href={`${base}/${month}/registers`}><Download aria-hidden /> Registers (Excel)</a>
              </Button>
            )}
          </div>
        }
      />

      <Card>
        <CardHeader
          title="Attendance"
          action={<StatusPill tone={verified ? "success" : v.sheet ? "info" : "neutral"}>{verified ? "Verified, locked" : "Draft"}</StatusPill>}
        />
        <CardBody>
          {v.workers.length === 0 ? (
            <EmptyState icon={Users} title="No workers were on this contractor's roll in this month." />
          ) : (
            <MusterGrid
              key={`${month}-${v.sheet?.status ?? "none"}`}
              workers={v.workers}
              daysInMonth={v.daysInMonth}
              weekdays={v.weekdays}
              editable={v.canEditMuster}
              save={async (entries) => { "use server"; return saveMusterAction(id, month, { entries }); }}
            />
          )}
        </CardBody>
      </Card>

      {v.showPay && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card><CardBody><Figure label="Gross wages" value={rupees(t.gross)} hint={`${t.workers} workers, ${t.daysWorked} days`} /></CardBody></Card>
            <Card><CardBody><Figure label="PF to deposit" value={rupees(t.pfEmployee + t.pfEmployer)} hint={`Worker ${rupees(t.pfEmployee)} + contractor ${rupees(t.pfEmployer)}`} /></CardBody></Card>
            <Card><CardBody><Figure label="ESI to deposit" value={rupees(t.esiEmployee + t.esiEmployer)} hint={`Worker ${rupees(t.esiEmployee)} + contractor ${rupees(t.esiEmployer)}`} /></CardBody></Card>
            <Card><CardBody><Figure label="Net to workers" value={rupees(t.net)} hint={`Due by ${formatDate(wagesDueBy(month))}`} /></CardBody></Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader title="Wage sheet" description="Worked out from the muster and each worker's daily wage. Overtime is paid at twice the ordinary rate." />
              <CardBody>
                {v.rows.length === 0 ? (
                  <EmptyState icon={Users} title="Nothing to pay yet." />
                ) : (
                  <Table>
                    <THead>
                      <TR><TH>Worker</TH><TH className="text-right">Days</TH><TH className="text-right">Wages</TH><TH className="text-right">OT</TH><TH className="text-right">Gross</TH><TH className="text-right">PF</TH><TH className="text-right">ESI</TH><TH className="text-right">Net</TH></TR>
                    </THead>
                    <TBody>
                      {v.rows.map((r) => (
                        <TR key={r.workerId}>
                          <TD>
                            <p className="font-medium">{r.name}</p>
                            <p className="text-xs text-fg-muted">{r.code} · {rupees(r.dailyWage)}/day</p>
                            {r.notes.map((n) => <p key={n} className="text-xs text-warning">{n}</p>)}
                          </TD>
                          <TD className="text-right tnum">{r.daysWorked}</TD>
                          <TD className="text-right tnum">{rupees(r.wages)}</TD>
                          <TD className="text-right tnum">{r.otPay ? rupees(r.otPay) : "—"}</TD>
                          <TD className="text-right tnum">{rupees(r.gross)}</TD>
                          <TD className="text-right tnum">{rupees(r.pfEmployee)}</TD>
                          <TD className="text-right tnum">{r.esiCovered ? rupees(r.esiEmployee) : "—"}</TD>
                          <TD className="text-right font-semibold tnum">{rupees(r.net)}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Our checks" description="As principal employer we must see the contractor pays on time and deposits PF and ESI." />
              <CardBody className="flex flex-col gap-3">
                <ul className="flex flex-col gap-2 text-sm">
                  {v.checks.map((c) => (
                    <li key={c.key} className="flex items-start gap-2">
                      <StatusPill tone={TONE[c.tone]}>{TONE_LABEL[c.tone]}</StatusPill>
                      <span>{c.text}</span>
                    </li>
                  ))}
                </ul>
                {v.sheet?.note && <p className="text-sm">“{v.sheet.note}”</p>}
                {verified && <p className="text-xs text-fg-muted">Verified by {v.sheet?.verifiedBy ?? "HR"}{v.sheet?.verifiedAt ? `, ${formatDate(v.sheet.verifiedAt)}` : ""}.</p>}
                {v.canVerify && (
                  <div className="flex flex-wrap gap-2">
                    <FormSheet
                      title="Payment and challans"
                      description="What the contractor shows you: the date wages were paid and the PF and ESI challan numbers."
                      trigger={<Button variant="secondary" size="sm"><FileCheck2 aria-hidden /> Record payment</Button>}
                      submitLabel="Save"
                      fields={[
                        { name: "wagesPaidOn", label: "Wages paid on", type: "date" },
                        { name: "pfChallanRef", label: "PF challan (TRRN)" },
                        { name: "esiChallanRef", label: "ESI challan number" },
                        { name: "note", label: "Note", type: "textarea" },
                      ]}
                      initial={{ wagesPaidOn: v.sheet?.wagesPaidOn ?? "", pfChallanRef: v.sheet?.pfChallanRef ?? "", esiChallanRef: v.sheet?.esiChallanRef ?? "", note: v.sheet?.note ?? "" }}
                      action={async (vals) => { "use server"; return saveSheetFactsAction(id, month, vals); }}
                    />
                    {verified ? (
                      <ActionButton
                        variant="ghost"
                        label="Reopen"
                        icon={<RotateCcw aria-hidden />}
                        action={async () => { "use server"; return reopenSheetAction(id, month); }}
                        confirm={{ title: "Reopen this wage sheet?", description: "The muster can be changed again and the figures will be worked out afresh.", confirmLabel: "Reopen" }}
                      />
                    ) : (
                      <ActionButton
                        label="Verify wage sheet"
                        icon={<CheckCircle2 aria-hidden />}
                        action={async () => { "use server"; return verifySheetAction(id, month); }}
                        confirm={{ title: `Verify ${monthName(month)} for ${v.contractor.name}?`, description: "This locks the muster and keeps today's figures and checks on record.", confirmLabel: "Verify" }}
                      />
                    )}
                  </div>
                )}
              </CardBody>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
