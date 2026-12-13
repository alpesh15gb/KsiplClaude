import Link from "next/link";
import { UserRound } from "lucide-react";
import { requireContext } from "@/lib/auth/session";
import { getEmployeeProfile, getMySelfServiceValues } from "@/lib/services/employees";
import { ROLE_LABEL } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/misc";
import { EmployeeProfile } from "@/components/people/employee-profile";
import { SelfDetailsButton, SelfEmergencyButton } from "@/components/people/self-service";
import { revealFieldAction } from "../people/[id]/actions";
import { updateMyDetailsAction, updateMyEmergencyAction } from "./actions";

export const metadata = { title: "My profile · HRMS" };

export default async function MePage() {
  const ctx = await requireContext();

  if (!ctx.employee) {
    return (
      <div>
        <PageHeader title="My profile" />
        <div className="flex flex-col items-center gap-3 rounded-[10px] border border-border bg-surface shadow-card px-6 py-12 text-center">
          <UserRound className="size-10 text-muted" strokeWidth={1.5} aria-hidden />
          <h2 className="text-base font-semibold">Hi {ctx.user.name}, you don&apos;t have an employee profile here</h2>
          <p className="max-w-md text-sm text-fg-muted">
            Your sign-in is set up as {ROLE_LABEL[ctx.primaryRole]}, which isn&apos;t linked to an employee record, so there are no
            attendance, leave or payslip details to show. {ctx.user.email && <>You&apos;re signed in as {ctx.user.email}.</>}
          </p>
          <Button asChild variant="secondary">
            <Link href="/">Go to Home</Link>
          </Button>
        </div>
      </div>
    );
  }

  const [profile, self] = await Promise.all([getEmployeeProfile(ctx, ctx.employee.id), getMySelfServiceValues(ctx)]);
  if (!profile || !self) {
    return (
      <div>
        <PageHeader title="My profile" />
        <p className="text-sm text-fg-muted">We couldn&apos;t load your profile just now. Refresh the page, or ask HR if it keeps happening.</p>
      </div>
    );
  }
  const editable = profile.status !== "EXITED";

  return (
    <EmployeeProfile
      p={profile}
      revealAction={revealFieldAction}
      selfEdit={{
        personal: editable ? (
          <SelfDetailsButton
            values={{ preferredName: self.preferredName, bloodGroup: self.bloodGroup, personalEmail: self.personalEmail, currentAddress: self.currentAddress }}
            action={updateMyDetailsAction}
          />
        ) : undefined,
        emergency: editable ? <SelfEmergencyButton contacts={self.emergencyContacts} action={updateMyEmergencyAction} /> : undefined,
      }}
    />
  );
}
