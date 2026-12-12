import Link from "next/link";
import { AlertTriangle, Search, Users } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusPill } from "@/components/ui/badge";
import { BackLink, rupees } from "@/components/payroll/ui";
import { listEmployeeSalaries } from "@/lib/services/payroll/salary";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Employee pay" };

export default async function EmployeePayList({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission(["payroll.view", "payroll.approve"]);
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const filter = sp.filter === "missing" || sp.filter === "pending" ? sp.filter : "all";
  const res = await listEmployeeSalaries(ctx, { q, filter });
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const { rows, counts } = res.data;
  const href = (f: string) => `/payroll/employees${f !== "all" || q ? "?" : ""}${f !== "all" ? `filter=${f}` : ""}${q ? `${f !== "all" ? "&" : ""}q=${encodeURIComponent(q)}` : ""}`;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader back={<BackLink href="/payroll" label="Payroll" />} title="Employee pay" description="Salaries, revisions, loans and advances." />
      <Card>
        <CardBody className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-1 overflow-x-auto" role="group" aria-label="Show">
              {([["all", "Everyone"], ["missing", "No salary set"], ["pending", "Waiting for the MD"]] as const).map(([k, label]) => (
                <Link key={k} href={href(k)} scroll={false} aria-current={filter === k ? "true" : undefined}
                  className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm ${filter === k ? "bg-primary text-white" : "bg-subtle text-fg-muted hover:text-fg"}`}>
                  {label} <span className="tnum text-xs opacity-80">{counts[k]}</span>
                </Link>
              ))}
            </div>
            <form className="relative sm:w-64" action="/payroll/employees">
              {filter !== "all" && <input type="hidden" name="filter" value={filter} />}
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
              <Input name="q" defaultValue={q} placeholder="Name or code" aria-label="Search people" className="pl-9" />
            </form>
          </div>
          {rows.length === 0 ? (
            <EmptyState icon={Users} title={filter === "missing" ? "Everyone has a salary set." : filter === "pending" ? "Nothing is waiting for the MD." : "No one matches."} />
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((r) => (
                <li key={r.employeeId}>
                  <Link href={`/payroll/employees/${r.employeeId}`} className="flex items-center justify-between gap-3 py-3 hover:text-primary">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{r.name}</p>
                      <p className="truncate text-xs text-fg-muted">{r.code}{r.designation ? ` · ${r.designation}` : ""}{r.branch ? ` · ${r.branch}` : ""}{r.templateName ? ` · ${r.templateName}` : ""}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      {r.annualCtc != null ? (
                        <>
                          <p className="font-semibold tnum">{rupees(r.annualCtc)} <span className="text-xs font-normal text-fg-muted">a year</span></p>
                          <p className="text-xs text-fg-muted tnum">{rupees(r.monthlyGross)} gross a month{r.effectiveFrom ? ` · from ${formatDate(r.effectiveFrom)}` : ""}</p>
                        </>
                      ) : (
                        <StatusPill tone="warning">No salary set</StatusPill>
                      )}
                      {r.pending && <div className="mt-1"><StatusPill tone="info">Revision with the MD</StatusPill></div>}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
