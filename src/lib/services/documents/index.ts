// Employee documents: upload (stored encrypted), verify, replace, download, and
// expiry tracking with reminders. See src/lib/modules/documents.ts for access.
import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { EmployeeDocument, EmployeeDocumentStatus, EmployeeDocumentType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { decryptBytes, encryptBytes } from "@/lib/crypto";
import { DOCUMENTS_MANAGE, DOCUMENTS_SELF, DOCUMENTS_TEAM, DOCUMENTS_VIEW } from "@/lib/modules/documents";
import { ACTIVE_STATUSES, fail, NO_ACCESS, NOT_FOUND, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import { notify } from "@/lib/services/tasks/notify";

export const DOC_MAX_BYTES = 5 * 1024 * 1024;

export const DOC_TYPE_LABEL: Record<EmployeeDocumentType, string> = {
  AADHAAR: "Aadhaar card",
  PAN: "PAN card",
  PASSPORT: "Passport",
  DRIVING_LICENCE: "Driving licence",
  VOTER_ID: "Voter ID",
  PHOTO: "Photograph",
  EDUCATION: "Education certificate",
  EXPERIENCE: "Experience letter",
  OFFER_LETTER: "Offer letter",
  APPOINTMENT_LETTER: "Appointment letter",
  RELIEVING_LETTER: "Relieving letter",
  BANK_PROOF: "Bank proof (cheque or passbook)",
  MEDICAL_FITNESS: "Medical fitness certificate",
  POLICE_VERIFICATION: "Police verification",
  TRADE_LICENCE: "Trade licence or competency certificate",
  SAFETY_TRAINING: "Safety training certificate",
  VISA_WORK_PERMIT: "Visa or work permit",
  OTHER: "Other",
};
export const DOC_TYPES = Object.keys(DOC_TYPE_LABEL) as EmployeeDocumentType[];

/** Types that usually carry an expiry date (the form asks for one). */
export const EXPIRING_TYPES = new Set<EmployeeDocumentType>(["PASSPORT", "DRIVING_LICENCE", "MEDICAL_FITNESS", "POLICE_VERIFICATION", "TRADE_LICENCE", "SAFETY_TRAINING", "VISA_WORK_PERMIT"]);

export const STATUS_LABEL: Record<EmployeeDocumentStatus, string> = { PENDING: "Waiting for HR", VERIFIED: "Verified", REJECTED: "Sent back" };

// ─── Access ─────────────────────────────────────────────────────────────────

export type DocAccess = { manage: boolean; view: boolean; team: boolean; self: boolean };
export function documentAccess(ctx: AppContext): DocAccess {
  const manage = can(ctx.roles, DOCUMENTS_MANAGE);
  return {
    manage,
    view: manage || can(ctx.roles, DOCUMENTS_VIEW),
    team: can(ctx.roles, DOCUMENTS_TEAM) && ctx.actor.teamIds.size > 0,
    self: can(ctx.roles, DOCUMENTS_SELF) && !!ctx.actor.employeeId,
  };
}

/** What the actor may do with one employee's documents. */
function scopeFor(ctx: AppContext, employeeId: string) {
  const a = documentAccess(ctx);
  const own = a.self && ctx.actor.employeeId === employeeId;
  const team = a.team && ctx.actor.teamIds.has(employeeId);
  return { list: a.view || own || team, files: a.view || own, upload: a.manage || own, manage: a.manage };
}

// ─── Dates ──────────────────────────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const key = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const fromKey = (k: string) => new Date(`${k}T00:00:00.000Z`);
export const todayIST = (now = new Date()) => new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
function addDays(k: string, n: number) {
  const d = fromKey(k);
  d.setUTCDate(d.getUTCDate() + n);
  return key(d)!;
}
const daysBetween = (from: string, to: string) => Math.round((fromKey(to).getTime() - fromKey(from).getTime()) / 86_400_000);

export type ExpiryState = "none" | "ok" | "soon" | "due" | "expired";
/** soon = within 60 days, due = within 30 days. */
export function expiryState(expiresOn: string | null, today = todayIST()): ExpiryState {
  if (!expiresOn) return "none";
  if (expiresOn < today) return "expired";
  const left = daysBetween(today, expiresOn);
  return left <= 30 ? "due" : left <= 60 ? "soon" : "ok";
}

// ─── File checks ────────────────────────────────────────────────────────────

/** The real type from the first bytes; the declared type and name are not trusted. */
export function sniffDocument(b: Uint8Array): { mime: string; ext: string } | null {
  if (b.length >= 5 && String.fromCharCode(b[0], b[1], b[2], b[3], b[4]) === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (b.length >= 12 && String.fromCharCode(b[0], b[1], b[2], b[3]) === "RIFF" && String.fromCharCode(b[8], b[9], b[10], b[11]) === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}

function safeName(name: string, ext: string) {
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[^A-Za-z0-9 ._()-]+/g, "_").trim().slice(0, 80) || "document";
  return `${base}.${ext}`;
}

// ─── Items ──────────────────────────────────────────────────────────────────

export type DocItem = {
  id: string;
  employeeId: string;
  type: EmployeeDocumentType;
  typeLabel: string;
  title: string;
  numberLast4: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  expiry: ExpiryState;
  daysLeft: number | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: EmployeeDocumentStatus;
  rejectReason: string | null;
  note: string | null;
  uploadedAt: string;
  uploadedBy: string | null;
  verifiedBy: string | null;
  archived: boolean;
};

const ITEM_SELECT = {
  id: true, employeeId: true, type: true, title: true, numberLast4: true, issuedOn: true, expiresOn: true, fileName: true, mimeType: true,
  sizeBytes: true, status: true, rejectReason: true, note: true, createdAt: true, uploadedById: true, verifiedById: true, archivedAt: true,
} satisfies Prisma.EmployeeDocumentSelect;
type ItemRow = Prisma.EmployeeDocumentGetPayload<{ select: typeof ITEM_SELECT }>;

async function toItems(rows: ItemRow[], today = todayIST()): Promise<DocItem[]> {
  const ids = [...new Set(rows.flatMap((r) => [r.uploadedById, r.verifiedById]).filter((x): x is string => !!x))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const name = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => {
    const exp = key(r.expiresOn);
    return {
      id: r.id,
      employeeId: r.employeeId,
      type: r.type,
      typeLabel: DOC_TYPE_LABEL[r.type],
      title: r.title,
      numberLast4: r.numberLast4,
      issuedOn: key(r.issuedOn),
      expiresOn: exp,
      expiry: expiryState(exp, today),
      daysLeft: exp ? daysBetween(today, exp) : null,
      fileName: r.fileName,
      mimeType: r.mimeType,
      sizeBytes: r.sizeBytes,
      status: r.status,
      rejectReason: r.rejectReason,
      note: r.note,
      uploadedAt: r.createdAt.toISOString(),
      uploadedBy: name.get(r.uploadedById) ?? null,
      verifiedBy: r.verifiedById ? (name.get(r.verifiedById) ?? null) : null,
      archived: !!r.archivedAt,
    };
  });
}

export type EmployeeDocs = {
  employee: { id: string; code: string; name: string };
  current: DocItem[];
  archived: DocItem[];
  can: { files: boolean; upload: boolean; manage: boolean };
};

export async function employeeDocuments(ctx: AppContext, employeeId: string): Promise<Result<EmployeeDocs>> {
  const s = scopeFor(ctx, employeeId);
  if (!s.list) return fail(403, NO_ACCESS);
  const e = await prisma.employee.findFirst({ where: { id: employeeId, tenantId: ctx.tenant.id }, select: { id: true, code: true, fullName: true } });
  if (!e) return fail(404, NOT_FOUND);
  const rows = await prisma.employeeDocument.findMany({ where: { tenantId: ctx.tenant.id, employeeId }, select: ITEM_SELECT, orderBy: [{ type: "asc" }, { createdAt: "desc" }] });
  const items = await toItems(rows);
  return ok({
    employee: { id: e.id, code: e.code, name: e.fullName },
    current: items.filter((i) => !i.archived),
    archived: s.manage || s.files ? items.filter((i) => i.archived) : [],
    can: { files: s.files, upload: s.upload, manage: s.manage },
  });
}

// ─── Upload, verify, replace ────────────────────────────────────────────────

const uploadSchema = z
  .object({
    employeeId: z.string().min(1),
    type: z.enum(DOC_TYPES as [EmployeeDocumentType, ...EmployeeDocumentType[]], { message: "Pick the kind of document" }),
    title: z.string().trim().max(120, "Keep this under 120 characters").optional(),
    number: z.string().trim().max(40).optional(),
    issuedOn: z.union([z.literal(""), z.string().regex(DATE_RE, "Enter a valid date")]).optional(),
    expiresOn: z.union([z.literal(""), z.string().regex(DATE_RE, "Enter a valid date")]).optional(),
    note: z.string().trim().max(300).optional(),
    replaces: z.string().optional(),
  })
  .refine((d) => !d.issuedOn || !d.expiresOn || d.expiresOn > d.issuedOn, { path: ["expiresOn"], message: "The expiry date must be after the issue date" });
export type UploadInput = z.input<typeof uploadSchema>;

export async function uploadDocument(ctx: AppContext, input: UploadInput, file: { name: string; bytes: Uint8Array }): Promise<Result<{ id: string }>> {
  const p = parse(uploadSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const s = scopeFor(ctx, d.employeeId);
  if (!s.upload) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const e = await prisma.employee.findFirst({ where: { id: d.employeeId, tenantId: T }, select: { id: true, fullName: true } });
  if (!e) return fail(404, NOT_FOUND);
  if (file.bytes.byteLength === 0) return fail(400, "Choose a file to upload.", { file: ["Choose a file"] });
  if (file.bytes.byteLength > DOC_MAX_BYTES) return fail(400, "The file is too large. It can be at most 5 MB.", { file: ["At most 5 MB"] });
  const kind = sniffDocument(file.bytes);
  if (!kind) return fail(400, "Upload a PDF or a photo (JPG, PNG or WebP).", { file: ["PDF, JPG, PNG or WebP only"] });
  const number = d.number?.replace(/\s+/g, "");
  if (number && !/^[A-Za-z0-9/-]{4,40}$/.test(number)) return fail(400, "The document number can have letters, digits, - and / only.", { number: ["Letters, digits, - and / only"] });
  let replaces: EmployeeDocument | null = null;
  if (d.replaces) {
    replaces = await prisma.employeeDocument.findFirst({ where: { id: d.replaces, tenantId: T, employeeId: e.id, archivedAt: null } });
    if (!replaces) return fail(404, "The document you're replacing wasn't found. Refresh and try again.");
  }
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const dup = await prisma.employeeDocument.findFirst({ where: { tenantId: T, employeeId: e.id, sha256, archivedAt: null } });
  if (dup) return fail(409, `This file is already uploaded as "${dup.title}".`);
  const byHr = s.manage;
  const doc = await prisma.$transaction(async (tx) => {
    const created = await tx.employeeDocument.create({
      data: {
        tenantId: T,
        employeeId: e.id,
        type: d.type,
        title: d.title || DOC_TYPE_LABEL[d.type],
        numberLast4: number ? number.slice(-4).toUpperCase() : null,
        issuedOn: d.issuedOn ? fromKey(d.issuedOn) : null,
        expiresOn: d.expiresOn ? fromKey(d.expiresOn) : null,
        fileName: safeName(file.name, kind.ext),
        mimeType: kind.mime,
        sizeBytes: file.bytes.byteLength,
        sha256,
        dataEnc: new Uint8Array(encryptBytes(file.bytes)),
        status: byHr ? "VERIFIED" : "PENDING",
        verifiedById: byHr ? ctx.actor.userId : null,
        verifiedAt: byHr ? new Date() : null,
        note: d.note || null,
        uploadedById: ctx.actor.userId,
      },
      select: { id: true, title: true },
    });
    if (replaces) await tx.employeeDocument.update({ where: { id: replaces.id }, data: { archivedAt: new Date(), replacedById: created.id } });
    return created;
  });
  await writeAudit(ctx, "document.upload", "EmployeeDocument", doc.id, { after: { employeeId: e.id, type: d.type, title: doc.title, expiresOn: d.expiresOn || null, replaces: replaces?.id ?? null } });
  return ok({ id: doc.id }, byHr ? "Document saved" : "Uploaded. HR will check it.");
}

const decideSchema = z.object({ id: z.string().min(1), decision: z.enum(["VERIFY", "REJECT"]), reason: z.string().trim().max(300).optional() });

export async function decideDocument(ctx: AppContext, input: z.input<typeof decideSchema>): Promise<Result<undefined>> {
  if (!documentAccess(ctx).manage) return fail(403, NO_ACCESS);
  const p = parse(decideSchema, input);
  if (!p.ok) return p;
  const doc = await prisma.employeeDocument.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id, archivedAt: null } });
  if (!doc) return fail(404, NOT_FOUND);
  if (p.data.decision === "REJECT" && !p.data.reason) return fail(400, "Say why, so they know what to upload instead.", { reason: ["Add a reason"] });
  const verify = p.data.decision === "VERIFY";
  await prisma.employeeDocument.update({
    where: { id: doc.id },
    data: verify ? { status: "VERIFIED", rejectReason: null, verifiedById: ctx.actor.userId, verifiedAt: new Date() } : { status: "REJECTED", rejectReason: p.data.reason, verifiedById: ctx.actor.userId, verifiedAt: new Date() },
  });
  await writeAudit(ctx, verify ? "document.verify" : "document.reject", "EmployeeDocument", doc.id, { reason: p.data.reason });
  if (!verify)
    await notify({ tenantId: ctx.tenant.id, to: doc.employeeId, kind: "document.rejected", title: `HR sent back your ${doc.title}`, body: p.data.reason ?? null, href: "/documents", actorEmployeeId: ctx.actor.employeeId });
  return ok(undefined, verify ? "Verified" : "Sent back");
}

const editSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1, "Enter a name").max(120),
  issuedOn: z.union([z.literal(""), z.string().regex(DATE_RE, "Enter a valid date")]).optional(),
  expiresOn: z.union([z.literal(""), z.string().regex(DATE_RE, "Enter a valid date")]).optional(),
  note: z.string().trim().max(300).optional(),
});

