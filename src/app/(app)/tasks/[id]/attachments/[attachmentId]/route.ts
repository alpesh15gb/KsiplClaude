import { getContext } from "@/lib/auth/session";
import { readAttachment, TaskError } from "@/lib/services/tasks/tasks";

// Download (or inline view) of a task attachment, authenticated by the session
// cookie. readAttachment() checks that the viewer can see the task. Only plain
// photo types and PDF open inline; everything else downloads, and the response
// is sandboxed so an uploaded file can never run script on this origin.
const INLINE = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;

export async function GET(request: Request, { params }: { params: Promise<{ id: string; attachmentId: string }> }) {
  const { id, attachmentId } = await params;
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in to open this file.", { status: 401 });
  let file;
  try {
    file = await readAttachment(ctx, attachmentId);
  } catch (e) {
    if (e instanceof TaskError) return new Response(e.message, { status: e.status === 403 ? 403 : 404 });
    throw e;
  }
  if (file.taskId !== id || !file.data) return new Response("That file isn't available.", { status: 404 });

  const download = new URL(request.url).searchParams.get("download") === "1";
  const inline = !download && INLINE.test(file.mimeType);
  const ascii = file.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "file";
  const disposition = `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`;

  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": inline ? file.mimeType : "application/octet-stream",
      "Content-Length": String(file.data.byteLength),
      "Content-Disposition": disposition,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
