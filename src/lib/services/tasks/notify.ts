// In-app bell for task, timesheet, approval and expense events (spec §7.10).
// Each new bell entry is also queued for phone push, and approval alerts for SMS
// and WhatsApp, when those are set up in Settings > Messages (services/messaging).
import "server-only";
import { prisma } from "@/lib/db";
import { queueDeliveries } from "@/lib/services/messaging";
import { istTime } from "./core";

export type NotifyInput = {
  tenantId: string;
  to: string | null | undefined;
  kind: string;
  title: string;
  body?: string | null;
  href?: string | null;
  taskId?: string | null;
  actorEmployeeId?: string | null;
  /** Kinds that may be merged: same key within 5 minutes bumps a counter. */
  mergeKey?: string;
  mergedTitle?: (count: number) => string;
  /** Blocked/Reopened bypass quiet hours (spec §7.10). */
  urgent?: boolean;
};

const MERGE_WINDOW_MS = 5 * 60_000;

/** Quiet hours 21:00–08:00 IST: hold until 08:00 IST. */
export function holdUntil(now: Date, start = "21:00", end = "08:00"): Date | null {
  const t = istTime(now);
  const inQuiet = start > end ? t >= start || t < end : t >= start && t < end;
  if (!inQuiet) return null;
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  const [eh, em] = end.split(":").map(Number);
  const target = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), eh, em) - 5.5 * 3600_000);
  if (target.getTime() <= now.getTime()) target.setUTCDate(target.getUTCDate() + 1);
  return target;
}

export async function notify(n: NotifyInput, now = new Date()) {
  if (!n.to || n.to === n.actorEmployeeId) return null;
  if (n.mergeKey) {
    const groupKey = `${n.mergeKey}:${n.to}`;
    const recent = await prisma.workNotification.findFirst({
      where: { tenantId: n.tenantId, groupKey, readAt: null, createdAt: { gte: new Date(now.getTime() - MERGE_WINDOW_MS) } },
      orderBy: { createdAt: "desc" },
    });
    if (recent) {
      const count = recent.count + 1;
      return prisma.workNotification.update({
        where: { id: recent.id },
        data: { count, title: n.mergedTitle ? n.mergedTitle(count) : n.title, body: n.body ?? recent.body, href: count > 1 ? "/tasks" : recent.href },
      });
    }
  }
  const row = await prisma.workNotification.create({
    data: {
      tenantId: n.tenantId,
      recipientEmployeeId: n.to,
      kind: n.kind,
      title: n.title,
      body: n.body ?? null,
      href: n.href ?? null,
      taskId: n.taskId ?? null,
      actorEmployeeId: n.actorEmployeeId ?? null,
      groupKey: n.mergeKey ? `${n.mergeKey}:${n.to}` : null,
      holdUntil: n.urgent ? null : holdUntil(now),
    },
  });
  try {
    await queueDeliveries({ tenantId: row.tenantId, notificationId: row.id, recipientEmployeeId: row.recipientEmployeeId, kind: row.kind, title: row.title, body: row.body, href: row.href, holdUntil: row.holdUntil });
  } catch (e) {
    // The bell entry is what matters; a queue hiccup must never fail the action that raised it.
    console.error("[messages] couldn't queue phone alerts", e);
  }
  return row;
}

/** Email hook for the end-of-day summary and MD digest (setting, default off). */
export async function deliverEmail(to: string | null, subject: string, text: string): Promise<boolean> {
  if (!to) return false;
  if (process.env.TASKS_LOG_DELIVERY === "true") console.info(`[email] ${to}: ${subject}\n${text}`);
  return true;
}

export async function listNotifications(tenantId: string, employeeId: string, limit = 30, now = new Date()) {
  const [items, unread] = await Promise.all([
    prisma.workNotification.findMany({
      where: { tenantId, recipientEmployeeId: employeeId, OR: [{ holdUntil: null }, { holdUntil: { lte: now } }] },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    prisma.workNotification.count({ where: { tenantId, recipientEmployeeId: employeeId, readAt: null, OR: [{ holdUntil: null }, { holdUntil: { lte: now } }] } }),
  ]);
  return { items, unread };
}

export async function markRead(tenantId: string, employeeId: string, ids?: string[]) {
  await prisma.workNotification.updateMany({
    where: { tenantId, recipientEmployeeId: employeeId, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
}
