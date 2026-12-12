// Scheduled attendance jobs, called by the platform's scheduler (cron) with
//   Authorization: Bearer $ATTENDANCE_JOBS_SECRET
//   POST ?task=recompute   every minute: computes days whose debounce has passed
//   POST ?task=nightly     once a night (after 02:00 IST): recomputes the last 7 days for everyone and deletes
//                          phone punch selfies that were uploaded but never used for a punch
//   POST ?task=health      every 10 minutes: marks silent devices and relays and raises HR alerts
// Without the secret set, the route answers 404 (jobs are off).
import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";
import { nightlyRecompute, processRecomputeQueue } from "@/lib/services/attendance/compute";
import { checkConnectionHealth } from "@/lib/services/attendance/health";
import { deleteUnusedSelfies } from "@/lib/services/attendance/selfies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorised(req: Request) {
  const secret = process.env.ATTENDANCE_JOBS_SECRET;
  if (!secret || secret.length < 24) return false;
  const got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(got), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!authorised(req)) return new Response(null, { status: 404 });
  const task = new URL(req.url).searchParams.get("task");
  if (task === "recompute") return Response.json(await processRecomputeQueue({ limit: 5000 }));
  if (task === "nightly") {
    const tenants = await prisma.tenant.findMany({ select: { id: true } });
    const out = [];
    for (const t of tenants) out.push({ tenantId: t.id, ...(await nightlyRecompute(t.id)), unusedSelfiesDeleted: await deleteUnusedSelfies(t.id) });
    return Response.json({ tenants: out });
  }
  if (task === "health") {
    const tenants = await prisma.tenant.findMany({ select: { id: true } });
    for (const t of tenants) await checkConnectionHealth(t.id);
    return Response.json({ ok: true });
  }
  return Response.json({ error: { code: "UNKNOWN_TASK", message: "task must be recompute, nightly or health" } }, { status: 400 });
}
