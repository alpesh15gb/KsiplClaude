import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { getEmployeeForEdit } from "@/lib/services/employees";
import { getEmployeeAttendanceInfo, listEsiCoverage } from "@/lib/services/employee-attendance";
import { getEmployeeLogin } from "@/lib/services/access";
import { PageHeader } from "@/components/ui/misc";
import { EditEmployee } from "@/components/people/edit-employee";
import { EmployeeStatusPill } from "@/components/people/people-ui";
import {
  updatePersonalAction,
  updateContactAction,
  updateStatutoryAction,
  addBankAccountAction,
  updateEmergencyAction,
  updateEmploymentAction,
  changeJobAction,
  activateAction,
  noticeAction,
  exitAction,
  updateAttendanceAction,
  recordEsiDecisionAction,
  saveLoginAction,
} from "./actions";

export const metadata = { title: "Edit employee · HRMS" };

export default async function EditEmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission("employee.manage");
  const data = await getEmployeeForEdit(ctx, id);
  if (!data) notFound();
  const [attendance, esi, login] = await Promise.all([getEmployeeAttendanceInfo(ctx, id), listEsiCoverage(ctx, id), getEmployeeLogin(ctx, id)]);
  return (
    <div>
      <PageHeader
        title={`Edit ${data.fullName}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="tnum">{data.code}</span>
            {data.designation && <span>· {data.designation}</span>}
            <EmployeeStatusPill status={data.status} />
          </span>
        }
        back={
          <Link href={`/people/${data.id}`} className="mb-1 inline-flex min-h-9 items-center gap-1 text-sm text-fg-muted hover:text-primary">
            <ChevronLeft className="size-4" /> Back to profile
          </Link>
        }
      />
      <EditEmployee
        data={data}
        attendance={attendance}
        esi={esi}
        login={login}
        saveLogin={saveLoginAction}
        actions={{
          updatePersonal: updatePersonalAction,
          updateContact: updateContactAction,
          updateStatutory: updateStatutoryAction,
          addBankAccount: addBankAccountAction,
          updateEmergency: updateEmergencyAction,
          updateEmployment: updateEmploymentAction,
          changeJob: changeJobAction,
          activate: activateAction,
          notice: noticeAction,
          exit: exitAction,
          updateAttendance: updateAttendanceAction,
          recordEsi: recordEsiDecisionAction,
        }}
      />
    </div>
  );
}
