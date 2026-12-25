import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/api/result";
import { markSiteDay, siteDay } from "@/lib/services/contractors/daily";
import { ContractDayMarkRequestSchema } from "@/shared/schemas";

// GET /api/v1/contractors/day?date=YYYY-MM-DD (default today, IST)
// Contract workers on the sites I may see, with each one's mark for the day and the
// counts per site. Site supervisors see only the sites they manage.
export const GET = authed(null, async (req, { ctx }) => ok(unwrap(await siteDay(ctx, req.nextUrl.searchParams.get("date")))));

// POST /api/v1/contractors/day { date, marks: [{ workerId, mark: "P"|"H"|"A"|"W"|"" }] }
// Marks one day for site supervisors and HR. A mark replaces what the machine filled.
export const POST = authed(null, async (req, { ctx }) => {
  const body = await readBody(req, ContractDayMarkRequestSchema);
  return ok(unwrap(await markSiteDay(ctx, body)));
});
