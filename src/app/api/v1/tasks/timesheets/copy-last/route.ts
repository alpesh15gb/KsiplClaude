import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { istDateKey } from "@/lib/services/tasks/core";
import { copyLastPeriod } from "@/lib/services/tasks/timesheets";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { TimesheetDateRequestSchema } from "@/shared/tasks";

// POST /api/v1/tasks/timesheets/copy-last {date?}: copies last week's rows (with
// hours) onto the same weekdays of the week containing `date` (default today).
// Days that would break a rule (future, leave, 24 h cap) are skipped.
export const POST = authed("timesheet.self", async (req, { ctx }) => {
  const body = await readBody(req, TimesheetDateRequestSchema);
  const r = await call(() => copyLastPeriod(ctx, body.date ?? istDateKey(new Date())));
  return ok({ copied: r.copied, message: r.copied ? `Copied ${r.copied} entr${r.copied === 1 ? "y" : "ies"} from last week.` : "Nothing could be copied." });
});
