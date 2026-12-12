// Phone punch selfies: upload, link to the punch, and show to the people allowed to see them.
// The phone app uploads the photo first and gets an id, then sends that id with the punch. A selfie can be used for
// one punch only, by the person who took it, within SELFIE_TTL_MS. Who can see it: the employee, their managers
// (attendance.team over them), HR (attendance.all) and anyone who is an approver on that punch's approval request.
import "server-only";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { can } from "@/lib/rbac";
import type { AppContext } from "@/lib/auth/session";

type Db = PrismaClient | Prisma.TransactionClient;

export const SELFIE_MAX_BYTES = 1_500_000;
export const SELFIE_MIN_BYTES = 64;
/** How long an uploaded selfie stays usable for a punch. */
export const SELFIE_TTL_MS = 15 * 60_000;
/** Uploads per person per hour that aren't linked to a punch yet. */
export const SELFIE_UNUSED_LIMIT = 30;

export class SelfieError extends Error {
  constructor(
    public status: number,
    public code: "selfie_required" | "validation_failed" | "rate_limited" | "no_employee" | "forbidden" | "not_found",
    message: string,
  ) {
    super(message);
  }
}

/** The image type from the file's first bytes (never trust the declared type). */
export function sniffImage(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (
    bytes.length >= 12 &&
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === "RIFF" &&
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === "WEBP"
  )
    return "image/webp";
  return null;
}

export type SavedSelfie = { selfieId: string; expiresAt: string; mimeType: string; sizeBytes: number };

/** Stores a selfie for the signed-in employee. */
export async function saveSelfie(ctx: AppContext, input: { bytes: Uint8Array; capturedAt?: string | null }, db: Db = prisma): Promise<SavedSelfie> {
  const employeeId = ctx.actor.employeeId;
  if (!employeeId) throw new SelfieError(403, "no_employee", "Your account isn't linked to an employee record. Ask HR.");
  const { bytes } = input;
  if (bytes.byteLength > SELFIE_MAX_BYTES) throw new SelfieError(413, "validation_failed", "The selfie is too large. It can be at most 1.5 MB.");
  const mimeType = bytes.byteLength >= SELFIE_MIN_BYTES ? sniffImage(bytes) : null;
  if (!mimeType) throw new SelfieError(422, "validation_failed", "That isn't a photo we can use. Take the selfie again.");
  const since = new Date(Date.now() - 60 * 60_000);
  const unused = await db.attendancePunchSelfie.count({ where: { tenantId: ctx.tenant.id, employeeId, rawPunchId: null, createdAt: { gte: since } } });
  if (unused >= SELFIE_UNUSED_LIMIT) throw new SelfieError(429, "rate_limited", "Too many selfies without a punch. Wait a while and try again.");
  let capturedAt: Date | null = null;
  if (input.capturedAt) {
    const d = new Date(input.capturedAt);
    if (!Number.isNaN(d.getTime())) capturedAt = d;
  }
  const row = await db.attendancePunchSelfie.create({
    data: {
      tenantId: ctx.tenant.id,
      employeeId,
      uploadedByUserId: ctx.user.id,
      mimeType,
      sizeBytes: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      data: Buffer.from(bytes),
      capturedAt,
    },
    select: { id: true, createdAt: true },
  });
  return { selfieId: row.id, expiresAt: new Date(row.createdAt.getTime() + SELFIE_TTL_MS).toISOString(), mimeType, sizeBytes: bytes.byteLength };
}

/**
 * Checks that the selfie can go with this punch: the same person's, not used before and taken recently.
 * Returns the id, or throws a 422 selfie_required with what to do.
 */
export async function checkSelfieForPunch(tenantId: string, employeeId: string, selfieId: string, db: Db = prisma, now = new Date()): Promise<string> {
  const s = await db.attendancePunchSelfie.findFirst({ where: { id: selfieId, tenantId }, select: { id: true, employeeId: true, rawPunchId: true, createdAt: true } });
  if (!s || s.employeeId !== employeeId) throw new SelfieError(422, "selfie_required", "We couldn't find your selfie. Take it again and punch.");
  if (s.rawPunchId) throw new SelfieError(422, "selfie_required", "That selfie was already used for a punch. Take a new one.");
  if (now.getTime() - s.createdAt.getTime() > SELFIE_TTL_MS) throw new SelfieError(422, "selfie_required", "Your selfie is more than 15 minutes old. Take a new one.");
  return s.id;
}

/** Links the selfie to the punch it was taken for (inside the punch transaction). */
export async function linkSelfie(db: Db, tenantId: string, selfieId: string, rawPunchId: string) {
  const r = await db.attendancePunchSelfie.updateMany({ where: { id: selfieId, tenantId, rawPunchId: null }, data: { rawPunchId } });
  if (r.count !== 1) throw new SelfieError(422, "selfie_required", "That selfie was already used for a punch. Take a new one.");
}

/** Whether the signed-in person may see this selfie. */
export async function canViewSelfie(ctx: AppContext, s: { employeeId: string; rawPunchId: string | null }, db: Db = prisma): Promise<boolean> {
  const me = ctx.actor.employeeId;
  if (me && s.employeeId === me) return true;
  if (can(ctx.roles, "attendance.all")) return true;
  if (can(ctx.roles, "attendance.team") && ctx.actor.teamIds.has(s.employeeId)) return true;
  if (!me || !s.rawPunchId) return false;
  const det = await db.mobilePunchDetail.findFirst({ where: { tenantId: ctx.tenant.id, rawPunchId: s.rawPunchId }, select: { approvalRequestId: true } });
  if (!det?.approvalRequestId) return false;
  const step = await db.approvalStep.findFirst({ where: { tenantId: ctx.tenant.id, requestId: det.approvalRequestId, approverEmployeeId: me }, select: { id: true } });
  return !!step;
}

/** The photo, for someone allowed to see it. Unknown and not-allowed look the same (404). */
export async function readSelfie(ctx: AppContext, selfieId: string, db: Db = prisma): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(selfieId)) throw new SelfieError(404, "not_found", "That selfie wasn't found.");
  const s = await db.attendancePunchSelfie.findFirst({ where: { id: selfieId, tenantId: ctx.tenant.id } });
  if (!s || !(await canViewSelfie(ctx, s, db))) throw new SelfieError(404, "not_found", "That selfie wasn't found.");
  return { bytes: new Uint8Array(s.data), mimeType: s.mimeType };
}

/** Selfie ids by punch, for showing them beside punches. */
export async function selfiesForPunches(tenantId: string, rawPunchIds: string[], db: Db = prisma): Promise<Map<string, string>> {
  if (!rawPunchIds.length) return new Map();
  const rows = await db.attendancePunchSelfie.findMany({ where: { tenantId, rawPunchId: { in: rawPunchIds } }, select: { id: true, rawPunchId: true } });
  return new Map(rows.map((r) => [r.rawPunchId!, r.id]));
}

/** Web address of a selfie for the signed-in web app. */
export const selfieUrl = (selfieId: string) => `/attendance/selfies/${encodeURIComponent(selfieId)}`;

/** Deletes selfies that were never linked to a punch (nightly). */
export async function deleteUnusedSelfies(tenantId?: string, olderThanMs = 24 * 60 * 60_000, db: Db = prisma) {
  const r = await db.attendancePunchSelfie.deleteMany({
    where: { ...(tenantId ? { tenantId } : {}), rawPunchId: null, createdAt: { lt: new Date(Date.now() - olderThanMs) } },
  });
  return r.count;
}
