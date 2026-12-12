import type { EmployeeStatus } from "@prisma/client";
import { can } from "@/lib/rbac";
import { ApiError, ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { ACTIVE_STATUSES, listDirectory } from "@/lib/api/people";
import { EmployeeListQuerySchema } from "@/shared/schemas";
import { EMPLOYEE_STATUSES } from "@/shared/roles";

// GET /api/v1/employees?q=&departmentId=&branchId=&status=&cursor=&limit=
// Directory list: directory-level fields for everyone.
export const GET = authed("directory.view", async (req, { ctx }) => {
  const q = readQuery(req, EmployeeListQuerySchema);
  let statuses: EmployeeStatus[] = ACTIVE_STATUSES;
  if (q.status) {
    const asked = [...new Set(q.status.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean))];
    const bad = asked.filter((s) => !(EMPLOYEE_STATUSES as readonly string[]).includes(s));
    if (bad.length) {
      throw new ApiError(422, "validation_failed", "Some details need fixing. Check the highlighted fields.", {
        status: `Unknown status: ${bad.join(", ")}. Use ${EMPLOYEE_STATUSES.join(", ")}.`,
      });
    }
    statuses = asked as EmployeeStatus[];
    // Draft and exited records are for people with company-wide employee access.
    if (statuses.some((s) => !ACTIVE_STATUSES.includes(s)) && !can(ctx.roles, "employee.view.all")) {
      throw new ApiError(403, "forbidden", "Only HR can list draft or exited employees.");
    }
  }
  const { items, meta } = await listDirectory(ctx, { ...q, statuses });
  return ok(items, meta);
});
