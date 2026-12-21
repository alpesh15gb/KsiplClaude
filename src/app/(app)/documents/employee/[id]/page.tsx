import { AlertTriangle, FileText, Upload } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { BackLink } from "@/components/payroll/ui";
import { UploadSheet } from "@/components/documents/upload-sheet";
import { DOCUMENTS_MANAGE, DOCUMENTS_SELF, DOCUMENTS_TEAM, DOCUMENTS_VIEW } from "@/lib/modules/documents";
import { DOC_TYPE_LABEL, DOC_TYPES, documentAccess, employeeDocuments, EXPIRING_TYPES } from "@/lib/services/documents";
import { formatDate } from "@/lib/utils";
import { DocList } from "../../_doc-list";

export const metadata = { title: "Documents" };

export default async function EmployeeDocumentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission([DOCUMENTS_MANAGE, DOCUMENTS_VIEW, DOCUMENTS_TEAM, DOCUMENTS_SELF]);
  const res = await employeeDocuments(ctx, id);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const { employee: e, current, archived, can } = res.data;
  const a = documentAccess(ctx);
  const own = ctx.actor.employeeId === id;
  const types = DOC_TYPES.map((t) => ({ value: t, label: DOC_TYPE_LABEL[t] }));
  const expiring = [...EXPIRING_TYPES];
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={a.view || a.team ? <BackLink href="/documents" label="Documents" /> : undefined}
        title={own ? "My documents" : `${e.name}'s documents`}
        description={own ? "ID proofs, certificates and licences HR keeps on file for you. You'll be reminded before anything runs out." : `${e.code} · ${current.length} on file`}
        actions={
          can.upload ? (
            <UploadSheet
              employeeId={e.id}
              types={types}
              expiring={expiring}
              byHr={can.manage}
              title="Upload a document"
              trigger={<Button><Upload aria-hidden /> Upload</Button>}
            />
          ) : undefined
        }
      />
      <Card>
        <CardBody>
          {current.length === 0 ? (
            <EmptyState icon={FileText} title={can.upload ? "No documents yet. Upload an ID proof and a photo to start." : "No documents on file."} />
          ) : (
            <DocList items={current} employeeId={e.id} can={can} types={types} expiring={expiring} />
          )}
        </CardBody>
      </Card>
      {archived.length > 0 && (
        <Card>
          <CardHeader title="Older copies" description="Replaced or removed documents, kept for the record." />
          <CardBody>
            <ul className="divide-y divide-border text-sm">
              {archived.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                  <span>
                    {d.title}
                    <span className="text-fg-muted"> · uploaded {formatDate(d.uploadedAt)}{d.expiresOn ? ` · valid until ${formatDate(d.expiresOn)}` : ""}</span>
                  </span>
                  {can.files && <a className="text-primary hover:underline" href={`/documents/file/${d.id}`} target="_blank" rel="noopener">Open</a>}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
