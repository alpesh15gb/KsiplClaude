// Authentication logic, independent of Next.js so it can be tested directly.
import { createHash, randomBytes, randomInt } from "node:crypto";
import type { User, Channel } from "@prisma/client";
import { prisma } from "@/lib/db";
import { verifyPassword } from "./password";
import { parseIdentifier, normalizePhone } from "./identifier";

export const SESSION_TTL_DAYS = 30;
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
export const OTP_TTL_MINUTES = 5;
export const OTP_MAX_ATTEMPTS = 5;

export type LoginResult =
  | { ok: true; user: User; token: string }
  | { ok: false; error: string };

// One message for unknown user and wrong password, so the form can't be used
// to find out which emails/phones have accounts.
export const BAD_CREDENTIALS = "That email/mobile and password don't match. Check them and try again.";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function findUserByIdentifier(identifier: string) {
  const id = parseIdentifier(identifier);
  if (!id) return null;
  return id.kind === "email"
    ? prisma.user.findUnique({ where: { email: id.value } })
    : prisma.user.findUnique({ where: { phone: id.value } });
}

export type RequestMeta = { userAgent?: string; ip?: string; channel?: Channel; deviceName?: string };

async function auditAuth(action: string, user: User | null, meta: RequestMeta, extra?: Record<string, unknown>) {
  await prisma.auditLog.create({
    data: {
      tenantId: user?.tenantId ?? null,
      userId: user?.id ?? null,
      action,
      entityType: "User",
      entityId: user?.id ?? null,
      afterJson: extra ? JSON.parse(JSON.stringify(extra)) : undefined,
      ip: meta.ip?.slice(0, 64),
      userAgent: meta.userAgent?.slice(0, 300),
      channel: meta.channel ?? "WEB",
    },
  });
}

export async function createSession(user: User, meta: RequestMeta = {}) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000);
  await prisma.session.create({
    data: {
      tokenHash: hashToken(token),
      userId: user.id,
      channel: meta.channel ?? "WEB",
      deviceName: meta.deviceName?.slice(0, 100),
      userAgent: meta.userAgent?.slice(0, 300),
      ip: meta.ip?.slice(0, 64),
      expiresAt,
    },
  });
  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date(), failedLoginCount: 0, lockedUntil: null },
  });
  return { token, expiresAt };
}

export async function loginWithPassword(
  identifier: string,
  password: string,
  meta: RequestMeta = {},
): Promise<LoginResult> {
  if (!identifier.trim() || !password) return { ok: false, error: "Enter your email or mobile number and password." };
  if (!parseIdentifier(identifier)) return { ok: false, error: "Enter a valid email address or 10-digit mobile number." };

  const user = await findUserByIdentifier(identifier);
  if (!user) {
    // Same bcrypt cost as a real check, so response time doesn't reveal whether the account exists.
    await verifyPassword(password, DUMMY_HASH);
    await auditAuth("auth.login.failed", null, meta, { reason: "unknown_identifier" });
    return { ok: false, error: BAD_CREDENTIALS };
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await auditAuth("auth.login.failed", user, meta, { reason: "locked" });
    return { ok: false, error: `Too many wrong attempts. Try again after ${LOCK_MINUTES} minutes, or ask HR to reset your password.` };
  }

  const valid = user.passwordHash ? await verifyPassword(password, user.passwordHash) : false;
  if (!valid) {
    // A lock that has run out gives a fresh set of attempts.
    const lockExpired = user.lockedUntil !== null && user.lockedUntil <= new Date();
    const failed = (lockExpired ? 0 : user.failedLoginCount) + 1;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: failed,
        lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      },
    });
    await auditAuth("auth.login.failed", user, meta, { reason: "bad_password", failedCount: failed });
    return { ok: false, error: BAD_CREDENTIALS };
  }

  if (!user.isActive) return { ok: false, error: "Your account is switched off. Please contact HR." };
  if (await hasExited(user.employeeId)) return { ok: false, error: "Your employment record is closed, so this login no longer works. Please contact HR." };

  const { token } = await createSession(user, meta);
  await auditAuth("auth.login.success", user, meta, { method: "password" });
  return { ok: true, user, token };
}

// bcrypt hash of a random string, used only to equalise timing for unknown accounts.
const DUMMY_HASH = "$2b$10$g.zf995yOx2AdXNYMgD9oeSANcXOnuU5dUg/KQcazr28HTvrBMNVq";

