import { requirePermission } from "@/lib/auth/session";
import { getAttendanceSettings } from "@/lib/services/attendance/settings";
import { attendanceNavItems } from "@/lib/services/attendance/nav";
import { AttendanceNav } from "@/components/attendance/attendance-nav";
import { PageHeader } from "@/components/ui/misc";
import { AttendanceSettingsForm } from "@/components/attendance/hr/settings-form";
import { fmtIstDateTime } from "@/components/attendance/hr/format";

export const metadata = { title: "Settings · Attendance" };

export default async function AttendanceSettingsPage() {
  const ctx = await requirePermission("attendance.manage");
  const [nav, s] = await Promise.all([attendanceNavItems(ctx), getAttendanceSettings(ctx.tenant.id)]);
  const { updatedAt, ...initial } = s;
  return (
    <div>
      <PageHeader title="Attendance" />
      <AttendanceNav items={nav} />
      <div className="mb-4">
        <h2 className="text-[16px] font-semibold">Attendance settings</h2>
        <p className="text-sm text-fg-muted">
          Rules for the whole company. {updatedAt ? `Last changed ${fmtIstDateTime(updatedAt)}.` : "These are the starting settings; nobody has changed them yet."}
        </p>
      </div>
      <AttendanceSettingsForm key={updatedAt ? new Date(updatedAt).toISOString() : "default"} initial={initial} />
    </div>
  );
}
