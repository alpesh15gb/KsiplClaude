// Builds an AppContext for a user without a session. Used by the payroll demo seed and tests only.
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { effectiveRoles, primaryRole } from "@/lib/rbac";

export async function contextForUser(userId: string): Promise<AppContext> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const [tenant, roleRows, employee, reports] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({ where: { id: u.tenantId } }),
    prisma.userRole.findMany({ where: { userId: u.id, revokedAt: null } }),
    u.employeeId
      ? prisma.employee.findUnique({ where: { id: u.employeeId }, select: { id: true, fullName: true, preferredName: true, photoUrl: true, code: true, designation: { select: { name: true } } } })
      : null,
    u.employeeId ? prisma.employee.findMany({ where: { reportingManagerId: u.employeeId, status: { in: ["ACTIVE", "ON_NOTICE", "INVITED"] } }, select: { id: true } }) : [],
  ]);
  const roles = effectiveRoles({ stored: roleRows.map((r) => r.role), hasEmployee: !!employee, directReportCount: reports.length });
  const hr = roleRows.find((r) => r.role === "HR_ADMIN");
  const team = new Set(reports.map((r) => r.id));
  return {
    sessionId: "system",
    user: { id: u.id, name: u.name, email: u.email, phone: u.phone, employeeId: u.employeeId, mustChangePassword: false },
    roles,
    primaryRole: primaryRole(roles),
    actor: { userId: u.id, roles, employeeId: u.employeeId, teamIds: team, directIds: team, dottedIds: new Set(), hrCanSeeSalary: hr ? hr.canSeeSalary : undefined },
    tenant,
    employee: employee ? { id: employee.id, fullName: employee.fullName, preferredName: employee.preferredName, photoUrl: employee.photoUrl, code: employee.code, designation: employee.designation?.name ?? null } : null,
  };
}
