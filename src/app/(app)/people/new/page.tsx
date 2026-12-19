import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { getAddEmployeeFormData } from "@/lib/services/employees";
import { loginRoleOptions } from "@/lib/services/access";
import { can } from "@/lib/rbac";
import { PageHeader } from "@/components/ui/misc";
import { AddEmployeeForm } from "@/components/people/add-employee-form";
import { createEmployeeAction } from "./actions";

export const metadata = { title: "Add employee · HRMS" };

export default async function NewEmployeePage() {
  const ctx = await requirePermission("employee.manage");
  const data = await getAddEmployeeFormData(ctx);
  return (
    <div>
      <PageHeader
        title="Add employee"
        description={can(ctx.roles, "access.manage") ? "Four short steps, including their login. Save as a draft if you don't have everything yet." : "Three short steps. Save as a draft if you don't have everything yet."}
        back={
          <Link href="/people" className="mb-1 inline-flex min-h-9 items-center gap-1 text-sm text-fg-muted hover:text-primary">
            <ChevronLeft className="size-4" /> People
          </Link>
        }
      />
      <AddEmployeeForm
        masters={data.masters}
        managers={data.managers}
        suggestedCode={data.suggestedCode}
        suggestedBiometric={data.suggestedBiometric}
        today={data.today}
        createAction={createEmployeeAction}
        loginRoles={can(ctx.roles, "access.manage") ? loginRoleOptions(ctx) : undefined}
      />
    </div>
  );
}