/** HR corrects the name or dates (the file itself is replaced by uploading a new copy). */
export async function editDocument(ctx: AppContext, input: z.input<typeof editSchema>): Promise<Result<undefined>> {
  if (!documentAccess(ctx).manage) return fail(403, NO_ACCESS);
  const p = parse(editSchema, input);
  if (!p.ok) return p;
  const before = await prisma.employeeDocument.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id }, select: ITEM_SELECT });
  if (!before) return fail(404, NOT_FOUND);
  if (p.data.issuedOn && p.data.expiresOn && p.data.expiresOn <= p.data.issuedOn) return fail(400, "The expiry date must be after the issue date.", { expiresOn: ["After the issue date"] });
  const expiresOn = p.data.expiresOn ? fromKey(p.data.expiresOn) : null;
  const moved = key(expiresOn) !== key(before.expiresOn);
  await prisma.employeeDocument.update({
    where: { id: before.id },
    data: { title: p.data.title, issuedOn: p.data.issuedOn ? fromKey(p.data.issuedOn) : null, expiresOn, note: p.data.note || null, ...(moved ? { remindedStage: 0 } : {}) },
  });
  await writeAudit(ctx, "document.edit", "EmployeeDocument", before.id, { before, after: p.data });
  return ok(undefined, "Saved");
}

