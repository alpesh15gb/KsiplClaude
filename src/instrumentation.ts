// Runs once when the server starts. It switches on the built-in job scheduler
// (attendance recalculation, device health, task reminders, nightly close):
//   JOBS_SCHEDULER=internal  always on
//   JOBS_SCHEDULER=off       off (use an outside cron on /api/integrations/jobs/tick)
//   not set                  on in production (`next start`), off in `next dev`
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const mode = process.env.JOBS_SCHEDULER ?? (process.env.NODE_ENV === "production" ? "internal" : "off");
  if (mode !== "internal") return;
  const { startInternalScheduler } = await import("./lib/jobs/internal-scheduler");
  startInternalScheduler();
}
