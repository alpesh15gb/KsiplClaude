import Link from "next/link";
import { AlertTriangle, ChevronLeft, ChevronRight, Download, Pencil, Plus, Scale, Trash2 } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { BackLink, Figure, rupees } from "@/components/payroll/ui";
import { ActionButton, FormSheet } from "@/components/payroll/client";
import { INDIAN_STATES } from "@/lib/constants/india";
import { addMonths, currentMonth, MONTH_RE } from "@/lib/services/payroll/common";
import {
  listRates,
  minimumWageCheck,
  minimumWageSetup,
  SKILL_NAME,
  SKILLS,
  STATUS_TEXT,
  type CheckStatus,
  type EmployeeCheck,
  type RateRow,
  type WorkerCheck,
} from "@/lib/services/payroll/minimum-wage";
import { formatDate } from "@/lib/utils";
import { deleteMinWageRateAction, saveBranchZonesAction, saveDesignationSkillsAction, saveEmployeeSkillAction, saveMinWageRateAction } from "../actions";

export const metadata = { title: "Minimum wage" };

const TONE: Record<CheckStatus, "danger" | "success" | "warning" | "neutral"> = {
  BELOW: "danger",
  OK: "success",
  NO_SKILL: "warning",
  NO_RATE: "warning",
  NO_STATE: "warning",
  NO_SALARY: "neutral",
  EXEMPT: "neutral",
};

const paise = (p: bigint | null) => (p == null ? "" : rupees(Number(p) / 100, true));
const SKILL_OPTIONS = SKILLS.map((s) => ({ value: s, label: SKILL_NAME[s] }));
const STATE_OPTIONS = INDIAN_STATES.map((s) => ({ value: s.code, label: s.name }));

const rateFields = [
  { name: "stateCode", label: "State", type: "select" as const, options: STATE_OPTIONS, required: true },
  { name: "zone", label: "Zone or area", hint: "Leave empty when the rate covers the whole state. Use the zone name from the notification, such as Zone I." },
  { name: "skill", label: "Skill level", type: "select" as const, options: SKILL_OPTIONS, required: true },
  { name: "monthly", label: "Monthly rate in rupees (basic + VDA)", type: "number" as const, step: "0.01", required: true },
  { name: "daily", label: "Daily rate in rupees", type: "number" as const, step: "0.01", hint: "Leave empty to use the monthly rate divided by 26." },
  { name: "effectiveFrom", label: "In force from", type: "date" as const, required: true },
  { name: "source", label: "Source", hint: "The notification number or where you read the figure, so others can check it." },
];

