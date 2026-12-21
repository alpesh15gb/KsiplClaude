// Expense claims, salary advances and site cash (imprest).
//
// Claims: an employee claims what they spent, with the bill; their supervisor or HR approves;
// payroll pays approved claims as a reimbursement line in the month's run, or accounts pays them
// outside payroll. Claims spent out of site cash are settled when that cash is closed.
// Salary advance: approved, then paid; paying it starts a payroll advance recovered in instalments.
// Site cash: approved, then handed over; claims are made against it; closing it recovers what's
// left (in payroll or returned in cash) or pays what was overspent.
import "server-only";
import { z } from "zod";
import type { AdvanceKind, AdvanceStatus, EmployeeAdvance, ExpenseCategory, ExpenseClaim, ExpenseClaimStatus, PayrollRun } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { decryptBytes, encryptBytes } from "@/lib/crypto";
import { EXPENSES_MANAGE, EXPENSES_SELF, EXPENSES_TEAM, EXPENSES_VIEW } from "@/lib/modules/expenses";
import { fail, NO_ACCESS, NOT_FOUND, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import { notify } from "@/lib/services/tasks/notify";
import { DOC_MAX_BYTES, sniffDocument } from "@/lib/services/documents";
import { payrollAccess, monthLabel, MONTH_RE, addMonths } from "@/lib/services/payroll/common";
import { markStale } from "@/lib/services/payroll/run";
import { ADVANCE_REF, CLAIM_REF } from "./payroll-link";

export const RECEIPT_MAX_BYTES = DOC_MAX_BYTES;

export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  TRAVEL: "Travel (train, bus, flight)",
  LOCAL_CONVEYANCE: "Local conveyance",
  FOOD: "Food",
  LODGING: "Lodging",
  FUEL: "Fuel",
  SITE_PURCHASE: "Site purchase",
  LABOUR_PAYMENT: "Labour payment",
  TRANSPORT: "Material transport",
  PHONE: "Phone and internet",
  OTHER: "Other",
};
export const CATEGORIES = Object.keys(CATEGORY_LABEL) as ExpenseCategory[];

export const CLAIM_STATUS_LABEL: Record<ExpenseClaimStatus, string> = { SUBMITTED: "Waiting for approval", APPROVED: "Approved", REJECTED: "Sent back", PAID: "Paid" };
export const ADVANCE_STATUS_LABEL: Record<AdvanceStatus, string> = { REQUESTED: "Waiting for approval", APPROVED: "Approved, to pay", REJECTED: "Sent back", PAID: "Paid", CLOSED: "Closed" };
export const ADVANCE_KIND_LABEL: Record<AdvanceKind, string> = { SALARY_ADVANCE: "Salary advance", SITE_CASH: "Site cash" };

export type ExpenseAccess = { manage: boolean; view: boolean; team: boolean; self: boolean; payroll: boolean };

export function expenseAccess(ctx: AppContext): ExpenseAccess {
  const manage = can(ctx.roles, EXPENSES_MANAGE);
  return {
    manage,
    view: manage || can(ctx.roles, EXPENSES_VIEW),
    team: can(ctx.roles, EXPENSES_TEAM) && ctx.actor.teamIds.size > 0,
    self: can(ctx.roles, EXPENSES_SELF) && !!ctx.actor.employeeId,
    payroll: manage && payrollAccess(ctx).run,
  };
}

