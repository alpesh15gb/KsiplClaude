import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { EmployeeImport } from "@/components/people/employee-import";

export const metadata = { title: "Import employees · HRMS" };

export default async function ImportEmployeesPage() {
  await requirePermission("employee.manage");
  return (
    <div>
      <PageHeader
        title="Import employees"
        description="Add or update many people at once from an Excel sheet. Nothing is saved until you've seen every row's check."
        back={
          <Link href="/people" className="mb-1 inline-flex min-h-9 items-center gap-1 text-sm text-fg-muted hover:text-primary">
            <ChevronLeft className="size-4" /> People
          </Link>
        }
      />
      <EmployeeImport />
    </div>
  );
}
