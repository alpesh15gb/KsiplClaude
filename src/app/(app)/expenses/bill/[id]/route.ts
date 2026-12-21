import { getContext } from "@/lib/auth/session";
import { claimReceipt } from "@/lib/services/expenses";

export const dynamic = "force-dynamic";

/** Opens the bill attached to a claim, for people allowed to see the claim. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getContext();
  if (!ctx) return new Response("You're signed out. Sign in again and retry.", { status: 401 });
  const { id } = await params;
  const r = await claimReceipt(ctx, id);
  if (!r.ok) return new Response(r.error, { status: r.status });
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Uint8Array(r.data.bytes), {
    headers: {
      "Content-Type": r.data.mime,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${r.data.name.replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...(r.data.mime === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" }),
    },
  });
}
