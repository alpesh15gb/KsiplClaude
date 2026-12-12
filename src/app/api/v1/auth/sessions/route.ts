import { prisma } from "@/lib/db";
import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import type { SessionInfo } from "@/shared/schemas";

// GET /api/v1/auth/sessions: my signed-in devices (web and app), newest first.
export const GET = authed(null, async (_req, { ctx }) => {
  const rows = await prisma.session.findMany({
    where: { userId: ctx.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: "desc" },
    take: 50,
  });
  const data: SessionInfo[] = rows.map((s) => ({
    id: s.id,
    channel: s.channel,
    deviceName: s.deviceName,
    userAgent: s.userAgent,
    ip: s.ip,
    createdAt: s.createdAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
    current: s.id === ctx.sessionId,
  }));
  return ok(data);
});
