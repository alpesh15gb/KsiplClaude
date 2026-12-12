import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/services/leave/api";
import { getBalances } from "@/lib/services/leave/balances";
import { LEAVE_ANY } from "../_perm";

// GET /api/v1/leave/types → the leave types I can apply for, with the rules the apply form needs
export const GET = authed(LEAVE_ANY, async (_req, { ctx }) => {
  const r = unwrap(await getBalances(ctx, {}));
  return ok(
    r.data.cards.map((c) => ({
      id: c.leaveTypeId, code: c.code, name: c.name, colour: c.colour, category: c.category, isPaid: c.isPaid, kind: c.kind,
      available: c.available, eligible: c.eligible, ineligibleReason: c.ineligibleReason, perEventDays: c.perEventDays,
      halfDayAllowed: c.rules.halfDayAllowed, reasonRequired: c.rules.reasonRequired, noticeDays: c.rules.noticeDays, docRequiredAboveDays: c.rules.docRequiredAboveDays,
    })),
  );
});
