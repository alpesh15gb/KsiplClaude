import { AlertTriangle, Wallet } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { BackLink } from "@/components/payroll/ui";
import { myPayslips } from "@/lib/services/payroll/outputs";
import { MyPay } from "../_components/my-pay";

export const metadata = { title: "My payslips" };

export default async function PayslipsPage() {
  const ctx = await requirePermission(["payroll.self"]);
  const res = await myPayslips(ctx);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader back={<BackLink href="/payroll" label="Payroll" />} title="My payslips" description="Every month's payslip, on the web and the phone app." />
      {res.ok ? <MyPay slips={res.data} /> : <Card><EmptyState icon={res.status === 403 ? Wallet : AlertTriangle} title={res.error} /></Card>}
    </div>
  );
}
