// Employee profile photos: HR adds one on the profile (choose or take a photo), in bulk (files named by
// employee code), or copies one of the person's recent phone punch selfies. One photo per person, kept in
// EmployeePhoto; Employee.photoUrl then points at /people/photos/{id}?v=..., so every avatar, the reports
// and the monthly photo sheet pick it up. Anyone signed in to the company may see a photo, like the directory.
import "server-only";
import { createHash } from "node:crypto";
import type { EmployeePhotoSource, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { sniffImage } from "@/lib/services/attendance/selfies";
export { codeFromFileName, matchPhotoFile } from "@/shared/photo-match";
import { fail, NO_ACCESS, NOT_FOUND, ok, writeAudit, type Result } from "@/lib/services/org-common";

type Db = PrismaClient | Prisma.TransactionClient;

/** The browser shrinks photos to a 480 px square JPEG first, so real uploads are far below this. */
export const PHOTO_MAX_BYTES = 600_000;
/** A punch selfie copied as it is can be larger (phones send up to 1.5 MB). */
export const PHOTO_SELFIE_MAX_BYTES = 1_500_000;
const MIN_BYTES = 64;
const ID = /^[A-Za-z0-9_-]{1,100}$/;

/** Web address of a person's photo. The version makes browsers fetch a new photo at once. */
export const photoUrlFor = (employeeId: string, sha256: string) => `/people/photos/${encodeURIComponent(employeeId)}?v=${sha256.slice(0, 10)}`;

export const canManagePhotos = (ctx: AppContext) => can(ctx.roles, "employee.manage");

async function employeeOf(db: Db, tenantId: string, employeeId: string) {
  if (!ID.test(employeeId)) return null;
  return db.employee.findFirst({ where: { id: employeeId, tenantId }, select: { id: true, code: true, fullName: true, photoUrl: true } });
}

/** Checks the bytes and returns the image type, or an error message for the person. */
export function checkPhotoBytes(bytes: Uint8Array, max = PHOTO_MAX_BYTES): { ok: true; mimeType: string } | { ok: false; status: 400; error: string } {
  if (bytes.byteLength > max) return { ok: false, status: 400, error: `That photo is too large. It can be at most ${Math.round(max / 1000)} KB.` };
  const mimeType = bytes.byteLength >= MIN_BYTES ? sniffImage(bytes) : null;
  if (!mimeType) return { ok: false, status: 400, error: "That file isn't a JPEG, PNG or WebP photo." };
  return { ok: true, mimeType };
}

/** Saves (or replaces) a person's photo and points their profile at it. */
export async function savePhoto(
  ctx: AppContext,
  employeeId: string,
  bytes: Uint8Array,
  opts: { source?: EmployeePhotoSource; selfieId?: string | null; max?: number } = {},
  db: PrismaClient = prisma,
): Promise<Result<{ photoUrl: string }>> {
  if (!canManagePhotos(ctx)) return fail(403, NO_ACCESS);
  const emp = await employeeOf(db, ctx.tenant.id, employeeId);
  if (!emp) return fail(404, NOT_FOUND);
  const check = checkPhotoBytes(bytes, opts.max);
  if (!check.ok) return fail(check.status, check.error);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const photoUrl = photoUrlFor(emp.id, sha256);
  const data = {
    mimeType: check.mimeType,
    sizeBytes: bytes.byteLength,
    sha256,
    data: Buffer.from(bytes),
    source: opts.source ?? "UPLOAD",
    selfieId: opts.selfieId ?? null,
    uploadedByUserId: ctx.user.id,
  };
  await db.$transaction([
    db.employeePhoto.upsert({ where: { employeeId: emp.id }, create: { tenantId: ctx.tenant.id, employeeId: emp.id, ...data }, update: data }),
    db.employee.update({ where: { id: emp.id }, data: { photoUrl } }),
  ]);
  await writeAudit(ctx, "employee.photo.set", "Employee", emp.id, { after: { source: data.source, sizeBytes: data.sizeBytes } });
  return ok({ photoUrl });
}

/** Removes a person's photo; their initials show again. */
export async function removePhoto(ctx: AppContext, employeeId: string, db: PrismaClient = prisma): Promise<Result<{ removed: boolean }>> {
  if (!canManagePhotos(ctx)) return fail(403, NO_ACCESS);
  const emp = await employeeOf(db, ctx.tenant.id, employeeId);
  if (!emp) return fail(404, NOT_FOUND);
  const r = await db.employeePhoto.deleteMany({ where: { tenantId: ctx.tenant.id, employeeId: emp.id } });
  await db.employee.update({ where: { id: emp.id }, data: { photoUrl: null } });
  if (r.count) await writeAudit(ctx, "employee.photo.remove", "Employee", emp.id);
  return ok({ removed: r.count > 0 });
}

/** The photo bytes for anyone signed in to the same company. Unknown ids are 404. */
export async function readPhoto(ctx: AppContext, employeeId: string, db: Db = prisma): Promise<{ bytes: Uint8Array; mimeType: string; sha256: string } | null> {
  if (!ID.test(employeeId)) return null;
  const p = await db.employeePhoto.findFirst({ where: { tenantId: ctx.tenant.id, employeeId }, select: { data: true, mimeType: true, sha256: true } });
  return p ? { bytes: new Uint8Array(p.data), mimeType: p.mimeType, sha256: p.sha256 } : null;
}

/** The person's most recent punch selfies, for HR to pick one as the profile photo. */
export async function recentSelfies(ctx: AppContext, employeeId: string, take = 8, db: Db = prisma): Promise<{ id: string; takenAt: string }[]> {
  if (!canManagePhotos(ctx) || !can(ctx.roles, "attendance.all") || !ID.test(employeeId)) return [];
  const rows = await db.attendancePunchSelfie.findMany({
    where: { tenantId: ctx.tenant.id, employeeId, rawPunchId: { not: null } },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, createdAt: true, capturedAt: true },
  });
  return rows.map((r) => ({ id: r.id, takenAt: (r.capturedAt ?? r.createdAt).toISOString() }));
}

