// Audit trail for the tasks module (MODULES.md §5). `audit()` from the session
// helpers reads request headers, which throw outside a request (tests, jobs,
// scripts). auditSafe never lets the audit write break the business action:
//  - inside a request it calls audit() (IP, user agent, WEB/API channel);
//  - outside one it writes the same AuditLog row without request meta (channel JOB);
//  - job contexts built by report.ts (sessionId "system") are skipped.
import "server-only";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";

export type AuditChange = { before?: unknown; after?: unknown; reason?: string };

const json = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export async function auditSafe(ctx: AppContext | null | undefined, action: string, entityType: string, entityId?: string | null, change?: AuditChange): Promise<void> {
  if (!ctx || ctx.sessionId === "system") return;
  try {
    await audit(ctx, action, entityType, entityId ?? null, change);
    return;
  } catch {
    // Not inside a request (headers() unavailable): fall through to a plain row.
  }
  try {
    await prisma.auditLog.create({
      data: {
        tenantId: ctx.tenant.id,
        userId: ctx.user.id,
        action,
        entityType,
        entityId: entityId ?? null,
        beforeJson: json(change?.before),
        afterJson: json(change?.after),
        reason: change?.reason,
        channel: "JOB",
      },
    });
  } catch {
    // Auditing must never fail the action it records.
  }
}

