import Link from "next/link";
import { ArrowLeft, Landmark } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import { getYearEndRuns } from "@/lib/services/leave/admin";
import { fmtNum, todayIST } from "@/lib/services/leave/engine/dates";
import { YearEndActions } from "./year-end-actions";

export const metadata = { title: "Leave year-end" };

export default async function YearEndPage() {
  const ctx = await requireRoute("/leave/year-end");
  const res = await getYearEndRuns(ctx);
  const today = todayIST();
  const year = Number(today.slice(0, 4));
  const runs = res.ok ? res.data.runs : [];
  const current = runs.find((r) => r.year === year);
  const closable = today >= `${year}-12-31`;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <PageHeader
        back={<Link href="/leave/settings" className="mb-2 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> Leave settings</Link>}
        title={`Year-end for ${year}`}
        description="Work out what carries forward, lapses or is paid out, check it, then close the year."
      />
      <YearEndActions year={year} runId={current?.status === "PREVIEW" ? current.id : null} closed={current?.status === "CLOSED"} closable={closable} />
      {!current ? (
        <Card><EmptyState icon={Landmark} title={`No preview for ${year} yet. Prepare one to see every balance before you close the year.`} /></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Carried forward", current.summary.carryForward],
              ["Lapses", current.summary.lapse],
              ["Paid out", current.summary.encash],
              ["Need a look", current.summary.exceptions],
            ].map(([l, v]) => (
              <Card key={l as string} className="p-4">
                <div className="text-xs text-fg-muted">{l}</div>
                <div className="mt-1 text-2xl font-semibold tnum">{fmtNum(v as number)}<span className="ml-1 text-sm font-normal text-fg-muted">{l === "Need a look" ? "rows" : "days"}</span></div>
              </Card>
            ))}
          </div>
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <h2 className="text-sm font-semibold">{current.rows.length} balances</h2>
              <StatusPill tone={current.status === "CLOSED" ? "success" : "info"}>{current.status === "CLOSED" ? "Closed" : "Preview"}</StatusPill>
            </div>
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-subtle text-xs text-fg-muted">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Employee</th>
                    <th className="px-3 py-2 text-left font-medium">Type</th>
                    <th className="px-3 py-2 text-right font-medium">Closing</th>
                    <th className="px-3 py-2 text-right font-medium">Carry</th>
                    <th className="px-3 py-2 text-right font-medium">Lapse</th>
                    <th className="px-3 py-2 text-right font-medium">Encash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {current.rows.map((r) => (
                    <tr key={`${r.employeeId}-${r.type}`} className={r.exception ? "bg-warning-soft/50" : undefined}>
                      <td className="px-4 py-2"><div className="font-medium">{r.name}</div><div className="text-xs text-fg-muted">{r.code}{r.exception ? ` · ${r.exception}` : ""}</div></td>
                      <td className="px-3 py-2">{r.type}</td>
                      <td className="px-3 py-2 text-right tnum">{fmtNum(r.closing)}</td>
                      <td className="px-3 py-2 text-right tnum">{r.carryForward ? fmtNum(r.carryForward) : "–"}</td>
                      <td className="px-3 py-2 text-right tnum">{r.lapse ? fmtNum(r.lapse) : "–"}</td>
                      <td className="px-3 py-2 text-right tnum">{r.encash ? fmtNum(r.encash) : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
