import { API_VERSION } from "@/shared/schemas";

// Liveness check for the mobile app and uptime monitors. No auth, no DB.
export function GET() {
  return Response.json(
    { ok: true, version: API_VERSION, api: "v1", time: new Date().toISOString() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