/** Copies one of the person's own punch selfies as their profile photo. */
export async function setSelfieAsPhoto(ctx: AppContext, employeeId: string, selfieId: string, db: PrismaClient = prisma): Promise<Result<{ photoUrl: string }>> {
  if (!canManagePhotos(ctx) || !can(ctx.roles, "attendance.all")) return fail(403, NO_ACCESS);
  if (!ID.test(selfieId)) return fail(404, "That selfie wasn't found.");
  const s = await db.attendancePunchSelfie.findFirst({ where: { id: selfieId, tenantId: ctx.tenant.id, employeeId, rawPunchId: { not: null } }, select: { id: true, data: true } });
  if (!s) return fail(404, "That selfie wasn't found.");
  return savePhoto(ctx, employeeId, new Uint8Array(s.data), { source: "SELFIE", selfieId: s.id, max: PHOTO_SELFIE_MAX_BYTES }, db);
}

export type PhotoRosterRow = { id: string; code: string; biometricCode: string | null; name: string; designation: string | null; branch: string | null; hasPhoto: boolean; photoUrl: string | null };

/** Everyone on the books, for the bulk page to match file names against codes. */
export async function photoRoster(ctx: AppContext, db: Db = prisma): Promise<Result<PhotoRosterRow[]>> {
  if (!canManagePhotos(ctx)) return fail(403, NO_ACCESS);
  const rows = await db.employee.findMany({
    where: { tenantId: ctx.tenant.id, status: { notIn: ["EXITED"] } },
    select: { id: true, code: true, biometricCode: true, fullName: true, photoUrl: true, designation: { select: { name: true } }, branch: { select: { name: true } } },
    orderBy: { code: "asc" },
  });
  return ok(rows.map((r) => ({ id: r.id, code: r.code, biometricCode: r.biometricCode, name: r.fullName, designation: r.designation?.name ?? null, branch: r.branch?.name ?? null, hasPhoto: !!r.photoUrl, photoUrl: r.photoUrl })));
}

