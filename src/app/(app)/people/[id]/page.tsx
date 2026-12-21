import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, FileText } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { getEmployeeProfile } from "@/lib/services/employees";
import { getEmployeeAttendanceInfo, listEsiCoverage } from "@/lib/services/employee-attendance";
import { employeeDocuments } from "@/lib/services/documents";
import { EmployeeProfile } from "@/components/people/employee-profile";
import { Card, CardBody } from "@/components/ui/card";
import { revealFieldAction } from "./actions";

export const metadata = { title: "Profile · HRMS" };

export default async function EmployeeProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission(["directory.view", "employee.view.all", "employee.view.team"]);
  const profile = await getEmployeeProfile(ctx, id);
  if (!profile) notFound();
  const [attendance, esi, docs] = await Promise.all([
    profile.work ? getEmployeeAttendanceInfo(ctx, id) : null,
    profile.statutory ? listEsiCoverage(ctx, id) : null,
    employeeDocuments(ctx, id),
  ]);
  // Shown only to people who may see this person's documents (HR, MD, their supervisor, themselves).
  const docList = docs.ok ? docs.data.current : null;
  const attention = docList ? docList.filter((d) => d.expiry === "expired" || d.expiry === "due").length : 0;
  return (
    <div className="flex flex-col gap-4">
      <EmployeeProfile
        p={profile}
        attendance={attendance}
        esi={esi}
        revealAction={revealFieldAction}
        backLink={
          <Link href="/people" className="mb-2 inline-flex min-h-9 items-center gap-1 text-sm text-fg-muted hover:text-primary">
            <ChevronLeft className="size-4" /> People
          </Link>
        }
      />
      {docList && (
        <Card>
          <CardBody>
            <Link href={`/documents/employee/${id}`} className="flex items-center justify-between gap-3 hover:text-primary">
              <span className="flex items-center gap-2 font-medium">
                <FileText className="size-4" aria-hidden /> Documents
              </span>
              <span className="text-sm text-fg-muted">
                {docList.length} on file{attention ? `, ${attention} expired or running out within 30 days` : ""}
              </span>
            </Link>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
