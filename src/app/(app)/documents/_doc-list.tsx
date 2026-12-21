// One employee's documents, with the actions the viewer may take.
import { Download, Eye, Pencil, RefreshCw } from "lucide-react";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionButton, FormSheet } from "@/components/payroll/client";
import { UploadSheet } from "@/components/documents/upload-sheet";
import type { DocItem } from "@/lib/services/documents";
import { formatDate } from "@/lib/utils";
import { archiveDocumentAction, editDocumentAction, rejectDocumentAction, verifyDocumentAction } from "./actions";

export const EXPIRY_PILL = {
  expired: { tone: "danger", label: "Expired" },
  due: { tone: "warning", label: "Expires soon" },
  soon: { tone: "info", label: "Expires in 2 months" },
  ok: { tone: "success", label: "Valid" },
  none: null,
} as const;
const STATUS_PILL = { PENDING: { tone: "warning", label: "Waiting for HR" }, VERIFIED: { tone: "success", label: "Verified" }, REJECTED: { tone: "danger", label: "Sent back" } } as const;

const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function DocList({
  items,
  employeeId,
  can,
  types,
  expiring,
}: {
  items: DocItem[];
  employeeId: string;
  can: { files: boolean; upload: boolean; manage: boolean };
  types: { value: string; label: string }[];
  expiring: string[];
}) {
  return (
    <ul className="divide-y divide-border">
      {items.map((d) => {
        const exp = EXPIRY_PILL[d.expiry];
        const st = STATUS_PILL[d.status];
        return (
          <li key={d.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="font-medium">{d.title}</p>
              <p className="text-xs text-fg-muted">
                {d.title !== d.typeLabel ? `${d.typeLabel} · ` : ""}
                {d.numberLast4 ? `ending ${d.numberLast4} · ` : ""}
                {d.expiresOn ? `valid until ${formatDate(d.expiresOn)}` : "no expiry"}
                {d.daysLeft != null && d.daysLeft >= 0 && d.daysLeft <= 60 ? ` (${d.daysLeft} days left)` : ""}
                {` · ${size(d.sizeBytes)}`}
              </p>
              {d.status === "REJECTED" && d.rejectReason && <p className="text-xs text-danger">HR: {d.rejectReason}</p>}
              {d.note && <p className="text-xs text-fg-muted">“{d.note}”</p>}
              <div className="mt-1 flex flex-wrap gap-1">
                <StatusPill tone={st.tone}>{st.label}</StatusPill>
                {exp && <StatusPill tone={exp.tone}>{exp.label}</StatusPill>}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-1">
              {can.files && (
                <>
                  <Button asChild size="sm" variant="ghost"><a href={`/documents/file/${d.id}`} target="_blank" rel="noopener"><Eye aria-hidden /> Open</a></Button>
                  <Button asChild size="sm" variant="ghost"><a href={`/documents/file/${d.id}?download=1`}><Download aria-hidden /> Save</a></Button>
                </>
              )}
              {can.upload && (
                <UploadSheet
                  employeeId={employeeId}
                  types={types}
                  expiring={expiring}
                  replaces={d.id}
                  initialType={d.type}
                  byHr={can.manage}
                  title={`Upload a new copy of ${d.title}`}
                  trigger={<Button size="sm" variant="ghost"><RefreshCw aria-hidden /> New copy</Button>}
                />
              )}
              {can.manage && d.status !== "VERIFIED" && (
                <ActionButton size="sm" label="Verify" action={async () => { "use server"; return verifyDocumentAction(d.id); }} />
              )}
              {can.manage && d.status === "PENDING" && (
                <FormSheet
                  title={`Send back ${d.title}`}
                  description="They see your reason and can upload a better copy."
                  trigger={<Button size="sm" variant="ghost">Send back</Button>}
                  submitLabel="Send back"
                  fields={[{ name: "reason", label: "What's wrong with it", type: "textarea", required: true }]}
                  action={async (v) => { "use server"; return rejectDocumentAction(d.id, v.reason ?? ""); }}
                />
              )}
              {can.manage && (
                <FormSheet
                  title={`Edit ${d.title}`}
                  trigger={<Button size="sm" variant="ghost"><Pencil aria-hidden /> Edit</Button>}
                  submitLabel="Save"
                  fields={[
                    { name: "title", label: "Name on the list", required: true },
                    { name: "issuedOn", label: "Issued on", type: "date" },
                    { name: "expiresOn", label: "Valid until", type: "date" },
                    { name: "note", label: "Note", type: "textarea" },
                  ]}
                  initial={{ title: d.title, issuedOn: d.issuedOn ?? "", expiresOn: d.expiresOn ?? "", note: d.note ?? "" }}
                  action={async (v) => { "use server"; return editDocumentAction(d.id, v); }}
                />
              )}
              {can.manage && (
                <ActionButton
                  size="sm"
                  variant="ghost"
                  label="Remove"
                  action={async () => { "use server"; return archiveDocumentAction(d.id); }}
                  confirm={{ title: `Remove ${d.title}?`, description: "It leaves the current list but stays in the history.", confirmLabel: "Remove", danger: true }}
                />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
