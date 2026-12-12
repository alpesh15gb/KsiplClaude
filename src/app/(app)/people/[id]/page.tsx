import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { getEmployeeProfile } from "@/lib/services/employees";
import { getEmployeeAttendanceInfo, listEsiCoverage } from "@/lib/services/employee-attendance";
import { EmployeeProfile } from "@/components/people/employee-profile";
import { revealFieldAction } from "./actions";

export const metadata = { title: "Profile · HRMS" };

export default async function EmployeeProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission(["directory.view", "employee.view.all", "employee.view.team"]);
  const profile = await getEmployeeProfile(ctx, id);
  if (!profile) notFound();
  const [attendance, esi] = await Promise.all([
    profile.work ? getEmployeeAttendanceInfo(ctx, id) : null,
    profile.statutory ? listEsiCoverage(ctx, id) : null,
  ]);
  return (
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
  );
}
