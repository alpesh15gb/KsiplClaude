import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, CheckCircle2, Download, FileText } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Figure } from "@/components/payroll/ui";
import { DOCUMENTS_MANAGE, DOCUMENTS_SELF, DOCUMENTS_TEAM, DOCUMENTS_VIEW } from "@/lib/modules/documents";
import { documentAccess, documentOverview, type DocRow } from "@/lib/services/documents";
import { formatDate } from "@/lib/utils";
import { EXPIRY_PILL } from "./_doc-list";

export const metadata = { title: "Documents" };

function Rows({ rows, empty }: { rows: DocRow[]; empty: string }) {
  if (!rows.length) return <p className="py-2 text-sm text-fg-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-border">
      {rows.slice(0, 50).map((r) => {
        const pill = EXPIRY_PILL[r.expiry];
        return (
          <li key={r.id}>
            <Link href={`/documents/employee/${r.employee.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:text-primary">
              <div className="min-w-0">
                <p className="truncate font-medium">{r.employee.name} <span className="text-xs font-normal text-fg-muted">{r.employee.code}</span></p>
                <p className="truncate text-xs text-fg-muted">
                  {r.title}{r.employee.department ? ` · ${r.employee.department}` : ""}
                  {r.expiresOn ? ` · valid until ${formatDate(r.expiresOn)}` : ` · uploaded ${formatDate(r.uploadedAt)}`}
                </p>
              </div>
              {pill && <StatusPill tone={pill.tone}>{r.daysLeft != null && r.daysLeft >= 0 ? `${r.daysLeft} days` : pill.label}</StatusPill>}
            </Link>
          </li>
        );
      })}
      {rows.length > 50 && <li className="py-2 text-xs text-fg-muted">And {rows.length - 50} more. Download the expiry report for the full list.</li>}
    </ul>
  );
}

export default async function DocumentsPage() {
  const ctx = await requirePermission([DOCUMENTS_MANAGE, DOCUMENTS_VIEW, DOCUMENTS_TEAM, DOCUMENTS_SELF]);
  const a = documentAccess(ctx);
  if (!a.view && !a.team) {
    if (ctx.actor.employeeId) redirect(`/documents/employee/${ctx.actor.employeeId}`);
    return <Card><EmptyState icon={AlertTriangle} title="Your account isn't linked to an employee record. Ask HR." /></Card>;
  }
  const res = await documentOverview(ctx);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const o = res.data;
  const team = o.scope === "team";
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Documents"
        description={team ? "Your team's licences and certificates that have run out or will soon." : "ID proofs, certificates and licences on file, and what needs attention. People and HR are reminded 30 and 7 days before something runs out."}
        actions={
          <div className="flex flex-wrap gap-2">
            {a.self && ctx.actor.employeeId && <Button asChild variant="secondary"><Link href={`/documents/employee/${ctx.actor.employeeId}`}>My documents</Link></Button>}
            {a.view && <Button asChild variant="secondary"><a href="/documents/expiry-report"><Download aria-hidden /> Expiry report</a></Button>}
          </div>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card><CardBody><Figure label="Expired" value={o.expired.length} /></CardBody></Card>
        <Card><CardBody><Figure label="Run out within 30 days" value={o.due.length} /></CardBody></Card>
        <Card><CardBody><Figure label="Run out in 31 to 60 days" value={o.soon.length} /></CardBody></Card>
        {team ? (
          <Card><CardBody><Figure label="Missing ID proof or photo" value={o.missing.length} /></CardBody></Card>
        ) : (
          <Card><CardBody><Figure label="Waiting for HR to check" value={o.pending.length} /></CardBody></Card>
        )}
      </div>
      {!team && o.pending.length > 0 && (
        <Card>
          <CardHeader title="Waiting for HR to check" description="Uploaded by employees. Open each one, then verify it or send it back." />
          <CardBody><Rows rows={o.pending} empty="" /></CardBody>
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Expired" />
          <CardBody><Rows rows={o.expired} empty="Nothing has run out." /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Running out in the next 60 days" />
          <CardBody><Rows rows={[...o.due, ...o.soon]} empty="Nothing runs out in the next 60 days." /></CardBody>
        </Card>
      </div>
      <Card>
        <CardHeader title={`Missing ID proof or photo (${o.missing.length})`} />
        <CardBody>
          {o.missing.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="Everyone has an ID proof and a photo on file." />
          ) : (
            <ul className="grid gap-x-6 sm:grid-cols-2">
              {o.missing.slice(0, 60).map((m) => (
                <li key={m.id} className="border-b border-border py-2 text-sm">
                  <Link href={`/documents/employee/${m.id}`} className="hover:text-primary">
                    <span className="font-medium">{m.name}</span> <span className="text-xs text-fg-muted">{m.code}</span>
                    <span className="block text-xs text-fg-muted">Missing: {m.missing.join(", ")}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {o.missing.length > 60 && <p className="pt-2 text-xs text-fg-muted">And {o.missing.length - 60} more.</p>}
        </CardBody>
      </Card>
      {!team && o.expired.length + o.due.length + o.soon.length + o.pending.length === 0 && (
        <p className="flex items-center gap-2 text-sm text-fg-muted"><FileText className="size-4" aria-hidden /> Open anyone&apos;s profile in People to add their documents.</p>
      )}
    </div>
  );
}
