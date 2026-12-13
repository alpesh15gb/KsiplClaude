"use client";

// Files and proof on the task detail page: photo thumbnails with capture
// time and location, other files as rows with a download link, and upload
// buttons (photos are compressed on the device first).
import * as React from "react";
import { Camera, Download, FileText, MapPin, Paperclip } from "lucide-react";
import { cn } from "@/lib/utils";
import { SectionTitle } from "./task-ui";
import { FileThumb, TaskUploadButtons, isImage } from "./task-upload";
import { fileSize, formatDateTime } from "./task-model";

export type FileVM = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  purpose: "PROOF" | "REFERENCE";
  capturedAt: string | null;
  gpsLat: number | null;
  gpsLng: number | null;
  fromCamera: boolean;
  uploadedBy: string | null;
  createdAt: string;
};

function FileGroup({ taskId, title, icon, files }: { taskId: string; title: string; icon: React.ReactNode; files: FileVM[] }) {
  const photos = files.filter((f) => isImage(f.mimeType));
  const others = files.filter((f) => !isImage(f.mimeType));
  return (
    <div className="flex flex-col gap-2">
      <span className="inline-flex items-center gap-1.5 text-xs font-medium tracking-wide text-fg-muted uppercase">
        {icon}
        {title}
      </span>
      {photos.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {photos.map((f) => (
            <li key={f.id} className="flex min-w-0 flex-col gap-1">
              <FileThumb taskId={taskId} file={f} size="fill" />
              <span className="truncate text-[11px] text-fg-muted tnum" title={[f.uploadedBy, formatDateTime(f.capturedAt ?? f.createdAt)].filter(Boolean).join(" · ")}>
                {formatDateTime(f.capturedAt ?? f.createdAt, false)}
              </span>
              {f.gpsLat !== null && f.gpsLng !== null && (
                <span className="inline-flex items-center gap-0.5 truncate text-[11px] text-fg-muted tnum" title="Location saved with the photo">
                  <MapPin className="size-3 shrink-0" aria-hidden />
                  {f.gpsLat.toFixed(4)}, {f.gpsLng.toFixed(4)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-[10px] border border-border">
          {others.map((f) => (
            <li key={f.id}>
              <a href={`/tasks/${taskId}/attachments/${f.id}?download=1`} className="flex min-h-14 items-center gap-3 px-3 py-2 hover:bg-subtle">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-[6px] bg-subtle text-fg-muted">
                  <FileText className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{f.fileName}</span>
                  <span className="block truncate text-xs text-fg-muted tnum">
                    {fileSize(f.sizeBytes)} · {f.uploadedBy ?? "Someone"} · {formatDateTime(f.createdAt, false)}
                  </span>
                </span>
                <Download className="size-4 shrink-0 text-fg-muted" aria-label="Download" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function TaskFiles({
  taskId,
  files,
  canUpload,
  proofRequired,
  cameraOnly,
  isAssignee,
  open,
}: {
  taskId: string;
  files: FileVM[];
  canUpload: boolean;
  proofRequired: boolean;
  cameraOnly: boolean;
  isAssignee: boolean;
  open: boolean;
}) {
  const proofs = files.filter((f) => f.purpose === "PROOF");
  const refs = files.filter((f) => f.purpose === "REFERENCE");
  if (!files.length && !canUpload) return null;
  const full = files.length >= 10;
  return (
    <section className="flex flex-col gap-4">
      <SectionTitle title={proofRequired ? "Proof and files" : "Files"} meta={files.length ? files.length : undefined} />
      {proofRequired && proofs.length === 0 && (
        <p className={cn("flex items-center gap-2 rounded-[10px] border border-dashed px-3 py-2.5 text-sm", open ? "border-warning/50 bg-warning-soft/50" : "border-border text-fg-muted")}>
          <Camera className="size-4 shrink-0 text-warning" aria-hidden />
          {open ? (isAssignee ? "Add a photo as proof before marking this done." : "A proof photo is needed before this can be marked done.") : "No proof was attached."}
        </p>
      )}
      {proofs.length > 0 && <FileGroup taskId={taskId} title="Proof" icon={<Camera className="size-3.5" aria-hidden />} files={proofs} />}
      {refs.length > 0 && <FileGroup taskId={taskId} title="Reference" icon={<Paperclip className="size-3.5" aria-hidden />} files={refs} />}
      {!files.length && !proofRequired && <p className="text-sm text-fg-muted">No files yet. Drawings, BOQs and site photos can go here.</p>}
      {canUpload && !full && (
        <TaskUploadButtons
          taskId={taskId}
          purpose={isAssignee && (proofRequired || open) ? "PROOF" : "REFERENCE"}
          cameraOnly={cameraOnly && isAssignee && proofRequired}
          withLocation={isAssignee}
          onUploaded={() => undefined}
        />
      )}
      {full && <p className="text-xs text-fg-muted">This task has the most files allowed (10).</p>}
    </section>
  );
}