/** HR removes a wrong upload: it is kept, archived, for the record. */
export async function archiveDocument(ctx: AppContext, id: string): Promise<Result<undefined>> {
  if (!documentAccess(ctx).manage) return fail(403, NO_ACCESS);
  const doc = await prisma.employeeDocument.findFirst({ where: { id, tenantId: ctx.tenant.id, archivedAt: null } });
  if (!doc) return fail(404, NOT_FOUND);
  await prisma.employeeDocument.update({ where: { id }, data: { archivedAt: new Date() } });
  await writeAudit(ctx, "document.archive", "EmployeeDocument", id, { before: { title: doc.title, type: doc.type } });
  return ok(undefined, "Removed from the current list. It stays in the history.");
}

/** The decrypted file, for people allowed to open it. Every download is audited. */
export async function documentFile(ctx: AppContext, id: string): Promise<Result<{ bytes: Buffer; mimeType: string; fileName: string }>> {
  const doc = await prisma.employeeDocument.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!doc) return fail(404, NOT_FOUND);
  if (!scopeFor(ctx, doc.employeeId).files) return fail(403, NO_ACCESS);
  const bytes = decryptBytes(doc.dataEnc);
  await writeAudit(ctx, "document.download", "EmployeeDocument", id, { after: { employeeId: doc.employeeId, title: doc.title } });
  return ok({ bytes, mimeType: doc.mimeType, fileName: doc.fileName });
}

