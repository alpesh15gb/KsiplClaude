// Back-fill of older punches from eBioServer, sent one day at a time by deploy/office/ebioserver-backfill.ps1
// on the office PC. Uses the webhook's secret path token; unknown tokens get a bare 404.
import { handleEbioBackfill } from "@/lib/attendance/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return handleEbioBackfill(req, token);
}

export async function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}
