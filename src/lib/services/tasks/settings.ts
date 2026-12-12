// Task and timesheet settings (spec §7.11, §8.6): one tenant row plus
// optional department overrides. Missing rows fall back to the defaults.
import "server-only";
import type { TaskSettings, TimesheetPolicy } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { auditSafe } from "./audit";

export async function getTaskSettings(tenantId: string, departmentId?: string | null): Promise<TaskSettings> {
  const rows = await prisma.taskSettings.findMany({ where: { tenantId, OR: [{ departmentId: null }, ...(departmentId ? [{ departmentId }] : [])] } });
  const dept = rows.find((r) => r.departmentId === departmentId && departmentId);
  const base = rows.find((r) => r.departmentId === null);
  if (dept) return dept;
  if (base) return base;
  return prisma.taskSettings.create({ data: { tenantId } });
}

/** Pass `ctx` (optional) so the change is written to the audit log. */
export async function updateTaskSettings(tenantId: string, patch: Partial<Omit<TaskSettings, "id" | "tenantId" | "departmentId" | "createdAt" | "updatedAt">>, ctx?: AppContext | null) {
  const s = await getTaskSettings(tenantId);
  const updated = await prisma.taskSettings.update({ where: { id: s.id }, data: patch });
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const k of Object.keys(patch) as (keyof typeof patch)[]) {
    if (JSON.stringify(s[k]) !== JSON.stringify(updated[k])) {
      before[k] = s[k];
      after[k] = updated[k];
    }
  }
  if (Object.keys(after).length) await auditSafe(ctx, "tasks.settings_update", "TaskSettings", s.id, { before, after });
  return updated;
}

/** A person's timesheet policy: department override, else company row, else defaults. */
export async function getTimesheetPolicy(tenantId: string, departmentId?: string | null): Promise<TimesheetPolicy> {
  const rows = await prisma.timesheetPolicy.findMany({ where: { tenantId, OR: [{ departmentId: null }, ...(departmentId ? [{ departmentId }] : [])] } });
  const dept = departmentId ? rows.find((r) => r.departmentId === departmentId) : undefined;
  const base = rows.find((r) => r.departmentId === null);
  if (dept) return dept;
  if (base) return base;
  const existing = await prisma.timesheetPolicy.findFirst({ where: { tenantId, departmentId: null } });
  return existing ?? prisma.timesheetPolicy.create({ data: { tenantId } });
}