async function hasExited(employeeId: string | null) {
  if (!employeeId) return false;
  const e = await prisma.employee.findUnique({ where: { id: employeeId }, select: { status: true } });
  return e?.status === "EXITED";
}

/** Returns the session + user for a cookie token, or null if missing/expired/revoked. */
export async function getSessionByToken(token: string | undefined | null) {
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt < new Date() || !session.user.isActive) return null;
  // Sliding expiry: touch at most once an hour.
  if (Date.now() - session.lastSeenAt.getTime() > 3600_000) {
    await prisma.session.update({
      where: { id: session.id },
      data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000) },
    });
  }
  return session;
}

export async function revokeSession(token: string) {
  await prisma.session.updateMany({ where: { tokenHash: hashToken(token), revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function revokeAllSessions(userId: string) {
  await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

// ─── Mobile OTP (stub) ─────────────────────────────────────────────────────
// Codes go out by SMS through the company's provider (Settings > Messages,
// services/messaging). Without one, requestOtp() says so plainly instead of
// pretending a code was sent. OTP_DEV_ECHO=true (never in production) shows the
// code on screen for local testing, with or without a provider.

const devEcho = () => process.env.OTP_DEV_ECHO === "true" && process.env.NODE_ENV !== "production";
export const OTP_NOT_SET_UP = "Sign-in by SMS code isn't set up for your company yet. Use your password, or ask HR to reset it.";

async function deliverOtp(tenantId: string, phone: string, code: string) {
  if (devEcho()) console.info(`[otp-dev] Login code for ${phone.slice(0, 2)}******${phone.slice(-2)}: ${code}`);
  const { sendOtpSms } = await import("@/lib/services/messaging");
  await sendOtpSms(tenantId, phone, code);
}

export async function requestOtp(rawPhone: string): Promise<{ ok: true; devCode?: string } | { ok: false; error: string; notSetUp?: boolean }> {
  const phone = normalizePhone(rawPhone);
  if (!phone) return { ok: false, error: "Enter a valid 10-digit mobile number." };
  const recent = await prisma.otpRequest.count({
    where: { phone, createdAt: { gt: new Date(Date.now() - 10 * 60_000) } },
  });
  if (recent >= 3) return { ok: false, error: "Too many codes requested. Wait 10 minutes and try again." };

  if (!devEcho()) {
    const { otpSignInAvailable } = await import("@/lib/services/messaging");
    if (!(await otpSignInAvailable())) return { ok: false, error: OTP_NOT_SET_UP, notSetUp: true };
  }
  const user = await prisma.user.findUnique({ where: { phone } });
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  // Always store a request (even for unknown numbers) so the response doesn't reveal who has an account.
  await prisma.otpRequest.create({
    data: { phone, codeHash: hashToken(code), expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000) },
  });
  if (user?.isActive) await deliverOtp(user.tenantId, phone, code);
  const echo = devEcho() && user?.isActive;
  return { ok: true, devCode: echo ? code : undefined };
}

export async function verifyOtp(rawPhone: string, code: string, meta: RequestMeta = {}): Promise<LoginResult> {
  const phone = normalizePhone(rawPhone);
  if (!phone || !/^[0-9]{6}$/.test(code.trim())) return { ok: false, error: "Enter the 6-digit code." };
  const req = await prisma.otpRequest.findFirst({
    where: { phone, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!req || req.expiresAt < new Date()) return { ok: false, error: "That code has expired. Request a new one." };
  if (req.attempts >= OTP_MAX_ATTEMPTS) return { ok: false, error: "Too many wrong codes. Request a new one." };
  if (req.codeHash !== hashToken(code.trim())) {
    await prisma.otpRequest.update({ where: { id: req.id }, data: { attempts: { increment: 1 } } });
    return { ok: false, error: "That code isn't right. Check the SMS and try again." };
  }
  await prisma.otpRequest.update({ where: { id: req.id }, data: { consumedAt: new Date() } });
  const user = await prisma.user.findUnique({ where: { phone } });
  if (!user || !user.isActive) return { ok: false, error: "No active account uses this mobile number. Please contact HR." };
  if (await hasExited(user.employeeId)) return { ok: false, error: "Your employment record is closed, so this login no longer works. Please contact HR." };
  const { token } = await createSession(user, meta);
  await auditAuth("auth.login.success", user, meta, { method: "otp" });
  return { ok: true, user, token };
}
