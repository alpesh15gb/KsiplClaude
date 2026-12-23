import Link from "next/link";
import { Camera, Download, FileSpreadsheet, Upload, UserPlus, Users, ChevronLeft, ChevronRight } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { listEmployees, getDirectoryFilterOptions } from "@/lib/services/employees";
import { parseDirectoryParams } from "@/lib/services/employee-schemas";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { DirectoryFilters } from "@/components/people/directory-filters";
import { DirectoryList } from "@/components/people/directory-list";

export const metadata = { title: "People · HRMS" };

type SP = Promise<Record<string, string | string[] | undefined>>;

function withParams(sp: Record<string, string | string[] | undefined>, patch: Record<string, string | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const s = Array.isArray(v) ? v[0] : v;
    if (s) p.set(k, s);
  }
  for (const [k, v] of Object.entries(patch)) {
    if (v) p.set(k, v);
    else p.delete(k);
  }
  const qs = p.toString();
  return qs ? `?${qs}` : "";
}

export default async function PeoplePage({ searchParams }: { searchParams: SP }) {
  const ctx = await requirePermission(["directory.view", "employee.view.all", "employee.view.team"]);
  const sp = await searchParams;
  const params = parseDirectoryParams(sp);
  const [result, options] = await Promise.all([listEmployees(ctx, params), getDirectoryFilterOptions(ctx)]);
  const canAdd = can(ctx.roles, "employee.manage");
  const canExport = can(ctx.roles, "employee.view.all");
  const filtered = !!(params.q || params.department || params.branch || params.designation || params.entity || params.type || (params.status && params.status !== "ACTIVE") || params.missing);

  const countLabel = `${result.total.toLocaleString("en-IN")} ${result.total === 1 ? "person" : "people"}`;
  const statusNote = result.canFilterStatus && !params.status ? " · active" : "";

  return (
    <div>
      <PageHeader
        title="People"
        description={
          <span className="tnum">
            {countLabel}
            {statusNote}
          </span>
        }
        actions={
          <>
            {canExport && (
              <Button asChild variant="secondary">
                <a href={`/people/export${withParams(sp, { page: null })}`} download>
                  <Download /> Export CSV
                </a>
              </Button>
            )}
            {canExport && (
              <Button asChild variant="secondary">
                <a href={`/people/export${withParams(sp, { page: null, format: "xlsx" })}`} download>
                  <FileSpreadsheet /> Export Excel
                </a>
              </Button>
            )}
            {canAdd && (
              <Button asChild variant="secondary">
                <Link href="/people/photos">
                  <Camera /> Photos
                </Link>
              </Button>
            )}
            {canAdd && (
              <Button asChild variant="secondary">
                <Link href="/people/import">
                  <Upload /> Import
                </Link>
              </Button>
            )}
            {canAdd && (
              <Button asChild>
                <Link href="/people/new">
                  <UserPlus /> Add employee
                </Link>
              </Button>
            )}
          </>
        }
      />

      <DirectoryFilters options={options} canFilterStatus={result.canFilterStatus} />
      {params.missing === "biometric" && canExport && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[6px] bg-warning-soft px-3 py-2 text-sm text-warning">
          <span>Showing people who punch on the biometric machine but have no Machine ID. Open each one and add it under Employment details.</span>
          <Link href={`/people${withParams(sp, { missing: null, page: null })}`} className="inline-flex min-h-11 items-center font-medium underline">
            Show everyone
          </Link>
        </div>
      )}

      <div className="mt-4">
        {result.rows.length === 0 ? (
          <div className="rounded-[10px] border border-border bg-surface shadow-card">
            <EmptyState
              icon={Users}
              title={params.q ? `No one matches “${params.q}”.` : filtered ? "No one matches these filters." : "No people here yet."}
              action={
                filtered ? (
                  <Button asChild variant="secondary">
                    <Link href="/people">Clear search and filters</Link>
                  </Button>
                ) : canAdd ? (
                  <Button asChild>
                    <Link href="/people/new">Add employee</Link>
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <DirectoryList rows={result.rows} />
        )}
      </div>

      {result.pageCount > 1 && (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3">
          {result.page > 1 ? (
            <Button asChild variant="secondary">
              <Link href={`/people${withParams(sp, { page: String(result.page - 1) })}`}>
                <ChevronLeft /> Previous
              </Link>
            </Button>
          ) : (
            <span />
          )}
          <span className="tnum text-sm text-fg-muted">
            Page {result.page} of {result.pageCount}
          </span>
          {result.page < result.pageCount ? (
            <Button asChild variant="secondary">
              <Link href={`/people${withParams(sp, { page: String(result.page + 1) })}`}>
                Next <ChevronRight />
              </Link>
            </Button>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
