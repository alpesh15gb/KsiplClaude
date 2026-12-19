import Link from "next/link";
import { Search } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { canGrantRole } from "@/lib/rbac";
import { PageHeader } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { getAccessOptions, listAccessUsers, listEmployeesWithoutLogin, listGrants } from "@/lib/services/access";
import { GRANTABLE_ROLES, todayIstYmd } from "@/lib/services/access-shared";
import { UsersPanel } from "@/components/access/users-panel";
import { GrantsPanel } from "@/components/access/grants-panel";
import { RolesExplainer } from "@/components/access/roles-explainer";

export const metadata = { title: "Roles & access" };

const TABS = [
  { key: "users", label: "People & roles" },
  { key: "grants", label: "Extra access" },
  { key: "roles", label: "Who can see what" },
] as const;

const ROLE_FILTERS = [
  { value: "ALL", label: "All roles" },
  { value: "MD", label: "Managing Director" },
  { value: "HR_ADMIN", label: "HR Admin" },
  { value: "PAYROLL_ADMIN", label: "Payroll Admin" },
  { value: "AUDITOR", label: "Auditor" },
  { value: "MANAGER", label: "Supervisor" },
  { value: "EMPLOYEE", label: "Employee" },
  { value: "NONE", label: "No stored role" },
];

export default async function AccessPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission("access.manage");
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const tab = (TABS.find((t) => t.key === one(sp.tab))?.key ?? "users") as (typeof TABS)[number]["key"];
  const q = one(sp.q);
  const role = one(sp.role) || "ALL";

  const allowedRoles = GRANTABLE_ROLES.filter((r) => canGrantRole(ctx.roles, r));
  const today = todayIstYmd();

  return (
    <div>
      <PageHeader
        title="Roles & access"
        description="Who can sign in, what each person can do, and the small exceptions you've allowed. HR Admin can also set a login, password and role from Edit on any employee. Every change is recorded in the audit log."
      />

      <nav aria-label="Roles and access sections" className="-mx-4 mb-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key === "users" ? "/access" : `/access?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={cn(
              "-mb-px flex h-11 shrink-0 items-center border-b-2 border-transparent px-3 text-sm font-medium text-fg-muted hover:text-fg",
              tab === t.key && "border-primary text-primary",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "users" && (
        <>
          <form method="get" action="/access" className="mb-4 flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
              <Input name="q" defaultValue={q} placeholder="Search by name, email, mobile or code" aria-label="Search people" className="pl-9" />
            </div>
            <Select name="role" defaultValue={role} aria-label="Filter by role" className="sm:w-52">
              {ROLE_FILTERS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
            <Button type="submit" variant="secondary">
              Apply
            </Button>
          </form>
          <UsersTab ctx={ctx} q={q} role={role} allowedRoles={allowedRoles} />
        </>
      )}

      {tab === "grants" && <GrantsTab ctx={ctx} today={today} />}

      {tab === "roles" && <RolesExplainer />}
    </div>
  );
}

type Ctx = Awaited<ReturnType<typeof requirePermission>>;

async function UsersTab({ ctx, q, role, allowedRoles }: { ctx: Ctx; q: string; role: string; allowedRoles: typeof GRANTABLE_ROLES }) {
  const [users, noLogin, options] = await Promise.all([listAccessUsers(ctx, { q, role }), listEmployeesWithoutLogin(ctx), getAccessOptions(ctx)]);
  return (
    <UsersPanel
      users={users}
      noLogin={noLogin}
      options={options}
      allowedRoles={allowedRoles}
      canChangeSalarySwitch={canGrantRole(ctx.roles, "HR_ADMIN")}
      filtered={!!q || role !== "ALL"}
    />
  );
}

async function GrantsTab({ ctx, today }: { ctx: Ctx; today: string }) {
  const [grants, options] = await Promise.all([listGrants(ctx), getAccessOptions(ctx)]);
  return <GrantsPanel grants={grants} options={options} today={today} />;
}