export default async function MinimumWagePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const ctx = await requirePermission(["payroll.view", "payroll.approve", "reports.payroll"]);
  const sp = await searchParams;
  const month = sp.month && MONTH_RE.test(sp.month) ? sp.month : currentMonth();
  const [res, ratesRes, setupRes] = await Promise.all([minimumWageCheck(ctx, month), listRates(ctx), minimumWageSetup(ctx)]);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const c = res.data;
  const rates = ratesRes.ok ? ratesRes.data : [];
  const setup = setupRes.ok ? setupRes.data : null;
  const manage = c.canManage;
  const problems = c.employees.filter((e) => e.status !== "OK" && e.status !== "EXEMPT");
  const fine = c.employees.filter((e) => e.status === "OK" || e.status === "EXEMPT");
  const mappedDesigs = setup?.designations.filter((d) => d.skill).length ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={<BackLink href="/payroll" label="Payroll" />}
        title="Minimum wage check"
        description={`Basic + DA for ${c.monthLabel} against the minimum rate for each person's state, zone and skill, as in force on ${formatDate(c.asOn)}.`}
        actions={
          <>
            <Button variant="secondary" size="sm" asChild>
              <Link href={`/payroll/minimum-wage?month=${addMonths(month, -1)}`} aria-label="Previous month"><ChevronLeft className="size-4" aria-hidden /></Link>
            </Button>
            <Button variant="secondary" size="sm" asChild>
              <Link href={`/payroll/minimum-wage?month=${addMonths(month, 1)}`} aria-label="Next month"><ChevronRight className="size-4" aria-hidden /></Link>
            </Button>
            <Button variant="secondary" size="sm" asChild>
              <a href={`/payroll/minimum-wage/export?month=${month}`}><Download className="size-4" aria-hidden /> Excel</a>
            </Button>
          </>
        }
      />

      {c.stale.length > 0 && (
        <Card>
          <CardBody className="flex items-start gap-3 bg-warning-soft">
            <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
            <p className="text-sm">
              The newest rate for {c.stale.map((s) => `${s.state} (from ${formatDate(s.latest)})`).join(", ")} is older than the last VDA revision. Most states revise VDA on 1 April and 1 October, so check the latest notification and add the new rates.
            </p>
          </CardBody>
        </Card>
      )}

      {c.rateCount === 0 ? (
        <Card>
          <EmptyState icon={Scale} title="Add the minimum rates for your states first. Use the figures from each state's labour department notification for your kind of business." />
          {manage && (
            <CardBody className="flex justify-center pt-0">
              <FormSheet title="Add a minimum rate" trigger={<Button><Plus className="size-4" aria-hidden /> Add rate</Button>} submitLabel="Add rate" fields={rateFields}
                action={async (v) => { "use server"; return saveMinWageRateAction(v); }} />
            </CardBody>
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Figure label="Below minimum" value={c.counts.below} tone={c.counts.below ? "accent" : undefined} />
          <Figure label="Meet minimum" value={c.counts.ok} />
          <Figure label="Can't check yet" value={c.counts.unknown} hint="Skill, rate or branch missing" />
          <Figure label="Not covered" value={c.counts.exempt} hint="Apprentices and interns" />
        </div>
      )}

      {c.rateCount > 0 && (
        <Card>
          <CardHeader title="Employees" description="Wages here are the WAGE components of the current salary (basic, DA and the like), not allowances such as HRA." />
          <CardBody>
            {c.employees.length === 0 ? (
              <EmptyState icon={Scale} title="No one is on payroll this month." />
            ) : (
              <>
                {problems.length > 0 ? <EmployeeTable rows={problems} manage={manage} /> : <p className="text-sm text-fg-muted">Everyone with a skill level and a rate meets the minimum.</p>}
                {fine.length > 0 && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-sm text-fg-muted">{fine.length} {fine.length === 1 ? "person meets" : "people meet"} the minimum or {fine.length === 1 ? "isn't" : "aren't"} covered</summary>
                    <div className="mt-2"><EmployeeTable rows={fine} manage={manage} /></div>
                  </details>
                )}
              </>
            )}
          </CardBody>
        </Card>
      )}

      {c.rateCount > 0 && c.workers.length > 0 && (
        <Card>
          <CardHeader title="Contract workers" description="Daily wage the contractor pays against the daily minimum for the site's state. The principal employer has to make good any shortfall." />
          <CardBody><WorkerTable rows={c.workers} /></CardBody>
        </Card>
      )}

      <Card>
        <CardHeader
          title="Minimum rates"
          description="Basic + VDA as notified by each state. A newer row replaces the older one from its date."
          action={manage && c.rateCount > 0 ? (
            <FormSheet title="Add a minimum rate" trigger={<Button size="sm" variant="secondary"><Plus className="size-4" aria-hidden /> Add rate</Button>} submitLabel="Add rate" fields={rateFields}
              action={async (v) => { "use server"; return saveMinWageRateAction(v); }} />
          ) : undefined}
        />
        <CardBody>{rates.length ? <RateTable rows={rates} manage={manage} /> : <EmptyState compact icon={Scale} title="No rates yet." />}</CardBody>
      </Card>

      {setup && (
        <Card>
          <CardHeader title="Skill levels and zones" description="Set a skill level for each designation, and the zone for branches in states that notify rates by zone. A person's own skill level wins over their designation." />
          <CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-fg-muted">
              {mappedDesigs} of {setup.designations.length} designations have a skill level. {setup.branches.filter((b) => b.zone).length} of {setup.branches.length} branches have a zone.
            </p>
            {manage && (
              <div className="flex flex-wrap gap-2">
                {setup.designations.length > 0 && (
                  <FormSheet
                    title="Skill level by designation"
                    description="Pick the skill level the state notification gives for this kind of work. Leave empty if you're not sure."
                    trigger={<Button size="sm" variant="secondary"><Pencil className="size-4" aria-hidden /> Designations</Button>}
                    submitLabel="Save skill levels"
                    fields={setup.designations.map((d) => ({ name: d.id, label: d.name, type: "select" as const, options: [{ value: "", label: "Not set" }, ...SKILL_OPTIONS] }))}
                    initial={Object.fromEntries(setup.designations.map((d) => [d.id, d.skill ?? ""]))}
                    action={async (v) => { "use server"; return saveDesignationSkillsAction(v); }}
                  />
                )}
                {setup.branches.length > 0 && (
                  <FormSheet
                    title="Zone by branch"
                    description="Only needed where the state sets different rates for zones or areas. Type the zone exactly as on the rate rows."
                    trigger={<Button size="sm" variant="secondary"><Pencil className="size-4" aria-hidden /> Branch zones</Button>}
                    submitLabel="Save zones"
                    fields={setup.branches.map((b) => ({ name: b.id, label: b.name, hint: b.state }))}
                    initial={Object.fromEntries(setup.branches.map((b) => [b.id, b.zone]))}
                    action={async (v) => { "use server"; return saveBranchZonesAction(v); }}
                  />
                )}
              </div>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}

function EmployeeTable({ rows, manage }: { rows: EmployeeCheck[]; manage: boolean }) {
  return (
    <div className="overflow-x-auto">
      <Table stack>
        <THead>
          <TR>
            <TH>Person</TH>
            <TH>Where</TH>
            <TH>Skill</TH>
            <TH className="text-right">Basic + DA</TH>
            <TH className="text-right">Minimum</TH>
            <TH className="text-right">Short by</TH>
            <TH>Status</TH>
            {manage && <TH />}
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.employeeId}>
              <TD>
                <p className="font-medium">{r.name}</p>
                <p className="text-xs text-fg-muted">{r.code}{r.designation ? ` · ${r.designation}` : ""}</p>
              </TD>
              <TD label="Where" className="text-sm">{r.branch ?? "No branch"}{r.zone ? <span className="text-fg-muted"> · {r.zone}</span> : null}</TD>
              <TD label="Skill" className="text-sm">{r.skill ? SKILL_NAME[r.skill] : <span className="text-fg-muted">Not set</span>}{r.skillFrom === "employee" ? <span className="text-xs text-fg-muted"> (own)</span> : null}</TD>
              <TD label="Basic + DA" className="text-right tnum">{paise(r.wages)}</TD>
              <TD label="Minimum" className="text-right tnum">{paise(r.minimum)}</TD>
              <TD label="Short by" className="text-right tnum font-semibold">{r.shortfall > BigInt(0) ? paise(r.shortfall) : ""}</TD>
              <TD label="Status">
                <StatusPill tone={TONE[r.status]}>{STATUS_TEXT[r.status]}</StatusPill>
                {r.note && <p className="mt-1 max-w-56 text-xs text-fg-muted">{r.note}</p>}
              </TD>
              {manage && (
                <TD>
                  <FormSheet
                    title={`Skill level for ${r.name}`}
                    description="Set this only when this person's work differs from others with the same designation."
                    trigger={<Button size="sm" variant="ghost">Skill</Button>}
                    submitLabel="Save"
                    fields={[{ name: "skill", label: "Skill level", type: "select", options: [{ value: "", label: "Follow the designation" }, ...SKILL_OPTIONS] }]}
                    initial={{ skill: r.skillFrom === "employee" && r.skill ? r.skill : "" }}
                    action={async (v) => { "use server"; return saveEmployeeSkillAction({ employeeId: r.employeeId, skill: v.skill ?? "" }); }}
                  />
                </TD>
              )}
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

function WorkerTable({ rows }: { rows: WorkerCheck[] }) {
  return (
    <div className="overflow-x-auto">
      <Table stack>
        <THead>
          <TR>
            <TH>Worker</TH>
            <TH>Site</TH>
            <TH>Skill</TH>
            <TH className="text-right">Daily wage</TH>
            <TH className="text-right">Daily minimum</TH>
            <TH className="text-right">Short by</TH>
            <TH>Status</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.workerId}>
              <TD>
                <Link href={`/contractors/${r.contractorId}`} className="font-medium hover:text-primary">{r.name}</Link>
                <p className="text-xs text-fg-muted">{r.code} · {r.contractor}</p>
              </TD>
              <TD label="Site" className="text-sm">{r.site ?? <span className="text-fg-muted">No site</span>}</TD>
              <TD label="Skill" className="text-sm">{SKILL_NAME[r.skill]}</TD>
              <TD label="Daily wage" className="text-right tnum">{paise(r.dailyWage)}</TD>
              <TD label="Daily minimum" className="text-right tnum">{paise(r.dailyMinimum)}</TD>
              <TD label="Short by" className="text-right tnum font-semibold">{r.shortfall > BigInt(0) ? paise(r.shortfall) : ""}</TD>
              <TD label="Status">
                <StatusPill tone={TONE[r.status]}>{STATUS_TEXT[r.status]}</StatusPill>
                {r.note && <p className="mt-1 max-w-56 text-xs text-fg-muted">{r.note}</p>}
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

function RateTable({ rows, manage }: { rows: RateRow[]; manage: boolean }) {
  return (
    <div className="overflow-x-auto">
      <Table stack>
        <THead>
          <TR>
            <TH>State</TH>
            <TH>Skill</TH>
            <TH className="text-right">Monthly</TH>
            <TH className="text-right">Daily</TH>
            <TH>From</TH>
            <TH>Source</TH>
            {manage && <TH />}
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.id}>
              <TD>{r.state}{r.zone ? <span className="text-fg-muted"> · {r.zone}</span> : null}</TD>
              <TD label="Skill">{SKILL_NAME[r.skill]}</TD>
              <TD label="Monthly" className="text-right tnum">{paise(r.monthly)}</TD>
              <TD label="Daily" className="text-right tnum">{paise(r.daily)}{r.dailyEntered ? "" : <span className="text-xs text-fg-muted"> (÷26)</span>}</TD>
              <TD label="From">{formatDate(r.effectiveFrom)}</TD>
              <TD label="Source" className="max-w-56 text-xs text-fg-muted">{r.source ?? ""}</TD>
              {manage && (
                <TD>
                  <div className="flex justify-end gap-1">
                    <FormSheet
                      title="Edit minimum rate"
                      trigger={<Button size="sm" variant="ghost" aria-label="Edit rate"><Pencil className="size-4" aria-hidden /></Button>}
                      submitLabel="Save"
                      fields={rateFields}
                      initial={{
                        stateCode: r.stateCode, zone: r.zone, skill: r.skill, monthly: String(Number(r.monthly) / 100),
                        daily: r.dailyEntered ? String(Number(r.daily) / 100) : "", effectiveFrom: r.effectiveFrom, source: r.source ?? "",
                      }}
                      action={async (v) => { "use server"; return saveMinWageRateAction({ ...v, id: r.id }); }}
                    />
                    <ActionButton
                      label="Remove"
                      icon={<Trash2 className="size-4" aria-hidden />}
                      variant="ghost"
                      size="sm"
                      confirm={{ title: "Remove this rate?", description: `${r.state}${r.zone ? `, ${r.zone}` : ""}, ${SKILL_NAME[r.skill].toLowerCase()}, from ${formatDate(r.effectiveFrom)}. The check will use the rate before it.`, confirmLabel: "Remove", danger: true }}
                      action={async () => { "use server"; return deleteMinWageRateAction(r.id); }}
                    />
                  </div>
                </TD>
              )}
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

