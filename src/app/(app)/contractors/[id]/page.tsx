import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, Pencil, Plus, UserPlus } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { BackLink, KeyValues, rupees } from "@/components/payroll/ui";
import { FormSheet } from "@/components/payroll/client";
import { CONTRACTORS_MANAGE, CONTRACTORS_MUSTER, CONTRACTORS_VIEW } from "@/lib/modules/contractors";
import { contractorAccess, getContractor, siteOptions, SKILL_LABEL, thisMonthIST, type WorkerItem } from "@/lib/services/contractors";
import { monthName } from "@/lib/services/contractors/registers";
import { formatDate } from "@/lib/utils";
import { saveContractorAction, saveWorkerAction } from "../actions";
import { CONTRACTOR_FIELDS, workerFields } from "../_fields";

export const metadata = { title: "Contractor" };

const LICENCE = { missing: ["danger", "No licence"], expired: ["danger", "Licence expired"], expiring: ["warning", "Licence expiring"], ok: ["success", "Licence valid"] } as const;

function lastMonths(from: string, n: number) {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  for (let i = 0; i < n; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m--;
    if (m === 0) { m = 12; y--; }
  }
  return out;
}

const workerInitial = (w: WorkerItem): Record<string, string> => ({
  fullName: w.fullName,
  fatherName: w.fatherName ?? "",
  gender: w.gender ?? "",
  dateOfBirth: w.dateOfBirth ?? "",
  mobile: w.mobile ?? "",
  aadhaarLast4: w.aadhaarLast4 ?? "",
  uan: w.uan ?? "",
  esicIp: w.esicIp ?? "",
  skill: w.skill,
  trade: w.trade ?? "",
  dailyWage: String(w.dailyWage),
  projectId: w.projectId ?? "",
  machineCode: w.machineCode ?? "",
  startDate: w.startDate,
  endDate: w.endDate ?? "",
});

export default async function ContractorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission([CONTRACTORS_MANAGE, CONTRACTORS_VIEW, CONTRACTORS_MUSTER]);
  const access = contractorAccess(ctx);
  if (!access.view) redirect(`/contractors/${id}/muster/${thisMonthIST()}`);
  const res = await getContractor(ctx, id);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const { contractor: c, workers, sheets } = res.data;
  const sites = access.manage ? await siteOptions(ctx) : [];
  const fields = workerFields(sites);
  const sheetByMonth = new Map(sheets.map((s) => [s.month, s]));
  const months = [...new Set([...lastMonths(thisMonthIST(), 6), ...sheets.map((s) => s.month)])].sort().reverse();
  const active = workers.filter((w) => w.status === "ACTIVE");
  const [tone, label] = LICENCE[c.licence];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={<BackLink href="/contractors" label="Contract labour" />}
        title={c.name}
        description={[c.contactPerson, c.mobile, c.workOrderRef ? `Work order ${c.workOrderRef}` : null].filter(Boolean).join(" · ") || undefined}
        actions={
          access.manage ? (
            <FormSheet
              title="Edit contractor"
              trigger={<Button variant="secondary"><Pencil aria-hidden /> Edit</Button>}
              submitLabel="Save"
              fields={CONTRACTOR_FIELDS}
              initial={Object.fromEntries(Object.entries({ ...c, licenceMaxWorkers: c.licenceMaxWorkers?.toString() ?? "" }).map(([k, v]) => [k, v == null ? "" : String(v)]))}
              action={async (v) => { "use server"; return saveContractorAction(id, v); }}
            />
          ) : undefined
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Muster and wage sheets" description="Pick a month to mark attendance, see the wage sheet and record PF, ESI and payment." />
          <CardBody>
            <ul className="divide-y divide-border">
              {months.map((m) => {
                const s = sheetByMonth.get(m);
                return (
                  <li key={m}>
                    <Link href={`/contractors/${id}/muster/${m}`} className="flex items-center justify-between gap-3 py-2.5 hover:text-primary">
                      <span className="font-medium">{monthName(m)}</span>
                      <span className="flex items-center gap-2 text-sm">
                        {s?.gross != null && <span className="tnum">{rupees(s.gross)}</span>}
                        <StatusPill tone={s?.status === "VERIFIED" ? "success" : s ? "info" : "neutral"}>{s?.status === "VERIFIED" ? "Verified" : s ? "Draft" : "Not started"}</StatusPill>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Licence and registrations" action={<StatusPill tone={tone}>{label}</StatusPill>} />
          <CardBody>
            <KeyValues
              items={[
                { label: "Licence", value: c.licenceNumber ?? "Not on record" },
                { label: "Valid to", value: c.licenceValidTo ? formatDate(c.licenceValidTo) : "—" },
                { label: "Workers allowed", value: c.licenceMaxWorkers != null ? `${c.licenceMaxWorkers} (${active.length} active now)` : `Not set (${active.length} active now)` },
                { label: "PF code", value: c.pfCode ?? "—" },
                { label: "ESI code", value: c.esiCode ?? "—" },
                { label: "PAN", value: c.pan ?? "—" },
                { label: "GSTIN", value: c.gstin ?? "—" },
              ]}
            />
            {c.licenceMaxWorkers != null && active.length > c.licenceMaxWorkers && (
              <p className="mt-3 text-sm text-danger">More active workers than the licence allows.</p>
            )}
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title={`Workers (${active.length} active)`}
          action={
            access.manage ? (
              <FormSheet
                title="Add a worker"
                description="They get a code like CW-0001."
                trigger={<Button size="sm"><UserPlus aria-hidden /> Add worker</Button>}
                submitLabel="Add worker"
                fields={fields}
                initial={{ skill: "UNSKILLED", startDate: new Date().toISOString().slice(0, 10) }}
                action={async (v) => { "use server"; return saveWorkerAction(id, null, v); }}
              />
            ) : undefined
          }
        />
        <CardBody>
          {workers.length === 0 ? (
            <EmptyState icon={Plus} title="No workers yet." />
          ) : (
            <Table stack>
              <THead>
                <TR><TH>Code</TH><TH>Name</TH><TH>Work</TH><TH>Site</TH><TH className="text-right">Daily wage</TH><TH>From</TH><TH>PF / ESI</TH>{access.manage && <TH />}</TR>
              </THead>
              <TBody>
                {workers.map((w) => (
                  <TR key={w.id} className={w.status === "LEFT" ? "text-fg-muted" : undefined}>
                    <TD className="tnum">{w.code}</TD>
                    <TD label="Name">
                      <p className="font-medium">{w.fullName}</p>
                      {w.status === "LEFT" && <p className="text-xs">Left {w.endDate ? formatDate(w.endDate) : ""}</p>}
                    </TD>
                    <TD label="Work">{[SKILL_LABEL[w.skill], w.trade].filter(Boolean).join(", ")}</TD>
                    <TD label="Site">{w.projectName ?? "—"}</TD>
                    <TD label="Daily wage" className="text-right tnum">{rupees(w.dailyWage)}</TD>
                    <TD label="From">{formatDate(w.startDate)}</TD>
                    <TD label="PF / ESI" className="text-xs">{w.uan ? "UAN ✓" : "No UAN"} · {w.esicIp ? "IP ✓" : "No IP"}</TD>
                    {access.manage && (
                      <TD>
                        <FormSheet
                          title={`Edit ${w.fullName}`}
                          description={w.code}
                          trigger={<Button size="sm" variant="ghost">Edit</Button>}
                          submitLabel="Save"
                          fields={fields}
                          initial={workerInitial(w)}
                          action={async (v) => { "use server"; return saveWorkerAction(id, w.id, v); }}
                        />
                      </TD>
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
