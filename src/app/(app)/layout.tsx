import { requireContext } from "@/lib/auth/session";
import { AppShell } from "@/components/layout/app-shell";
import { countWaiting } from "@/lib/services/approvals";
import { can } from "@/lib/rbac";
import { ForcedPasswordScreen } from "./account/_components/forced-password-screen";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireContext();
  // A temporary password must be changed first: show only that screen, with no navigation,
  // whatever page was asked for (works for /account/password too).
  if (ctx.user.mustChangePassword) {
    return <ForcedPasswordScreen name={ctx.employee?.preferredName ?? ctx.employee?.fullName.split(" ")[0] ?? ctx.user.name} companyName={ctx.tenant.name} />;
  }
  const waiting = can(ctx.roles, "approvals.inbox") ? await countWaiting(ctx).catch(() => 0) : 0;
  return (
    <AppShell
      badges={{ "/approvals": waiting }}
      roles={ctx.roles}
      primaryRole={ctx.primaryRole}
      userName={ctx.employee?.preferredName ?? ctx.employee?.fullName ?? ctx.user.name}
      designation={ctx.employee?.designation ?? null}
      photoUrl={ctx.employee?.photoUrl ?? null}
      companyName={ctx.tenant.name}
    >
      {children}
    </AppShell>
  );
}
