import Link from "next/link";
import { AlertTriangle, HardHat, Plus } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormSheet } from "@/components/payroll/client";
import { CONTRACTORS_MANAGE, CONTRACTORS_MUSTER, CONTRACTORS_VIEW } from "@/lib/modules/contractors";
import { contractorAccess, listContractors, thisMonthIST } from "@/lib/services/contractors";
import { formatDate } from "@/lib/utils";
import { saveContractorAction } from "./actions";
import { CONTRACTOR_FIELDS } from "./_fields";

export const metadata = { title: "Contract labour" };

const LICENCE = {
  missing: { tone: "danger", label: "No licence" },
  expired: { tone: "danger", label: "Licence expired" },
  expiring: { tone: "warning", label: "Licence expiring" },
  ok: { tone: "success", label: "Licence valid" },
} as const;

export default async function ContractorsPage() {
  const ctx = await requirePermission([CONTRACTORS_MANAGE, CONTRACTORS_VIEW, CONTRACTORS_MUSTER]);
  const access = contractorAccess(ctx);
  const res = await listContractors(ctx);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const rows = res.data;
  const alerts = rows.filter((r) => r.status === "ACTIVE" && r.licence !== "ok").length;
  const month = thisMonthIST();
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Contract labour"
        description={access.view ? "Contractors working at our sites, their workers, the monthly muster and wage sheet, and the checks we must do as principal employer." : "Mark the muster for contract workers on your sites."}
        actions={
          access.manage ? (
            <FormSheet
              title="Add a contractor"
              trigger={<Button><Plus aria-hidden /> Add contractor</Button>}
              submitLabel="Add contractor"
              fields={CONTRACTOR_FIELDS}
              initial={{ status: "ACTIVE" }}
              action={async (v) => { "use server"; return saveContractorAction(null, v); }}
            />
          ) : undefined
        }
      />
      {access.view && alerts > 0 && (
        <Card>
          <CardBody className="flex items-center gap-2 text-sm">
            <AlertTriangle className="size-4 text-warning" aria-hidden />
            {alerts === 1 ? "1 active contractor needs" : `${alerts} active contractors need`} a labour licence added or renewed.
          </CardBody>
        </Card>
      )}
      <Card>
        <CardBody>
          {rows.length === 0 ? (
            <EmptyState icon={HardHat} title={access.manage ? "No contractors yet. Add the first one to start keeping their workers and muster." : "No contract workers on your sites yet."} />
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((r) => (
                <li key={r.id}>
                  <Link href={access.view ? `/contractors/${r.id}` : `/contractors/${r.id}/muster/${month}`} className="flex items-center justify-between gap-3 py-3 hover:text-primary">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{r.name}</p>
                      <p className="truncate text-xs text-fg-muted">
                        {r.activeWorkers} active {r.activeWorkers === 1 ? "worker" : "workers"}
                        {r.contactPerson ? ` · ${r.contactPerson}` : ""}
                        {r.licenceValidTo ? ` · licence to ${formatDate(r.licenceValidTo)}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      {r.status === "INACTIVE" && <StatusPill tone="neutral">Inactive</StatusPill>}
                      {access.view && r.status === "ACTIVE" && <StatusPill tone={LICENCE[r.licence].tone}>{LICENCE[r.licence].label}</StatusPill>}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