/** Approve or send back: HR for anyone, a supervisor for their team, never your own. */
function canDecide(ctx: AppContext, employeeId: string) {
  const a = expenseAccess(ctx);
  if (ctx.actor.employeeId === employeeId) return false;
  return a.manage || (a.team && ctx.actor.teamIds.has(employeeId));
}
function canSee(ctx: AppContext, employeeId: string) {
  const a = expenseAccess(ctx);
  return a.view || (a.self && ctx.actor.employeeId === employeeId) || (a.team && ctx.actor.teamIds.has(employeeId));
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const key = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const todayIST = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const toPaise = (rupees: number) => BigInt(Math.round(rupees * 100));
export const rupeesOf = (p: bigint) => Number(p) / 100;
const fmt = (p: bigint) => `₹${rupeesOf(p).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

async function approversFor(tenantId: string, employeeId: string): Promise<string[]> {
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, tenantId }, select: { reportingManagerId: true } });
  if (emp?.reportingManagerId) return [emp.reportingManagerId];
  return adminsOf(tenantId);
}
async function adminsOf(tenantId: string): Promise<string[]> {
  const rows = await prisma.userRole.findMany({ where: { tenantId, role: { in: ["HR_ADMIN", "PAYROLL_ADMIN"] }, user: { isActive: true, employeeId: { not: null } } }, select: { user: { select: { employeeId: true } } } });
  return [...new Set(rows.map((r) => r.user.employeeId!))];
}
async function nameOf(tenantId: string, employeeId: string) {
  return (await prisma.employee.findFirst({ where: { id: employeeId, tenantId }, select: { fullName: true } }))?.fullName ?? "Someone";
}

// ─── Claims ──────────────────────────────────────────────────────────────

const claimSchema = z.object({
  employeeId: z.string().max(40).optional(),
  projectId: z.string().max(40).optional(),
  category: z.enum(CATEGORIES as [ExpenseCategory, ...ExpenseCategory[]], { error: "Pick what it was for" }),
  spentOn: z.string().regex(DATE_RE, "Pick the date you spent it"),
  amount: z.coerce.number({ error: "Enter the amount" }).positive("Enter an amount above zero").max(1_000_000, "That looks too high for one claim"),
  description: z.string().trim().min(3, "Say what it was for").max(300),
  advanceId: z.string().max(40).optional(),
});

export async function submitClaim(ctx: AppContext, input: unknown, file?: { name: string; bytes: Uint8Array } | null): Promise<Result<{ id: string }>> {
  const a = expenseAccess(ctx);
  const p = parse(claimSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const T = ctx.tenant.id;
  const employeeId = d.employeeId || ctx.actor.employeeId || "";
  const own = employeeId === ctx.actor.employeeId;
  if (!(own ? a.self : a.manage)) return fail(403, own ? NO_ACCESS : "Only HR can claim on someone else's behalf.");
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, tenantId: T }, select: { id: true } });
  if (!emp) return fail(404, "We couldn't find that person.");
  const today = todayIST();
  if (d.spentOn > today) return fail(400, "The date can't be in the future.", { spentOn: ["Can't be in the future"] });
  if (d.spentOn < addDays(today, -365)) return fail(400, "Claims older than a year can't be made here. Ask HR.", { spentOn: ["More than a year ago"] });
  let projectId: string | null = null;
  if (d.projectId) {
    const proj = await prisma.project.findFirst({ where: { id: d.projectId, tenantId: T }, select: { id: true } });
    if (!proj) return fail(400, "Pick a site from the list.", { projectId: ["Pick from the list"] });
    projectId = proj.id;
  }
  let advanceId: string | null = null;
  if (d.advanceId) {
    const adv = await prisma.employeeAdvance.findFirst({ where: { id: d.advanceId, tenantId: T, employeeId, kind: "SITE_CASH", status: "PAID" } });
    if (!adv) return fail(400, "That site cash isn't open any more.", { advanceId: ["Pick open site cash"] });
    advanceId = adv.id;
    projectId = projectId ?? adv.projectId;
  }
  const amountPaise = toPaise(d.amount);
  const dupe = await prisma.expenseClaim.findFirst({ where: { tenantId: T, employeeId, spentOn: day(d.spentOn), amountPaise, category: d.category, status: { not: "REJECTED" } } });
  if (dupe) return fail(409, "There's already a claim for this amount, date and kind. If it's a second bill, change the description and note it.");
  let receipt: { receiptName: string; receiptMime: string; receiptSize: number; receiptEnc: Uint8Array<ArrayBuffer> } | null = null;
  if (file && file.bytes.length) {
    if (file.bytes.length > RECEIPT_MAX_BYTES) return fail(400, "The bill is too large. It can be at most 5 MB.", { file: ["At most 5 MB"] });
    const kind = sniffDocument(file.bytes);
    if (!kind) return fail(400, "The bill must be a PDF or a photo (JPEG, PNG or WEBP).", { file: ["PDF or photo"] });
    const base = (file.name || "bill").replace(/[^\w.\- ]+/g, "_").slice(0, 80).replace(/\.[^.]*$/, "");
    receipt = { receiptName: `${base || "bill"}.${kind.ext}`, receiptMime: kind.mime, receiptSize: file.bytes.length, receiptEnc: new Uint8Array(encryptBytes(file.bytes)) };
  }
  const row = await prisma.expenseClaim.create({
    data: { tenantId: T, employeeId, projectId, category: d.category, spentOn: day(d.spentOn), amountPaise, description: d.description, advanceId, createdById: ctx.user.id, ...(receipt ?? {}) },
  });
  await writeAudit(ctx, "expense.claim.submit", "ExpenseClaim", row.id, { after: { employeeId, category: d.category, spentOn: d.spentOn, amount: d.amount, projectId, advanceId, bill: !!receipt } });
  const who = await nameOf(T, employeeId);
  for (const to of await approversFor(T, employeeId)) {
    await notify({ tenantId: T, to, kind: "expense.claim", title: `${who} claimed ${fmt(amountPaise)} for ${CATEGORY_LABEL[d.category].toLowerCase()}`, body: d.description, href: "/expenses", actorEmployeeId: ctx.actor.employeeId ?? undefined });
  }
  return ok({ id: row.id }, receipt ? "Claim sent for approval." : "Claim sent for approval. Add the bill if you have one: claims without a bill may be sent back.");
}

function addDays(iso: string, n: number) {
  const d = day(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return key(d)!;
}

export async function decideClaim(ctx: AppContext, id: string, input: { approve: boolean; reason?: string | null }): Promise<Result<null>> {
  const T = ctx.tenant.id;
  const c = await prisma.expenseClaim.findFirst({ where: { id, tenantId: T } });
  if (!c) return fail(404, NOT_FOUND);
  if (!canDecide(ctx, c.employeeId)) return fail(403, ctx.actor.employeeId === c.employeeId ? "Someone else has to approve your own claim." : NO_ACCESS);
  if (c.status !== "SUBMITTED") return fail(409, "This claim has already been decided.");
  const reason = (input.reason ?? "").trim().slice(0, 300);
  if (!input.approve && !reason) return fail(400, "Say why you're sending it back, so they can fix it.", { reason: ["Add a reason"] });
  await prisma.expenseClaim.update({ where: { id }, data: { status: input.approve ? "APPROVED" : "REJECTED", decidedById: ctx.user.id, decidedAt: new Date(), rejectReason: input.approve ? null : reason } });
  await writeAudit(ctx, input.approve ? "expense.claim.approve" : "expense.claim.reject", "ExpenseClaim", id, { before: { status: c.status }, after: { status: input.approve ? "APPROVED" : "REJECTED" }, reason: reason || undefined });
  await notify({
    tenantId: T, to: c.employeeId, kind: "expense.claim", href: "/expenses", actorEmployeeId: ctx.actor.employeeId ?? undefined,
    title: input.approve ? `Your ${fmt(c.amountPaise)} claim is approved` : `Your ${fmt(c.amountPaise)} claim was sent back`,
    body: input.approve ? (c.advanceId ? "It's counted against your site cash." : "It will be paid with your salary or by accounts.") : reason,
  });
  return ok(null, input.approve ? "Approved." : "Sent back.");
}

/** The claimant takes back a claim nobody has decided yet. */
export async function withdrawClaim(ctx: AppContext, id: string): Promise<Result<null>> {
  const c = await prisma.expenseClaim.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!c) return fail(404, NOT_FOUND);
  if (c.employeeId !== ctx.actor.employeeId && !expenseAccess(ctx).manage) return fail(403, NO_ACCESS);
  if (c.status !== "SUBMITTED") return fail(409, "Only a claim waiting for approval can be withdrawn.");
  await prisma.expenseClaim.delete({ where: { id } });
  await writeAudit(ctx, "expense.claim.withdraw", "ExpenseClaim", id, { before: { amount: rupeesOf(c.amountPaise), category: c.category, spentOn: key(c.spentOn) } });
  return ok(null, "Claim withdrawn.");
}

export async function claimReceipt(ctx: AppContext, id: string): Promise<Result<{ bytes: Buffer; mime: string; name: string }>> {
  const c = await prisma.expenseClaim.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!c) return fail(404, NOT_FOUND);
  if (!canSee(ctx, c.employeeId) && !canDecide(ctx, c.employeeId)) return fail(403, NO_ACCESS);
  if (!c.receiptEnc || !c.receiptMime) return fail(404, "This claim has no bill.");
  await writeAudit(ctx, "expense.receipt.view", "ExpenseClaim", id);
  return ok({ bytes: decryptBytes(Buffer.from(c.receiptEnc)), mime: c.receiptMime, name: c.receiptName ?? "bill" });
}

/** The regular run for a month that can still take inputs. */
async function openRunFor(tenantId: string, month: string): Promise<PayrollRun | Result<never>> {
  const run = await prisma.payrollRun.findFirst({ where: { tenantId, month, runType: "REGULAR" } });
  if (!run) return fail(409, `Start ${monthLabel(month)} payroll first, then add the claims to it.`);
  if (run.isParallel) return fail(409, `${monthLabel(month)} is a parallel run beside your old payroll. Pay these claims outside payroll for now.`);
  if (!["DRAFT", "ATTENDANCE_LOCKED", "COMPUTED"].includes(run.status)) return fail(409, `${monthLabel(month)} payroll has gone for approval. Reopen it, or add the claims to next month.`);
  return run;
}
const isRun = (r: PayrollRun | Result<never>): r is PayrollRun => "month" in r;

const toPayrollSchema = z.object({ month: z.string().regex(MONTH_RE, "Pick a month"), claimIds: z.array(z.string().max(40)).max(1000).optional() });

/** Adds approved claims (all, or the ones picked) to the month's payroll as reimbursements. */
export async function addClaimsToPayroll(ctx: AppContext, input: unknown): Promise<Result<{ added: number; skipped: string[] }>> {
  if (!expenseAccess(ctx).payroll) return fail(403, "Only HR Admin or the payroll admin can put claims into payroll.");
  const p = parse(toPayrollSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const run = await openRunFor(T, p.data.month);
  if (!isRun(run)) return run;
  const claims = await prisma.expenseClaim.findMany({
    where: { tenantId: T, status: "APPROVED", advanceId: null, payrollInputId: null, paidVia: null, ...(p.data.claimIds ? { id: { in: p.data.claimIds } } : {}) },
    orderBy: [{ employeeId: "asc" }, { spentOn: "asc" }],
  });
  if (!claims.length) return fail(400, "There are no approved claims waiting to be paid.");
  const people = await prisma.payrollResult.findMany({ where: { runId: run.id }, select: { employeeId: true } });
  const onSalary = new Set((await prisma.payrollEmployeeSalary.findMany({ where: { tenantId: T, status: "ACTIVE", employeeId: { in: claims.map((c) => c.employeeId) } }, select: { employeeId: true } })).map((s) => s.employeeId));
  for (const r of people) onSalary.add(r.employeeId);
  const names = new Map((await prisma.employee.findMany({ where: { tenantId: T, id: { in: claims.map((c) => c.employeeId) } }, select: { id: true, fullName: true, status: true } })).map((e) => [e.id, e]));
  const skipped: string[] = [];
  let added = 0;
  for (const c of claims) {
    const e = names.get(c.employeeId);
    if (!e || !onSalary.has(c.employeeId) || e.status === "EXITED") {
      skipped.push(`${e?.fullName ?? "Someone"}: ${fmt(c.amountPaise)} (not on this payroll, pay it outside)`);
      continue;
    }
    await prisma.$transaction(async (tx) => {
      const line = await tx.payrollInput.create({
        data: { tenantId: T, runId: run.id, employeeId: c.employeeId, type: "REIMBURSEMENT", componentCode: "REIMB", label: `${CATEGORY_LABEL[c.category].split(" (")[0]} ${key(c.spentOn)}`.slice(0, 60), amountPaise: c.amountPaise, note: c.description.slice(0, 200), sourceRef: CLAIM_REF(c.id), createdById: ctx.user.id },
      });
      await tx.expenseClaim.update({ where: { id: c.id }, data: { paidVia: "PAYROLL", paidMonth: run.month, payrollInputId: line.id } });
    });
    added++;
  }
  if (added) await markStale(run);
  await writeAudit(ctx, "expense.claim.payroll", "PayrollRun", run.id, { after: { added, skipped: skipped.length } });
  return ok({ added, skipped }, `${added} claim${added === 1 ? "" : "s"} added to ${monthLabel(run.month)} payroll${skipped.length ? `, ${skipped.length} left out` : ""}.${added && run.status === "COMPUTED" ? " Compute the payroll again to include them." : ""}`);
}

export async function removeClaimFromPayroll(ctx: AppContext, id: string): Promise<Result<null>> {
  if (!expenseAccess(ctx).payroll) return fail(403, NO_ACCESS);
  const c = await prisma.expenseClaim.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!c || !c.payrollInputId) return fail(404, "This claim isn't in payroll.");
  const line = await prisma.payrollInput.findFirst({ where: { id: c.payrollInputId, tenantId: ctx.tenant.id }, include: { run: true } });
  if (line) {
    const run = await openRunFor(ctx.tenant.id, line.run.month);
    if (!isRun(run) || run.id !== line.runId) return fail(409, `${monthLabel(line.run.month)} payroll has moved on. Reopen it first.`);
  }
  await prisma.$transaction(async (tx) => {
    if (line) await tx.payrollInput.delete({ where: { id: line.id } });
    await tx.expenseClaim.update({ where: { id }, data: { paidVia: null, paidMonth: null, payrollInputId: null, status: "APPROVED" } });
  });
  if (line) await markStale(line.run);
  await writeAudit(ctx, "expense.claim.payroll.remove", "ExpenseClaim", id);
  return ok(null, "Taken out of payroll.");
}

export async function markClaimPaidOutside(ctx: AppContext, id: string, input: { ref?: string | null }): Promise<Result<null>> {
  if (!expenseAccess(ctx).manage) return fail(403, NO_ACCESS);
  const c = await prisma.expenseClaim.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!c) return fail(404, NOT_FOUND);
  if (c.status !== "APPROVED" || c.payrollInputId || c.advanceId) return fail(409, c.advanceId ? "This claim is settled with its site cash." : "Only an approved claim that isn't in payroll can be marked paid.");
  const ref = (input.ref ?? "").trim().slice(0, 80);
  if (!ref) return fail(400, "Add the payment reference (UTR, cheque or cash voucher number).", { ref: ["Add the reference"] });
  await prisma.expenseClaim.update({ where: { id }, data: { status: "PAID", paidVia: "OUTSIDE", paidMonth: todayIST().slice(0, 7), paidRef: ref } });
  await writeAudit(ctx, "expense.claim.paid", "ExpenseClaim", id, { after: { ref } });
  await notify({ tenantId: ctx.tenant.id, to: c.employeeId, kind: "expense.claim", title: `Your ${fmt(c.amountPaise)} claim is paid`, body: `Reference ${ref}`, href: "/expenses", actorEmployeeId: ctx.actor.employeeId ?? undefined });
  return ok(null, "Marked as paid.");
}

// ─── Advances and site cash ─────────────────────────────────────────────

const advanceSchema = z.object({
  employeeId: z.string().max(40).optional(),
  kind: z.enum(["SALARY_ADVANCE", "SITE_CASH"]),
  amount: z.coerce.number({ error: "Enter the amount" }).positive("Enter an amount above zero").max(1_000_000, "That looks too high"),
  months: z.coerce.number().int().min(1, "At least 1 month").max(12, "At most 12 months").optional(),
  reason: z.string().trim().min(3, "Say what it's for").max(300),
  projectId: z.string().max(40).optional(),
});

export async function requestAdvance(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const a = expenseAccess(ctx);
  const p = parse(advanceSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const T = ctx.tenant.id;
  const employeeId = d.employeeId || ctx.actor.employeeId || "";
  const own = employeeId === ctx.actor.employeeId;
  if (!(own ? a.self : a.manage)) return fail(403, own ? NO_ACCESS : "Only HR can ask on someone else's behalf.");
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, tenantId: T }, select: { id: true, status: true } });
  if (!emp || emp.status === "EXITED") return fail(404, "We couldn't find that person.");
  let projectId: string | null = null;
  if (d.kind === "SITE_CASH") {
    if (!d.projectId) return fail(400, "Pick the site the cash is for.", { projectId: ["Pick a site"] });
    const proj = await prisma.project.findFirst({ where: { id: d.projectId, tenantId: T }, select: { id: true } });
    if (!proj) return fail(400, "Pick a site from the list.", { projectId: ["Pick from the list"] });
    projectId = proj.id;
    const open = await prisma.employeeAdvance.findFirst({ where: { tenantId: T, employeeId, kind: "SITE_CASH", projectId, status: { in: ["REQUESTED", "APPROVED", "PAID"] } } });
    if (open) return fail(409, "There's already site cash open for this site. Close it before asking for more, or ask HR to top it up.");
  } else {
    const open = await prisma.employeeAdvance.findFirst({ where: { tenantId: T, employeeId, kind: "SALARY_ADVANCE", status: { in: ["REQUESTED", "APPROVED"] } } });
    if (open) return fail(409, "A salary advance is already waiting. Wait for it to be decided.");
    const running = await prisma.payrollLoan.findFirst({ where: { tenantId: T, employeeId, kind: "ADVANCE", status: "ACTIVE" } });
    if (running) return fail(409, "An earlier salary advance is still being recovered. Ask HR if you need more.");
  }
  const row = await prisma.employeeAdvance.create({
    data: { tenantId: T, employeeId, kind: d.kind, amountPaise: toPaise(d.amount), months: d.kind === "SALARY_ADVANCE" ? d.months ?? 1 : 1, reason: d.reason, projectId, createdById: ctx.user.id },
  });
  await writeAudit(ctx, "expense.advance.request", "EmployeeAdvance", row.id, { after: { employeeId, kind: d.kind, amount: d.amount, months: row.months, projectId } });
  const who = await nameOf(T, employeeId);
  for (const to of await approversFor(T, employeeId)) {
    await notify({ tenantId: T, to, kind: "expense.advance", title: `${who} asked for ${ADVANCE_KIND_LABEL[d.kind].toLowerCase()} of ${fmt(row.amountPaise)}`, body: d.reason, href: "/expenses", actorEmployeeId: ctx.actor.employeeId ?? undefined });
  }
  return ok({ id: row.id }, "Request sent for approval.");
}

export async function decideAdvance(ctx: AppContext, id: string, input: { approve: boolean; reason?: string | null }): Promise<Result<null>> {
  const T = ctx.tenant.id;
  const r = await prisma.employeeAdvance.findFirst({ where: { id, tenantId: T } });
  if (!r) return fail(404, NOT_FOUND);
  if (!canDecide(ctx, r.employeeId)) return fail(403, ctx.actor.employeeId === r.employeeId ? "Someone else has to approve your own request." : NO_ACCESS);
  if (r.status !== "REQUESTED") return fail(409, "This request has already been decided.");
  const reason = (input.reason ?? "").trim().slice(0, 300);
  if (!input.approve && !reason) return fail(400, "Say why you're sending it back.", { reason: ["Add a reason"] });
  await prisma.employeeAdvance.update({ where: { id }, data: { status: input.approve ? "APPROVED" : "REJECTED", decidedById: ctx.user.id, decidedAt: new Date(), rejectReason: input.approve ? null : reason } });
  await writeAudit(ctx, input.approve ? "expense.advance.approve" : "expense.advance.reject", "EmployeeAdvance", id, { reason: reason || undefined });
  await notify({
    tenantId: T, to: r.employeeId, kind: "expense.advance", href: "/expenses", actorEmployeeId: ctx.actor.employeeId ?? undefined,
    title: input.approve ? `Your ${ADVANCE_KIND_LABEL[r.kind].toLowerCase()} of ${fmt(r.amountPaise)} is approved` : `Your ${ADVANCE_KIND_LABEL[r.kind].toLowerCase()} request was sent back`,
    body: input.approve ? "Accounts will pay it." : reason,
  });
  if (input.approve) for (const to of await adminsOf(T)) {
    if (to === ctx.actor.employeeId) continue;
    await notify({ tenantId: T, to, kind: "expense.advance", title: `${ADVANCE_KIND_LABEL[r.kind]} of ${fmt(r.amountPaise)} approved for ${await nameOf(T, r.employeeId)}`, body: "It's ready to pay.", href: "/expenses", actorEmployeeId: ctx.actor.employeeId ?? undefined });
  }
  return ok(null, input.approve ? "Approved. Accounts can pay it now." : "Sent back.");
}

/** Records that the money was handed over. A salary advance then starts recovering from the next month's salary. */
export async function payAdvance(ctx: AppContext, id: string, input: { paidOn?: string; ref?: string }): Promise<Result<null>> {
  const a = expenseAccess(ctx);
  if (!a.manage) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const r = await prisma.employeeAdvance.findFirst({ where: { id, tenantId: T } });
  if (!r) return fail(404, NOT_FOUND);
  if (r.status !== "APPROVED") return fail(409, r.status === "REQUESTED" ? "Approve it before paying." : "This has already been paid or closed.");
  const paidOn = input.paidOn && DATE_RE.test(input.paidOn) ? input.paidOn : todayIST();
  if (paidOn > todayIST()) return fail(400, "The payment date can't be in the future.", { paidOn: ["Can't be in the future"] });
  const ref = (input.ref ?? "").trim().slice(0, 80);
  if (!ref) return fail(400, "Add the payment reference (UTR, cheque or cash voucher number).", { ref: ["Add the reference"] });
  if (r.kind === "SALARY_ADVANCE" && !a.payroll) return fail(403, "Only HR Admin or the payroll admin with salary access can pay a salary advance.");
  const startMonth = addMonths(paidOn.slice(0, 7), 1);
  await prisma.$transaction(async (tx) => {
    let loanId: string | null = null;
    if (r.kind === "SALARY_ADVANCE") {
      const emi = (r.amountPaise + BigInt(r.months * 100) - BigInt(1)) / BigInt(r.months * 100) * BigInt(100);
      const loan = await tx.payrollLoan.create({
        data: { tenantId: T, employeeId: r.employeeId, kind: "ADVANCE", principalPaise: r.amountPaise, emiPaise: emi, balancePaise: r.amountPaise, startMonth, note: `Salary advance paid ${paidOn}, ref ${ref}`.slice(0, 200), createdById: ctx.user.id },
      });
      loanId = loan.id;
    }
    await tx.employeeAdvance.update({ where: { id }, data: { status: "PAID", paidOn: day(paidOn), paidRef: ref, loanId } });
  });
  await writeAudit(ctx, "expense.advance.paid", "EmployeeAdvance", id, { after: { paidOn, ref, recoverFrom: r.kind === "SALARY_ADVANCE" ? startMonth : undefined } });
  await notify({
    tenantId: T, to: r.employeeId, kind: "expense.advance", href: "/expenses", actorEmployeeId: ctx.actor.employeeId ?? undefined,
    title: `Your ${ADVANCE_KIND_LABEL[r.kind].toLowerCase()} of ${fmt(r.amountPaise)} is paid`,
    body: r.kind === "SALARY_ADVANCE" ? `It's recovered from your salary in ${r.months} instalment${r.months === 1 ? "" : "s"} from ${monthLabel(startMonth)}.` : "Claim what you spend from it, with bills, against this site cash.",
  });
  return ok(null, r.kind === "SALARY_ADVANCE" ? `Paid. Recovery starts with ${monthLabel(startMonth)} salary.` : "Paid. Claims can now be made against this site cash.");
}

