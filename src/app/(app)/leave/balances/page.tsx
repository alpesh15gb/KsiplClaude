import Link from "next/link";
import { Search, Wallet } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { can } from "@/lib/rbac";
import { Card } from "@/components/ui/card";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { listBalances } from "@/lib/services/leave/admin";
import { fmtNum } from "@/lib/services/leave/engine/dates";
import { SubNav } from "@/components/leave/bits";
import { leaveTabs } from "../_nav";
import { AdjustBalance } from "./adjust";

export const metadata = { title: "Leave balances" };

export default async function BalancesPage({ searchParams }: { searchParams: Promise<{ q?: string; branch?: string; page?: string; year?: string }> }) {
  const ctx = await requireRoute("/leave/balances");
  const sp = await searchParams;
  const tabs = await leaveTabs(ctx);
  const res = await listBalances(ctx, { q: sp.q, branchId: sp.branch || undefined, page: Number(sp.page) || 1, year: Number(sp.year) || undefined });
  const branches = await prisma.branch.findMany({ where: { tenantId: ctx.tenant.id }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  const hr = can(ctx.roles, "leave.manage");
  const codes = res.ok ? [...new Map(res.data.rows.flatMap((r) => r.cards.filter((c) => c.kind === "balance" || c.kind === "compoff")).map((c) => [c.code, c])).values()] : [];
  const types = res.ok ? [...new Map(res.data.rows.flatMap((r) => r.cards.filter((c) => c.kind === "balance" || c.kind === "compoff")).map((c) => [c.leaveTypeId, { id: c.leaveTypeId, name: c.name }])).values()] : [];
  const href = (page: number) => `/leave/balances?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), ...(sp.branch ? { branch: sp.branch } : {}), page: String(page) })}`;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Leave" description="Everyone's balances. HR can correct a balance with a reason." />
      <SubNav items={tabs.items} active="/leave/balances" />
      <form action="/leave/balances" className="flex flex-col gap-2 sm:flex-row">
        <label className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" />
          <input name="q" defaultValue={sp.q} placeholder="Search by name or employee code" aria-label="Search" className="h-10 w-full rounded-[10px] border border-border bg-surface pr-3 pl-9 text-sm" />
        </label>
        <select name="branch" defaultValue={sp.branch ?? ""} aria-label="Branch" className="h-10 rounded-[10px] border border-border bg-surface px-3 text-sm">
          <option value="">All branches</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <button className="h-10 rounded-[10px] bg-primary px-4 text-sm font-medium text-white">Search</button>
      </form>
      {!res.ok ? (
        <Card><EmptyState title={res.error} /></Card>
      ) : res.data.rows.length === 0 ? (
        <Card><EmptyState icon={Wallet} title="No employees match." /></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-subtle text-xs text-fg-muted">
                <tr>
                  <th className="sticky left-0 bg-subtle px-4 py-2.5 text-left font-medium">Employee</th>
                  {codes.map((c) => <th key={c.code} className="px-3 py-2.5 text-right font-medium" title={c.name}><span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: c.colour }} />{c.code}</span></th>)}
                  {hr && <th className="px-3 py-2.5" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {res.data.rows.map((r) => (
                  <tr key={r.employee.id} className="hover:bg-subtle">
                    <td className="sticky left-0 bg-surface px-4 py-2.5">
                      <div className="font-medium">{r.employee.name}</div>
                      <div className="text-xs text-fg-muted">{[r.employee.code, r.employee.branch].filter(Boolean).join(" · ")}</div>
                    </td>
                    {codes.map((c) => {
                      const x = r.cards.find((y) => y.code === c.code);
                      return (
                        <td key={c.code} className="px-3 py-2.5 text-right tnum">
                          {x ? <><span className="font-medium">{fmtNum(x.available ?? 0)}</span>{x.pending ? <span className="block text-[11px] text-warning">{fmtNum(x.pending)} waiting</span> : null}</> : <span className="text-fg-muted">–</span>}
                        </td>
                      );
                    })}
                    {hr && <td className="px-3 py-2.5 text-right"><AdjustBalance employee={r.employee} types={types} year={res.data.year} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-sm text-fg-muted">
            <span>{res.data.total} employees · {res.data.year}</span>
            <div className="flex items-center gap-2">
              {res.data.page > 1 && <Link className="rounded-[10px] border border-border px-3 py-1.5 hover:bg-subtle" href={href(res.data.page - 1)}>Previous</Link>}
              {res.data.page * res.data.pageSize < res.data.total && <Link className="rounded-[10px] border border-border px-3 py-1.5 hover:bg-subtle" href={href(res.data.page + 1)}>Next</Link>}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
