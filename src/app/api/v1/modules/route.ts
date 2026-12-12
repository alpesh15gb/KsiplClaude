import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { modulesFor } from "@/lib/api/modules";

// GET /api/v1/modules: which modules are live vs coming soon, and whether I have access.
export const GET = authed(null, async (_req, { ctx }) => ok({ modules: modulesFor(ctx.roles) }));
