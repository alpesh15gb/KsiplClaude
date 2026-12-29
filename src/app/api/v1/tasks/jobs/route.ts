import { createHash, timingSafeEqual } from "node:crypto";
import { ApiError, handler, ok, readBody } from "@/lib/api/http";
import { prisma } from "@/lib/db";
import { runTaskJobs } from "@/lib/services/tasks/jobs";
import { TaskJobRequestSchema, type TaskJobResponse } from "@/shared/tasks";

export const runtime = "nodejs";

const digest = (s: string) => createHash("sha256").update(s).digest();

// POST /api/v1/tasks/jobs {job: recurring|eod|md-daily|md-weekly|overdue|qs-alerts|all, tenantId?, at?, force?}
// Scheduled jobs, called by a cron, NOT the mobile app: needs the header
// x-cron-secret = TASKS_CRON_SECRET (503 when the server has none set). "all"
// runs whatever is due now in IST; every job is safe to repeat.
export const POST = handler(async (req) => {
  const secret = process.env.TASKS_CRON_SECRET;
  if (!secret) throw new ApiError(503, "internal", "Scheduled task jobs are switched off: set TASKS_CRON_SECRET on the server and send it as the x-cron-secret header.");
  const given = req.headers.get("x-cron-secret") ?? "";
  if (!given || !timingSafeEqual(digest(given), digest(secret))) throw new ApiError(401, "unauthenticated", "Missing or wrong x-cron-secret header.");
  const body = await readBody(req, TaskJobRequestSchema);
  if (body.tenantId && !(await prisma.tenant.findUnique({ where: { id: body.tenantId }, select: { id: true } }))) {
    throw new ApiError(404, "not_found", "That company wasn't found.");
  }
  const at = body.at ? new Date(body.at) : new Date();
  const tenants = await runTaskJobs(body.job, { tenantId: body.tenantId, now: at, force: body.force });
  return ok<TaskJobResponse>({ job: body.job, at: at.toISOString(), tenants });
});
