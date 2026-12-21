// HR alerts for attendance (AttendanceAlert): faked phone location, device offline, relay silent, rejected
// webhooks, punches into a locked period. Raised by jobs and intake (no AppContext); resolved by HR.
import "server-only";
import type { AttendanceAlertKind, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { ok, fail, denied, NOT_FOUND, type Result } from "@/lib/services/org-common";

type Db = PrismaClient | Prisma.TransactionClient;

export async function raiseAlert(
  tenantId: string,
  a: { kind: AttendanceAlertKind; title: string; message: string; employeeId?: string | null; details?: Record<string, unknown> },
  db: Db = prisma,
) {
  // One open alert per kind and subject: repeats refresh it instead of piling up (except faked locations,
  // and punches that look wrong, where each attempt matters).
  if (a.kind !== "MOCK_LOCATION" && a.kind !== "SUSPECT_PUNCH") {
    const open = await db.attendanceAlert.findFirst({
      where: { tenantId, kind: a.kind, employeeId: a.employeeId ?? null, resolvedAt: null, title: a.title },
      select: { id: true },
    });
    if (open) {
      await db.attendanceAlert.update({ where: { id: open.id }, data: { message: a.message, occurredAt: new Date(), details: (a.details ?? undefined) as Prisma.InputJsonValue | undefined } });
      return open.id;
    }
  }
  const row = await db.attendanceAlert.create({
    data: { tenantId, kind: a.kind, title: a.title, message: a.message, employeeId: a.employeeId ?? null, details: (a.details ?? undefined) as Prisma.InputJsonValue | undefined },
    select: { id: true },
  });
  return row.id;
}

/** Engine notifyHr events → alerts. Only events HR can act on become alerts; the rest are logged by the engine. */
export async function engineNotify(tenantId: string, event: string, details: Record<string, unknown>) {
  const map: Record<string, { kind: AttendanceAlertKind; title: string; message: string }> = {
    "ebio.webhook.ip_rejected": { kind: "WEBHOOK_REJECTED", title: "Punches sent from an address that isn't allowed", message: "eBioServer sent punches from an address that isn't on the allowed list, so they were turned away. Check the allowed addresses on the Devices screen." },
    "ebio.webhook.decrypt_failed": { kind: "WEBHOOK_REJECTED", title: "Punches couldn't be read", message: "eBioServer sent punches that couldn't be decrypted. The encryption key saved here may not match the one in eBioServer." },
    "ebio.relay.webhook_rejected": { kind: "WEBHOOK_REJECTED", title: "Relay forwarded punches that were turned away", message: "The on-site relay forwarded a batch that couldn't be accepted. Open the sync log for details." },
    "ebio.punch_in_locked_period": { kind: "LOCKED_PERIOD_PUNCH", title: "Punches arrived for a locked month", message: "Some punches belong to days already locked for payroll. They are stored but don't change those days unless you reopen the month." },
  };
  const m = map[event];
  if (!m) return;
  await raiseAlert(tenantId, { ...m, details: { event, ...details } });
}

export type AlertRow = {
  id: string; kind: AttendanceAlertKind; title: string; message: string; occurredAt: Date; resolvedAt: Date | null;
  resolution: string | null; employee: { id: string; fullName: string; code: string } | null; details: unknown;
};

export async function listAlerts(ctx: AppContext, opts: { open?: boolean; take?: number } = {}): Promise<Result<AlertRow[]>> {
  const no = denied(ctx, ["attendance.manage", "devices.manage"]);
  if (no) return no;
  const rows = await prisma.attendanceAlert.findMany({
    where: { tenantId: ctx.tenant.id, ...(opts.open === false ? {} : { resolvedAt: null }) },
    orderBy: { occurredAt: "desc" },
    take: opts.take ?? 100,
  });
  const ids = [...new Set(rows.map((r) => r.employeeId).filter((x): x is string => !!x))];
  const emps = ids.length ? await prisma.employee.findMany({ where: { tenantId: ctx.tenant.id, id: { in: ids } }, select: { id: true, fullName: true, code: true } }) : [];
  const by = new Map(emps.map((e) => [e.id, e]));
  return ok(rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, message: r.message, occurredAt: r.occurredAt, resolvedAt: r.resolvedAt, resolution: r.resolution, employee: r.employeeId ? by.get(r.employeeId) ?? null : null, details: r.details })));
}

export async function countOpenAlerts(tenantId: string) {
  return prisma.attendanceAlert.count({ where: { tenantId, resolvedAt: null } });
}

export async function resolveAlert(ctx: AppContext, input: { id: string; resolution?: string }): Promise<Result<{ id: string }>> {
  const no = denied(ctx, ["attendance.manage", "devices.manage"]);
  if (no) return no;
  const row = await prisma.attendanceAlert.findFirst({ where: { id: input.id, tenantId: ctx.tenant.id } });
  if (!row) return fail(404, NOT_FOUND);
  if (row.resolvedAt) return ok({ id: row.id }, "Already cleared.");
  const resolution = (input.resolution ?? "").trim().slice(0, 300) || null;
  await prisma.attendanceAlert.update({ where: { id: row.id }, data: { resolvedAt: new Date(), resolvedById: ctx.user.id, resolution } });
  await audit(ctx, "attendance.alert.resolve", "AttendanceAlert", row.id, { before: { resolvedAt: null }, after: { resolution } });
  return ok({ id: row.id }, "Alert cleared.");
}