export type CashBalance = { amount: bigint; spent: bigint; waiting: bigint; left: bigint };

export async function siteCashBalance(tenantId: string, advanceId: string, amountPaise: bigint): Promise<CashBalance> {
  const claims = await prisma.expenseClaim.findMany({ where: { tenantId, advanceId, status: { in: ["SUBMITTED", "APPROVED", "PAID"] } }, select: { status: true, amountPaise: true } });
  const spent = claims.filter((c) => c.status !== "SUBMITTED").reduce((t, c) => t + c.amountPaise, BigInt(0));
  const waiting = claims.filter((c) => c.status === "SUBMITTED").reduce((t, c) => t + c.amountPaise, BigInt(0));
  return { amount: amountPaise, spent, waiting, left: amountPaise - spent };
}

const closeSchema = z.object({ how: z.enum(["PAYROLL", "CASH"], { error: "Pick how to settle it" }), month: z.string().regex(MONTH_RE).optional(), ref: z.string().trim().max(80).optional() });

/** Settles site cash: what's left is recovered (payroll or returned), what's overspent is paid (payroll or by accounts). */
export async function closeSiteCash(ctx: AppContext, id: string, input: unknown): Promise<Result<null>> {
  const a = expenseAccess(ctx);
  if (!a.manage) return fail(403, NO_ACCESS);
  const p = parse(closeSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const r = await prisma.employeeAdvance.findFirst({ where: { id, tenantId: T, kind: "SITE_CASH" } });
  if (!r) return fail(404, NOT_FOUND);
  if (r.status !== "PAID") return fail(409, "Only site cash that's been handed over and isn't closed can be settled.");
  const bal = await siteCashBalance(T, id, r.amountPaise);
  if (bal.waiting > BigInt(0)) return fail(409, `Claims of ${fmt(bal.waiting)} against this cash are still waiting for approval. Decide them first.`);
  const net = bal.left;
  const settlement = { amount: rupeesOf(r.amountPaise), spent: rupeesOf(bal.spent), left: rupeesOf(net), how: p.data.how, month: null as string | null, ref: null as string | null };
  let inputId: string | null = null;
  let run: PayrollRun | null = null;
  if (net !== BigInt(0) && p.data.how === "PAYROLL") {
    if (!a.payroll) return fail(403, "Only HR Admin or the payroll admin with salary access can settle through payroll.");
    if (!p.data.month) return fail(400, "Pick the payroll month.", { month: ["Pick a month"] });
    const found = await openRunFor(T, p.data.month);
    if (!isRun(found)) return found;
    run = found;
    settlement.month = run.month;
  } else if (net !== BigInt(0)) {
    if (!p.data.ref) return fail(400, net > BigInt(0) ? "Add the cash receipt number for the money returned." : "Add the payment reference for the extra paid.", { ref: ["Add the reference"] });
    settlement.ref = p.data.ref;
  }
  await prisma.$transaction(async (tx) => {
    if (run) {
      const line = await tx.payrollInput.create({
        data: net > BigInt(0)
          ? { tenantId: T, runId: run.id, employeeId: r.employeeId, type: "DEDUCTION", componentCode: "OTHER_DED", label: "Site cash not spent", amountPaise: net, note: `Site cash of ${fmt(r.amountPaise)}, spent ${fmt(bal.spent)}`, sourceRef: ADVANCE_REF(id), createdById: ctx.user.id }
          : { tenantId: T, runId: run.id, employeeId: r.employeeId, type: "REIMBURSEMENT", componentCode: "REIMB", label: "Site cash overspent", amountPaise: -net, note: `Site cash of ${fmt(r.amountPaise)}, spent ${fmt(bal.spent)}`, sourceRef: ADVANCE_REF(id), createdById: ctx.user.id },
      });
      inputId = line.id;
    }
    await tx.employeeAdvance.update({ where: { id }, data: { status: "CLOSED", closedAt: new Date(), settlement, payrollInputId: inputId } });
    await tx.expenseClaim.updateMany({ where: { tenantId: T, advanceId: id, status: "APPROVED" }, data: { status: "PAID", paidVia: "SITE_CASH", paidMonth: todayIST().slice(0, 7) } });
  });
  if (run) await markStale(run);
  await writeAudit(ctx, "expense.sitecash.close", "EmployeeAdvance", id, { after: settlement });
  const what = net === BigInt(0) ? "Everything was spent." : net > BigInt(0) ? `${fmt(net)} not spent is ${p.data.how === "PAYROLL" ? `recovered in ${monthLabel(settlement.month!)} salary` : "returned in cash"}.` : `${fmt(-net)} overspent is ${p.data.how === "PAYROLL" ? `paid with ${monthLabel(settlement.month!)} salary` : "paid by accounts"}.`;
  await notify({ tenantId: T, to: r.employeeId, kind: "expense.advance", title: `Your site cash of ${fmt(r.amountPaise)} is closed`, body: what, href: "/expenses", actorEmployeeId: ctx.actor.employeeId ?? undefined });
  return ok(null, `Closed. ${what}`);
}

// ─── Lists ───────────────────────────────────────────────────────────────

export type ClaimItem = {
  id: string; employeeId: string; employee: string; code: string; site: string | null; category: ExpenseCategory; spentOn: string; amount: bigint;
  description: string; hasBill: boolean; status: ExpenseClaimStatus; rejectReason: string | null; paidVia: ExpenseClaim["paidVia"]; paidMonth: string | null;
  inPayroll: boolean; againstCash: boolean; canDecide: boolean; mine: boolean;
};
export type AdvanceItem = {
  id: string; employeeId: string; employee: string; code: string; kind: AdvanceKind; amount: bigint; months: number; reason: string; site: string | null;
  status: AdvanceStatus; rejectReason: string | null; paidOn: string | null; balance: CashBalance | null; recovered: bigint | null; settlement: unknown; canDecide: boolean; mine: boolean; createdAt: string;
};

export type ExpenseOverview = {
  access: ExpenseAccess;
  myClaims: ClaimItem[];
  myAdvances: AdvanceItem[];
  toDecideClaims: ClaimItem[];
  toDecideAdvances: AdvanceItem[];
  toPay: ClaimItem[];
  inPayroll: ClaimItem[];
  advancesToPay: AdvanceItem[];
  openCash: AdvanceItem[];
  recentPaid: ClaimItem[];
  sites: { value: string; label: string }[];
  myOpenCash: { value: string; label: string }[];
};

export async function expenseOverview(ctx: AppContext): Promise<Result<ExpenseOverview>> {
  const a = expenseAccess(ctx);
  if (!a.self && !a.view && !a.team) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const me = ctx.actor.employeeId ?? "";
  const team = [...ctx.actor.teamIds];
  const since = day(addDays(todayIST(), -400));
  const seeAll = a.view;
  const claimWhere = seeAll ? { tenantId: T } : { tenantId: T, employeeId: { in: [me, ...(a.team ? team : [])].filter(Boolean) } };
  const [claims, advances, sites] = await Promise.all([
    prisma.expenseClaim.findMany({
      where: { ...claimWhere, OR: [{ status: { in: ["SUBMITTED", "APPROVED"] } }, { createdAt: { gte: since } }] },
      select: { id: true, employeeId: true, projectId: true, category: true, spentOn: true, amountPaise: true, description: true, receiptSize: true, status: true, rejectReason: true, paidVia: true, paidMonth: true, payrollInputId: true, advanceId: true },
      orderBy: [{ spentOn: "desc" }, { createdAt: "desc" }],
      take: 2000,
    }),
    prisma.employeeAdvance.findMany({ where: { ...claimWhere, OR: [{ status: { in: ["REQUESTED", "APPROVED", "PAID"] } }, { createdAt: { gte: since } }] }, orderBy: { createdAt: "desc" }, take: 500 }),
    prisma.project.findMany({ where: { tenantId: T, status: { in: ["ACTIVE", "ON_HOLD", "PLANNED"] } }, select: { id: true, name: true, code: true }, orderBy: { name: "asc" } }),
  ]);
  // A claim whose payroll line went with a deleted run is back to waiting for payment.
  const lineIds = claims.map((c) => c.payrollInputId).filter((x): x is string => !!x);
  const live = new Set((await prisma.payrollInput.findMany({ where: { tenantId: T, id: { in: lineIds } }, select: { id: true } })).map((l) => l.id));
  const dangling = claims.filter((c) => c.payrollInputId && !live.has(c.payrollInputId) && c.status === "APPROVED");
  if (dangling.length) {
    await prisma.expenseClaim.updateMany({ where: { id: { in: dangling.map((c) => c.id) } }, data: { payrollInputId: null, paidVia: null, paidMonth: null } });
    for (const c of dangling) Object.assign(c, { payrollInputId: null, paidVia: null, paidMonth: null });
  }
  const empIds = [...new Set([...claims.map((c) => c.employeeId), ...advances.map((r) => r.employeeId)])];
  const emps = new Map((await prisma.employee.findMany({ where: { tenantId: T, id: { in: empIds } }, select: { id: true, fullName: true, code: true } })).map((e) => [e.id, e]));
  const allSites = await prisma.project.findMany({ where: { tenantId: T, id: { in: [...new Set([...claims.map((c) => c.projectId), ...advances.map((r) => r.projectId)].filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
  const siteName = new Map(allSites.map((s) => [s.id, s.name]));
  const loans = new Map((await prisma.payrollLoan.findMany({ where: { tenantId: T, id: { in: advances.map((r) => r.loanId).filter((x): x is string => !!x) } }, select: { id: true, balancePaise: true, principalPaise: true } })).map((l) => [l.id, l]));

  const claimItem = (c: (typeof claims)[number]): ClaimItem => ({
    id: c.id, employeeId: c.employeeId, employee: emps.get(c.employeeId)?.fullName ?? "Former employee", code: emps.get(c.employeeId)?.code ?? "",
    site: c.projectId ? siteName.get(c.projectId) ?? null : null, category: c.category, spentOn: key(c.spentOn)!, amount: c.amountPaise, description: c.description,
    hasBill: !!c.receiptSize, status: c.status, rejectReason: c.rejectReason, paidVia: c.paidVia, paidMonth: c.paidMonth, inPayroll: !!c.payrollInputId,
    againstCash: !!c.advanceId, canDecide: c.status === "SUBMITTED" && canDecide(ctx, c.employeeId), mine: c.employeeId === me,
  });
  const advItems: AdvanceItem[] = [];
  for (const r of advances) {
    const loan = r.loanId ? loans.get(r.loanId) : undefined;
    advItems.push({
      id: r.id, employeeId: r.employeeId, employee: emps.get(r.employeeId)?.fullName ?? "Former employee", code: emps.get(r.employeeId)?.code ?? "",
      kind: r.kind, amount: r.amountPaise, months: r.months, reason: r.reason, site: r.projectId ? siteName.get(r.projectId) ?? null : null,
      status: r.status, rejectReason: r.rejectReason, paidOn: key(r.paidOn), balance: r.kind === "SITE_CASH" && r.status === "PAID" ? await siteCashBalance(T, r.id, r.amountPaise) : null,
      recovered: loan ? loan.principalPaise - loan.balancePaise : null, settlement: r.settlement, canDecide: r.status === "REQUESTED" && canDecide(ctx, r.employeeId), mine: r.employeeId === me, createdAt: r.createdAt.toISOString(),
    });
  }
  const items = claims.map(claimItem);
  return ok({
    access: a,
    myClaims: items.filter((c) => c.mine),
    myAdvances: advItems.filter((r) => r.mine),
    toDecideClaims: items.filter((c) => c.canDecide),
    toDecideAdvances: advItems.filter((r) => r.canDecide),
    toPay: seeAll ? items.filter((c) => c.status === "APPROVED" && !c.inPayroll && !c.againstCash) : [],
    inPayroll: seeAll ? items.filter((c) => c.status === "APPROVED" && c.inPayroll) : [],
    advancesToPay: seeAll ? advItems.filter((r) => r.status === "APPROVED") : [],
    openCash: seeAll ? advItems.filter((r) => r.kind === "SITE_CASH" && r.status === "PAID") : [],
    recentPaid: seeAll ? items.filter((c) => c.status === "PAID").slice(0, 50) : [],
    sites: sites.map((s) => ({ value: s.id, label: `${s.name} (${s.code})` })),
    myOpenCash: advItems.filter((r) => r.mine && r.kind === "SITE_CASH" && r.status === "PAID").map((r) => ({ value: r.id, label: `${r.site ?? "Site"}: ${fmt(r.balance?.left ?? r.amount)} left` })),
  });
}

/** Unpaid approved claims and running advances for one person, for the final settlement. */
export async function openDuesFor(tenantId: string, employeeId: string) {
  const [claims, cash] = await Promise.all([
    prisma.expenseClaim.findMany({ where: { tenantId, employeeId, status: "APPROVED", payrollInputId: null, advanceId: null }, select: { amountPaise: true } }),
    prisma.employeeAdvance.findMany({ where: { tenantId, employeeId, kind: "SITE_CASH", status: "PAID" }, select: { id: true, amountPaise: true } }),
  ]);
  let cashLeft = BigInt(0);
  for (const c of cash) cashLeft += (await siteCashBalance(tenantId, c.id, c.amountPaise)).left;
  return { claimsDue: claims.reduce((t, c) => t + c.amountPaise, BigInt(0)), siteCashLeft: cashLeft, openSiteCash: cash.length };
}

export type { EmployeeAdvance };
