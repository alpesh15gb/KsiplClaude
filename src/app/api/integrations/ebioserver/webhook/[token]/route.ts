// eBioServer real-time webhook. The engine checks the path token (unknown → bare 404), the allowed source
// addresses, decrypts the body when an AES key is set, stores punches idempotently, writes one WebhookDelivery
// and queues recomputes. Answers eBioServer's expected plain-text success word.
import { handleEbioWebhook } from "@/lib/attendance/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return handleEbioWebhook(req, token);
}

export async function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}
