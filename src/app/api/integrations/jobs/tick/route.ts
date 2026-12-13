// POST /api/integrations/jobs/tick: runs every scheduled job that is due
// (attendance recalculation, device health, task reminders and summaries, the
// nightly close). The app's built-in scheduler calls it every minute; to use an
// outside scheduler instead, set JOBS_SCHEDULER=off and JOBS_SECRET, and call
//   curl -fsS -X POST -H "Authorization: Bearer $JOBS_SECRET" https://<host>/api/integrations/jobs/tick
// every minute. ?job=nightly (or any job name, comma-separated) runs just those now.
// Without a valid key the route answers 404, so it can't be found by guessing.
import { jobsCallAllowed } from "@/lib/jobs/keys";
import { JOB_NAMES, runTick, type JobName } from "@/lib/jobs/tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// 300 s is the most Vercel's free plan allows; a self-hosted `next start` ignores it.
export const maxDuration = 300;

export async function POST(req: Request) {
  if (!jobsCallAllowed(req.headers.get("authorization"))) return new Response(null, { status: 404 });
  const asked = new URL(req.url).searchParams.get("job");
  const only = asked ? asked.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const bad = only.filter((j) => !JOB_NAMES.includes(j as JobName));
  if (bad.length) {
    return Response.json({ error: { code: "UNKNOWN_JOB", message: `job must be one of ${JOB_NAMES.join(", ")}` } }, { status: 400 });
  }
  const report = await runTick({ only: only as JobName[] });
  return Response.json(report, { status: report.locked ? 409 : 200 });
}

// Vercel Cron calls with GET and "Authorization: Bearer $CRON_SECRET"; CRON_SECRET alone
// is accepted (or set it to the same value as JOBS_SECRET). See vercel.json (free plan: once a day).
export const GET = POST;
