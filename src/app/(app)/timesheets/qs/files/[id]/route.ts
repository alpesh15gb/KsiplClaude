import { getContext } from "@/lib/auth/session";
import { run } from "@/lib/services/tasks/result";
import { attachmentFile } from "@/lib/services/tasks/qs-more";

export const dynamic = "force-dynamic";

/** Opens a file attached to a QS register item. PDFs and photos open in the browser; Excel and Word files download. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getContext();
  if (!ctx) return new Response("You're signed out. Sign in again and retry.", { status: 401 });
  const { id } = await params;
  const r = await run(() => attachmentFile(ctx, id.slice(0, 40)));
  if (!r.ok) return new Response(r.error, { status: r.status });
  const viewable = r.data.mimeType === "application/pdf" || r.data.mimeType.startsWith("image/");
  const download = !viewable || new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Uint8Array(r.data.bytes), {
    headers: {
      "Content-Type": r.data.mimeType,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${r.data.fileName.replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...(r.data.mimeType === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" }),
    },
  });
}