// ─── Company-wide lists ─────────────────────────────────────────────────────

export type DocRow = DocItem & { employee: { id: string; code: string; name: string; department: string | null } };

export type DocOverview = {
  expired: DocRow[];
  due: DocRow[];
  soon: DocRow[];
  pending: DocRow[];
  missing: { id: string; code: string; name: string; department: string | null; missing: string[] }[];
  scope: "company" | "team";
};

/** ID proof every active employee should have on file (Aadhaar or PAN), plus a photo. */
const BASIC_SETS: { label: string; any: EmployeeDocumentType[] }[] = [
  { label: "ID proof (Aadhaar or PAN)", any: ["AADHAAR", "PAN"] },
  { label: "Photograph", any: ["PHOTO"] },
];

export async function documentOverview(ctx: AppContext, today = todayIST()): Promise<Result<DocOverview>> {
  const a = documentAccess(ctx);
  if (!a.view && !a.team) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const teamOnly = !a.view;
  const empWhere: Prisma.EmployeeWhereInput = { tenantId: T, status: { in: ACTIVE_STATUSES }, ...(teamOnly ? { id: { in: [...ctx.actor.teamIds] } } : {}) };
  const employees = await prisma.employee.findMany({ where: empWhere, select: { id: true, code: true, fullName: true, department: { select: { name: true } } }, orderBy: { fullName: "asc" } });
  const emp = new Map(employees.map((e) => [e.id, { id: e.id, code: e.code, name: e.fullName, department: e.department?.name ?? null }]));
  const ids = [...emp.keys()];
  const horizon = fromKey(addDays(today, 60));
  const [expiring, pending, held] = await Promise.all([
    prisma.employeeDocument.findMany({ where: { tenantId: T, employeeId: { in: ids }, archivedAt: null, status: { not: "REJECTED" }, expiresOn: { lte: horizon } }, select: ITEM_SELECT, orderBy: { expiresOn: "asc" } }),
    teamOnly ? Promise.resolve([]) : prisma.employeeDocument.findMany({ where: { tenantId: T, employeeId: { in: ids }, archivedAt: null, status: "PENDING" }, select: ITEM_SELECT, orderBy: { createdAt: "asc" } }),
    prisma.employeeDocument.findMany({ where: { tenantId: T, employeeId: { in: ids }, archivedAt: null, status: { not: "REJECTED" } }, select: { employeeId: true, type: true } }),
  ]);
  const rows = async (list: ItemRow[]) => (await toItems(list, today)).map((i) => ({ ...i, employee: emp.get(i.employeeId)! }));
  const exp = await rows(expiring);
  const has = new Map<string, Set<EmployeeDocumentType>>();
  for (const h of held) (has.get(h.employeeId) ?? has.set(h.employeeId, new Set()).get(h.employeeId)!).add(h.type);
  const missing = employees
    .map((e) => ({ ...emp.get(e.id)!, missing: BASIC_SETS.filter((s) => !s.any.some((t) => has.get(e.id)?.has(t))).map((s) => s.label) }))
    .filter((m) => m.missing.length > 0);
  return ok({
    expired: exp.filter((r) => r.expiry === "expired"),
    due: exp.filter((r) => r.expiry === "due"),
    soon: exp.filter((r) => r.expiry === "soon"),
    pending: await rows(pending),
    missing,
    scope: teamOnly ? "team" : "company",
  });
}

