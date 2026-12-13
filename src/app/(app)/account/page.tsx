import { requireContext } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/rbac";
import { listMySessions } from "@/lib/services/account";
import { PageHeader, DetailItem } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Avatar } from "@/components/ui/avatar";
import { formatDate } from "@/lib/utils";
import { PasswordForm } from "./_components/password-form";
import { Devices } from "./_components/devices";
import { changePasswordAction } from "./actions";

export const metadata = { title: "My account" };

export default async function AccountPage() {
  const ctx = await requireContext();
  const [devices, user] = await Promise.all([
    listMySessions(ctx),
    prisma.user.findFirst({ where: { id: ctx.user.id, tenantId: ctx.tenant.id }, select: { passwordHash: true, lastLoginAt: true, createdAt: true } }),
  ]);
  const name = ctx.employee?.fullName ?? ctx.user.name;

  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      <PageHeader title="My account" description="Your sign-in details and the devices you're signed in on." />

      <Card>
        <CardBody className="flex items-center gap-4">
          <Avatar name={name} src={ctx.employee?.photoUrl} size={52} />
          <dl className="grid grid-cols-1 min-w-0 flex-1 gap-3 sm:grid-cols-3">
            <DetailItem label="Name" value={name} />
            <DetailItem label="Signs in with" value={[ctx.user.email, ctx.user.phone ? `+91 ${ctx.user.phone}` : null].filter(Boolean).join(" or ") || "—"} />
            <DetailItem label="Roles" value={ctx.roles.map((r) => ROLE_LABEL[r]).join(", ")} />
          </dl>
        </CardBody>
      </Card>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-6">
        <Card>
          <CardHeader
            title="Change password"
            description={user?.passwordHash ? `Account created ${formatDate(user.createdAt)}` : "You sign in with a mobile code. Ask HR to set a password if you need one."}
          />
          <CardBody>{user?.passwordHash ? <PasswordForm action={changePasswordAction} /> : null}</CardBody>
        </Card>

        <Card>
          <CardHeader title="Signed-in devices" description={`${devices.length} ${devices.length === 1 ? "device" : "devices"} · times in IST`} />
          <div className="pt-2">
            <Devices devices={devices} />
          </div>
        </Card>
      </div>
    </div>
  );
}
