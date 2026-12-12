// On-site relay agent → cloud (packages/attendance-engine docs/relay.md). Signed envelopes (HMAC with the
// relay's secret, nonce, timestamp); the engine verifies, stores punches and answers a RelayAck.
import { handleRelayIngest } from "@/lib/attendance/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => handleRelayIngest(req);
