import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { loadMasters } from "@/lib/api/org";

// GET /api/v1/masters: active departments, designations, branches, legal
// entities, employment types and grades (id / name / code) for pickers.
export const GET = authed("org.view", async (_req, { ctx }) => ok(await loadMasters(ctx.tenant.id)));
