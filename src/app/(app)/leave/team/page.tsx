import { Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { ChevronLeft, ChevronRight, CalendarDays } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { Card } from "@/components/ui/card";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Avatar } from "@/components/ui/avatar";
import { teamCalendar } from "@/lib/services/leave/calendar";
import { todayIST } from "@/lib/services/leave/engine/dates";
import { SubNav } from "@/components/leave/bits";
import { leaveTabs } from "../_nav";
import { cn } from "@/lib/utils";

export const metadata = { title: "Team leave calendar" };

const monthName = (m: string) => new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const shift = (m: string, n: number) => {
  const d = new Date(`${m}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
const wd = (iso: string) => new Intl.DateTimeFormat("en-IN", { weekday: "narrow", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ month?: string; scope?: string; branch?: string; page?: string }> }) {
  const ctx = await requireRoute("/leave/team");
  const sp = await searchParams;
  const tabs = await leaveTabs(ctx);
  const today = todayIST();
  const scope = sp.scope === "all" || (!tabs.team && (tabs.all || tabs.hr)) ? "all" : "team";
  const res = await teamCalendar(ctx, { month: sp.month, scope, branchId: sp.branch || undefined, page: Number(sp.page) || 1 });
  const branches = scope === "all" ? await prisma.branch.findMany({ where: { tenantId: ctx.tenant.id }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];
  const qs = (o: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const all = { month: res.ok ? res.data.month : sp.month, scope, branch: sp.branch, ...o };
    for (const [k, v] of Object.entries(all)) if (v) p.set(k, String(v));
    return `/leave/team?${p}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Leave" description="Who is away, day by day." />
      <SubNav items={tabs.items} active="/leave/team" />
      {!res.ok ? (
        <Card><EmptyState title={res.error} /></Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <Link href={qs({ month: shift(res.data.month, -1), page: undefined })} aria-label="Previous month" className="flex size-10 items-center justify-center rounded-[10px] border border-border hover:bg-subtle"><ChevronLeft className="size-4" /></Link>
              <div className="min-w-40 text-center text-base font-semibold">{monthName(res.data.month)}</div>
              <Link href={qs({ month: shift(res.data.month, 1), page: undefined })} aria-label="Next month" className="flex size-10 items-center justify-center rounded-[10px] border border-border hover:bg-subtle"><ChevronRight className="size-4" /></Link>
              {res.data.month !== today.slice(0, 7) && <Link href={qs({ month: today.slice(0, 7), page: undefined })} className="ml-2 text-sm text-primary hover:underline">This month</Link>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {res.data.canAll && tabs.team && (
                <div className="inline-flex rounded-[10px] border border-border bg-subtle p-1 text-sm">
                  <Link href={qs({ scope: "team", branch: undefined, page: undefined })} className={cn("rounded-[6px] px-3 py-1.5", scope === "team" ? "bg-surface font-medium shadow-sm" : "text-fg-muted")}>My team</Link>
                  <Link href={qs({ scope: "all", page: undefined })} className={cn("rounded-[6px] px-3 py-1.5", scope === "all" ? "bg-surface font-medium shadow-sm" : "text-fg-muted")}>Everyone</Link>
                </div>
              )}
              {scope === "all" && branches.length > 1 && (
                <form action="/leave/team" className="flex items-center gap-2">
                  <input type="hidden" name="month" value={res.data.month} />
                  <input type="hidden" name="scope" value="all" />
                  <Select name="branch" defaultValue={sp.branch ?? ""} aria-label="Branch" className="w-auto min-w-44">
                    <option value="">All branches</option>
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </Select>
                  <Button type="submit" variant="secondary">Show</Button>
                </form>
              )}
            </div>
          </div>

          {res.data.rows.length === 0 ? (
            <Card><EmptyState icon={CalendarDays} title={scope === "team" ? "No one reports to you yet." : "No employees match."} /></Card>
          ) : (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr>
                      <th className="sticky left-0 z-10 min-w-44 border-b border-border bg-surface px-3 py-2 text-left text-xs font-medium text-fg-muted">{res.data.total} {res.data.total === 1 ? "person" : "people"}</th>
                      {res.data.days.map((d) => {
                        const hol = res.data.holidays.find((h) => h.date === d);
                        return (
                          <th key={d} title={hol?.name} className={cn("min-w-8 border-b border-border px-0 py-1 text-center font-medium", d === today ? "bg-primary-soft text-primary" : hol ? "bg-warning-soft text-warning" : "text-fg-muted")}>
                            <div className="text-[10px]">{wd(d)}</div>
                            <div className="tnum">{Number(d.slice(8))}</div>
                          </th>
                        );
                      })}
                      <th className="border-b border-border px-2 text-right text-xs font-medium text-fg-muted">Days</th>
                    </tr>
                  </thead>
                  <tbody>
                    {res.data.rows.map((r) => (
                      <tr key={r.id} className="group">
                        <td className="sticky left-0 z-10 border-b border-border bg-surface px-3 py-1.5 group-hover:bg-subtle">
                          <div className="flex items-center gap-2">
                            <Avatar name={r.name} src={r.photoUrl} size={26} />
                            <div className="min-w-0">
                              <div className="max-w-36 truncate text-[13px] font-medium">{r.name}</div>
                              {r.designation && <div className="max-w-36 truncate text-[11px] text-fg-muted">{r.designation}</div>}
                            </div>
                          </div>
                        </td>
                        {r.cells.map((c, i) => {
                          const d = res.data.days[i];
                          const inner = !c ? null : c.kind === "leave" ? (
                            <span
                              title={`${c.label}${c.pending ? " (waiting for approval)" : ""}`}
                              className={cn("flex h-6 items-center justify-center rounded-[5px] text-[10px] font-semibold", c.pending ? "border border-dashed" : "text-white")}
                              style={c.pending ? { borderColor: c.colour, color: c.colour, background: `color-mix(in srgb, ${c.colour} 10%, transparent)` } : { background: c.portion && c.portion !== "FULL" ? `linear-gradient(${c.portion === "FIRST_HALF" ? "90deg" : "270deg"}, ${c.colour} 50%, color-mix(in srgb, ${c.colour} 25%, transparent) 50%)` : c.colour }}
                            >
                              {c.code}
                            </span>
                          ) : (
                            <span title={c.label} className={cn("block h-6 rounded-[5px]", c.kind === "holiday" ? "bg-warning-soft" : "bg-subtle")} />
                          );
                          const cell = c?.requestId ? <Link href={`/leave/requests/${c.requestId}`}>{inner}</Link> : inner;
                          return <td key={d} className={cn("border-b border-border p-0.5", d === today && "bg-primary-soft/40")}>{cell}</td>;
                        })}
                        <td className="border-b border-border px-2 text-right font-medium tnum">{r.leaveDays || ""}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className="sticky left-0 z-10 bg-surface px-3 py-2 text-[11px] text-fg-muted">On leave</td>
                      {res.data.offCounts.map((n, i) => (
                        <td key={i} className={cn("py-2 text-center font-semibold tnum", n >= 3 ? "text-danger" : n > 0 ? "text-fg" : "text-fg-muted")}>{n || ""}</td>
                      ))}
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-3 text-xs text-fg-muted">
                <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-[3px] bg-primary" /> Approved</span>
                <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-[3px] border border-dashed border-primary" /> Waiting for approval</span>
                <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-[3px] bg-warning-soft" /> Holiday</span>
                <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-[3px] bg-subtle" /> Weekly off</span>
                <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded-[3px]" style={{ background: "linear-gradient(90deg, var(--primary) 50%, transparent 50%)" }} /> Half day</span>
              </div>
            </Card>
          )}
          {res.data.total > res.data.pageSize && (
            <div className="flex items-center justify-end gap-2 text-sm">
              {res.data.page > 1 && <Link className="rounded-[10px] border border-border px-3 py-2 hover:bg-subtle" href={qs({ page: res.data.page - 1 })}>Previous</Link>}
              <span className="text-fg-muted">Page {res.data.page} of {Math.ceil(res.data.total / res.data.pageSize)}</span>
              {res.data.page * res.data.pageSize < res.data.total && <Link className="rounded-[10px] border border-border px-3 py-2 hover:bg-subtle" href={qs({ page: res.data.page + 1 })}>Next</Link>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
