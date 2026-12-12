// My account: change password and signed-in devices. Functions take
// `(ctx, input)`, act only on the signed-in user's own rows, audit every
// change (never the password itself) and return a plain Result.
import "server-only";
import { z } from "zod";
import type { Channel } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/auth/password";
import { hit } from "@/lib/api/rate-limit";
import { fail, ok, parse, type Result } from "./org-common";

const changeSchema = z
  .object({
    currentPassword: z.string({ error: "Enter your current password." }).min(1, "Enter your current password.").max(200),
    newPassword: z.string({ error: "Enter a new password." }).min(1, "Enter a new password.").max(200, "Use up to 200 characters."),
    /** Web form only; the API sends just the two fields. */
    confirmPassword: z.string().max(200).optional(),
  })
  .superRefine((v, c) => {
    const problem = passwordProblem(v.newPassword);
    if (problem) c.addIssue({ code: "custom", path: ["newPassword"], message: problem });
    else if (v.newPassword === v.currentPassword) c.addIssue({ code: "custom", path: ["newPassword"], message: "Choose a password different from your current one." });
    if (v.confirmPassword !== undefined && v.confirmPassword !== v.newPassword)
      c.addIssue({ code: "custom", path: ["confirmPassword"], message: "The two new passwords don't match." });
  });
export type ChangePasswordInput = z.input<typeof changeSchema>;

export const TOO_MANY_PASSWORD_TRIES = "Too many tries. Wait 15 minutes and try again, or ask HR to reset your password.";

/**
 * Changes the signed-in user's password, clears "must change password" and
 * signs out every other device. The current session stays signed in.
 */
export async function changePassword(ctx: AppContext, input: ChangePasswordInput): Promise<Result<{ otherSessionsSignedOut: number }>> {
  const p = parse(changeSchema, input);
  if (!p.ok) return p;
  // Slows down guessing the current password from a stolen session.
  if (hit(`pwchange:${ctx.user.id}`, 5, 15 * 60_000) > 0)
    return fail(400, TOO_MANY_PASSWORD_TRIES);

  const user = await prisma.user.findFirst({ where: { id: ctx.user.id, tenantId: ctx.tenant.id }, select: { id: true, passwordHash: true, mustChangePassword: true } });
  if (!user) return fail(404, "We couldn't find your account. Sign in again.");
  const valid = user.passwordHash ? await verifyPassword(p.data.currentPassword, user.passwordHash) : false;
  if (!valid) {
    await audit(ctx, "auth.password.change_failed", "User", user.id, { after: { reason: "wrong_current_password" } });
    return fail(400, "Your current password isn't right.", { currentPassword: ["Your current password isn't right."] });
  }

  const now = new Date();
  const hash = await hashPassword(p.data.newPassword);
  const [, revoked] = await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash: hash, mustChangePassword: false, failedLoginCount: 0, lockedUntil: null } }),
    prisma.session.updateMany({ where: { userId: user.id, revokedAt: null, id: { not: ctx.sessionId } }, data: { revokedAt: now } }),
  ]);
  await audit(ctx, "auth.password.change", "User", user.id, {
    before: { mustChangePassword: user.mustChangePassword },
    after: { mustChangePassword: false, otherSessionsSignedOut: revoked.count },
  });
  return ok(
    { otherSessionsSignedOut: revoked.count },
    revoked.count ? `Password changed. You've been signed out on ${revoked.count} other ${revoked.count === 1 ? "device" : "devices"}.` : "Password changed.",
  );
}

export type DeviceRow = {
  id: string;
  channel: Channel;
  deviceName: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
};

/** A readable name from the device name or the browser's user agent. */
export function describeDevice(deviceName: string | null, userAgent: string | null, channel: Channel): string {
  if (deviceName?.trim()) return deviceName.trim();
  const ua = userAgent ?? "";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : null;
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : null;
  if (browser && os) return `${browser} on ${os}`;
  if (browser || os) return (browser ?? os)!;
  return channel === "API" ? "Mobile app" : "Web browser";
}

/** My signed-in devices, most recently used first. */
export async function listMySessions(ctx: AppContext): Promise<DeviceRow[]> {
  const rows = await prisma.session.findMany({
    where: { userId: ctx.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: "desc" },
    take: 50,
  });
  return rows
    .map((s) => ({
      id: s.id,
      channel: s.channel,
      deviceName: describeDevice(s.deviceName, s.userAgent, s.channel),
      userAgent: s.userAgent,
      ip: s.ip,
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      current: s.id === ctx.sessionId,
    }))
    .sort((a, b) => Number(b.current) - Number(a.current));
}

/** Sign out one of my devices (not this one: use Sign out for that). */
export async function revokeMySession(ctx: AppContext, input: { id: string }): Promise<Result<{ id: string }>> {
  const id = typeof input?.id === "string" ? input.id.slice(0, 40) : "";
  if (id === ctx.sessionId) return fail(400, "That's this device. Use Sign out in the profile menu instead.");
  const s = await prisma.session.findFirst({ where: { id, userId: ctx.user.id, revokedAt: null }, select: { id: true, deviceName: true, userAgent: true, channel: true } });
  if (!s) return fail(404, "That device is already signed out.");
  await prisma.session.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
  await audit(ctx, "auth.session.revoke", "Session", s.id, { after: { device: describeDevice(s.deviceName, s.userAgent, s.channel), channel: s.channel } });
  return ok({ id: s.id }, "Signed out on that device.");
}

/** Sign out everywhere except this device. */
export async function revokeOtherSessions(ctx: AppContext): Promise<Result<{ count: number }>> {
  const r = await prisma.session.updateMany({ where: { userId: ctx.user.id, revokedAt: null, id: { not: ctx.sessionId } }, data: { revokedAt: new Date() } });
  await audit(ctx, "auth.session.revoke_others", "User", ctx.user.id, { after: { count: r.count } });
  return ok({ count: r.count }, r.count ? `Signed out on ${r.count} other ${r.count === 1 ? "device" : "devices"}.` : "You weren't signed in anywhere else.");
}
