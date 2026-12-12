import { forbidden } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { BackLink } from "@/components/org/back-link";
import { canManagePayrollSettings, getPayrollSettings } from "@/lib/services/payroll-settings";
import { PayrollSettingsForm } from "./_components/payroll-settings-form";

export const metadata = { title: "Payroll settings" };

export default async function PayrollSettingsPage() {
  const ctx = await requirePermission(["payroll.run", "settings.manage"]);
  const res = await getPayrollSettings(ctx);
  if (!res.ok) forbidden();
  return (
    <>
      <PageHeader
        back={<BackLink href="/organization" label="Organization" />}
        title="Payroll settings"
        description="How payroll reads the Labour Codes for your company. These apply to every payroll run."
      />
      <PayrollSettingsForm settings={res.data} canManage={canManagePayrollSettings(ctx)} />
    </>
  );
}
