import Link from "next/link";
import { Building, ChevronRight, Database, Layers, ListTodo, MapPin, Badge as BadgeIcon } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { PageHeader } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { getCompanySettings, listLegalEntities, TIMEZONES, describeWorkingWeek } from "@/lib/services/org";
import { CompanySettingsForm } from "@/components/org/company-settings";
import { LegalEntities } from "@/components/org/legal-entities";

export const metadata = { title: "Organization" };

function financialYear(d = new Date()) {
  const ist = new Date(d.getTime() + 5.5 * 3600 * 1000);
  const y = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `FY ${y}–${String((y + 1) % 100).padStart(2, "0")}`;
}

export default async function OrganizationPage() {
  const ctx = await requirePermission(["org.manage", "org.statutory.manage"]);
  const canManage = can(ctx.roles, "org.manage");
  const canStatutory = can(ctx.roles, "org.statutory.manage");
  const T = ctx.tenant.id;

  const [settings, entities, counts] = await Promise.all([
    getCompanySettings(ctx),
    listLegalEntities(ctx),
    Promise.all([
      prisma.branch.count({ where: { tenantId: T, isActive: true } }),
      prisma.department.count({ where: { tenantId: T, isActive: true } }),
      prisma.designation.count({ where: { tenantId: T, isActive: true } }),
    ]),
  ]);

  const links = [
    { href: "/organization/branches", label: "Branches & sites", count: counts[0], icon: MapPin },
    { href: "/organization/departments", label: "Departments", count: counts[1], icon: Layers },
    { href: "/organization/designations", label: "Designations", count: counts[2], icon: BadgeIcon },
    { href: "/master-data", label: "Master data", count: null, icon: Database },
    { href: "/setup", label: "Setup checklist", count: null, icon: ListTodo },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Organization"
        description={`${settings.name} · ${describeWorkingWeek(settings.workingWeek)} · Salaries paid on day ${settings.payDayOfMonth}`}
      />

      {canManage && (
        <nav aria-label="Organization sections" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-3 sm:px-0 lg:grid-cols-5">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="shrink-0">
              <Card className="flex min-h-14 items-center gap-3 px-4 py-3 hover:border-primary/50 hover:bg-primary-soft/40">
                <l.icon className="size-5 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 flex-1 text-sm font-medium whitespace-nowrap">{l.label}</span>
                {l.count !== null && <span className="tnum text-sm text-fg-muted">{l.count}</span>}
                <ChevronRight className="size-4 text-fg-muted" aria-hidden />
              </Card>
            </Link>
          ))}
        </nav>
      )}

      <CompanySettingsForm settings={settings} timezones={[...TIMEZONES]} financialYear={financialYear()} canManage={canManage} />

      <LegalEntities entities={entities} canManage={canManage} canStatutory={canStatutory} />

      {!canManage && (
        <p className="flex items-center gap-2 text-xs text-fg-muted">
          <Building className="size-4" aria-hidden /> You can update statutory IDs and state registrations. Company settings and addresses are managed by HR Admin.
        </p>
      )}
    </div>
  );
}
