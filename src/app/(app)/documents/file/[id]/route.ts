import { getContext } from "@/lib/auth/session";
import { documentFile } from "@/lib/services/documents";

export const dynamic = "force-dynamic";

/** Opens a document for people allowed to see it. Only PDFs and photos are ever stored. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getContext();
  if (!ctx) return new Response("You're signed out. Sign in again and retry.", { status: 401 });
  const { id } = await params;
  const r = await documentFile(ctx, id);
  if (!r.ok) return new Response(r.error, { status: r.status });
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Uint8Array(r.data.bytes), {
    headers: {
      "Content-Type": r.data.mimeType,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${r.data.fileName.replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      // Browsers' PDF viewers don't run under a sandbox policy, so only photos get one.
      ...(r.data.mimeType === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" }),
    },
  });
}
