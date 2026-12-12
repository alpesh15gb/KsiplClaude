import { prisma } from "@/lib/db";
import { audit } from "@/lib/auth/session";
import { notFound, ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import type { SignedOut } from "@/shared/schemas";

// DELETE /api/v1/auth/sessions/:id: sign out one of my devices.
export const DELETE = authed<{ id: string }>(null, async (_req, { ctx, params }) => {
  const session = await prisma.session.findFirst({
    where: { id: params.id, userId: ctx.user.id, revokedAt: null },
    select: { id: true, deviceName: true, channel: true },
  });
  if (!session) throw notFound("That device");
  await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
  await audit(ctx, "auth.session.revoke", "Session", session.id, {
    after: { deviceName: session.deviceName, channel: session.channel, current: session.id === ctx.sessionId },
  });
  return ok<SignedOut>({ signedOut: true });
});
