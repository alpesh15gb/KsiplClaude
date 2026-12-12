import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { buildMe } from "@/lib/api/me";

// GET /api/v1/me: who I am, what I can do, my team, branch and the mobile nav hint.
export const GET = authed(null, async (_req, { ctx }) => ok(await buildMe(ctx)));