/** Every current document with an expiry date, for the Excel report. */
export async function expiryReportRows(ctx: AppContext, today = todayIST()) {
  const a = documentAccess(ctx);
  if (!a.view) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const docs = await prisma.employeeDocument.findMany({ where: { tenantId: T, archivedAt: null, expiresOn: { not: null } }, select: ITEM_SELECT, orderBy: { expiresOn: "asc" } });
  const employees = await prisma.employee.findMany({ where: { tenantId: T, id: { in: [...new Set(docs.map((d) => d.employeeId))] } }, select: { id: true, code: true, fullName: true, status: true, department: { select: { name: true } }, designation: { select: { name: true } } } });
  const emp = new Map(employees.map((e) => [e.id, e]));
  return ok((await toItems(docs, today)).map((i) => ({ ...i, emp: emp.get(i.employeeId) ?? null })));
}

// ─── Reminders (nightly job) ────────────────────────────────────────────────

/**
 * Tells the employee and HR when a document is 30 days from expiry, 7 days from
 * expiry, and once it has expired. Each stage is sent once per document; a new
 * expiry date starts the stages again.
 */
export async function sendExpiryReminders(tenantId: string, today = todayIST()): Promise<{ reminded: number }> {
  const docs = await prisma.employeeDocument.findMany({
    where: { tenantId, archivedAt: null, status: { not: "REJECTED" }, expiresOn: { not: null, lte: fromKey(addDays(today, 30)) }, remindedStage: { lt: 3 } },
    select: { id: true, employeeId: true, title: true, expiresOn: true, remindedStage: true },
  });
  if (!docs.length) return { reminded: 0 };
  const active = new Set((await prisma.employee.findMany({ where: { tenantId, id: { in: docs.map((d) => d.employeeId) }, status: { in: ACTIVE_STATUSES } }, select: { id: true } })).map((e) => e.id));
  const hr = (await prisma.userRole.findMany({ where: { tenantId, role: "HR_ADMIN", user: { isActive: true, employeeId: { not: null } } }, select: { user: { select: { employeeId: true } } } }))
    .map((r) => r.user.employeeId!)
    .filter((v, i, a) => a.indexOf(v) === i);
  const names = new Map((await prisma.employee.findMany({ where: { tenantId, id: { in: [...active] } }, select: { id: true, fullName: true } })).map((e) => [e.id, e.fullName]));
  let reminded = 0;
  for (const d of docs) {
    if (!active.has(d.employeeId)) continue;
    const exp = key(d.expiresOn)!;
    const left = daysBetween(today, exp);
    const stage = left < 0 ? 3 : left <= 7 ? 2 : 1;
    if (stage <= d.remindedStage) continue;
    const when = left < 0 ? `expired on ${exp}` : left === 0 ? "expires today" : `expires on ${exp}`;
    await notify({ tenantId, to: d.employeeId, kind: "document.expiry", title: `Your ${d.title} ${when}`, body: "Upload the renewed copy in Documents.", href: "/documents" });
    for (const h of hr) {
      if (h === d.employeeId) continue;
      await notify({ tenantId, to: h, kind: "document.expiry", title: `${names.get(d.employeeId) ?? "An employee"}'s ${d.title} ${when}`, href: `/documents/employee/${d.employeeId}` });
    }
    await prisma.employeeDocument.update({ where: { id: d.id }, data: { remindedStage: stage } });
    reminded++;
  }
  return { reminded };
}
