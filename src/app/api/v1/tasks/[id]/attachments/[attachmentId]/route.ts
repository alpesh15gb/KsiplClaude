import { ApiError } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { readAttachment } from "@/lib/services/tasks/tasks";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { TASKS_REPORT_VIEW } from "@/lib/modules/tasks";

export const runtime = "nodejs";

const INLINE = /^(image\/(png|jpe?g|gif|webp|heic|heif)|application\/pdf)$/i;

function disposition(kind: "inline" | "attachment", name: string) {
  const ascii = name.replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 150) || "file";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name.slice(0, 150))}`;
}

// GET /api/v1/tasks/:id/attachments/:attachmentId: the file's bytes (Bearer
// token required, same visibility as the task). Images and PDFs are inline.
export const GET = authed<{ id: string; attachmentId: string }>(["tasks.self", "tasks.assign", "tasks.viewAll", TASKS_REPORT_VIEW], async (_req, { ctx, params }) => {
  const a = await call(() => readAttachment(ctx, params.attachmentId));
  if (a.taskId !== params.id) throw new ApiError(404, "not_found", "That file wasn't found.");
  if (!a.data) throw new ApiError(404, "not_found", "This file is kept in the document store and can't be downloaded here yet.");
  const bytes = new Uint8Array(a.data);
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": a.mimeType || "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": disposition(INLINE.test(a.mimeType) ? "inline" : "attachment", a.fileName),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});
