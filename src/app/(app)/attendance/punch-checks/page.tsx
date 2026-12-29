import Link from "next/link";
import { ScanSearch } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { listPunchChecks, type PunchCheckRow } from "@/lib/services/attendance/punch-checks-view";
import { attendanceNavItems } from "@/lib/services/attendance/nav";
import { AttendanceNav } from "@/components/attendance/attendance-nav";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { StatusPill } from "@/components/ui/badge";
import { fmtIstDateTime } from "@/components/attendance/hr/format";
import { PUNCH_FLAG_TEXT } from "@/lib/attendance/punch-flags";
import { formatWallClock } from "@/lib/attendance/geo";

export const metadata = { title: "Phone punch checks · Attendance" };

const STATUS = {
  COUNTED: { tone: "success", label: "Counted" },
  WAITING: { tone: "warning", label: "Waiting for approval" },
  APPROVED: { tone: "success", label: "Approved" },
  REJECTED: { tone: "danger", label: "Not approved" },
} as const;

export default async function PunchChecksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission(["attendance.manage", "attendance.all"]);
  const sp = await searchParams;
  const show = (Array.isArray(sp.show) ? sp.show[0] : sp.show) ?? "looks-wrong";
  const [nav, r] = await Promise.all([attendanceNavItems(ctx), listPunchChecks(ctx, { filter: show, days: 30 })]);
  const rows = r.ok ? r.data.rows : [];
  const canEditSettings = can(ctx.roles, "attendance.manage");
  const counts = r.ok ? r.data.counts : { "looks-wrong": 0, offline: 0, all: 0 };
  const current = r.ok && ["looks-wrong", "offline", "all"].includes(show) ? show : "looks-wrong";
  const n = (x: number) => (x ? <span className="tnum ml-1.5 text-fg-muted">{x}</span> : null);

  return (
    <div>
      <PageHeader title="Attendance" />
      <AttendanceNav items={nav} />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-[16px] font-semibold">Phone punch checks</h2>
          <p className="max-w-2xl text-sm text-fg-muted">
            Phone punches from the last 30 days that were saved at a site with no network and sent later, or that look wrong: the phone clock was changed, the person was too far from their other punch to have got there, or the location repeats exactly. What happens to these is set in{" "}
            {canEditSettings ? <Link href="/attendance/settings" className="text-primary hover:underline">Settings</Link> : "attendance settings, which HR looks after"}.
          </p>
        </div>
        <Segmented
          label="Which punches"
          value={current}
          items={[
            { key: "looks-wrong", label: <>Look wrong{n(counts["looks-wrong"])}</>, href: "/attendance/punch-checks" },
            { key: "offline", label: <>Sent later{n(counts.offline)}</>, href: "/attendance/punch-checks?show=offline" },
            { key: "all", label: "Both", href: "/attendance/punch-checks?show=all" },
          ]}
        />
      </div>
      <Card className="overflow-hidden">
        {!r.ok ? (
          <EmptyState icon={ScanSearch} title={r.error} />
        ) : rows.length === 0 ? (
          <EmptyState icon={ScanSearch} title={current === "offline" ? "No punches were sent late in the last 30 days." : "No phone punches looked wrong in the last 30 days."} />
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((p) => <Row key={p.id} p={p} />)}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Row({ p }: { p: PunchCheckRow }) {
  const s = STATUS[p.status];
  const shown = p.flags.filter((f) => PUNCH_FLAG_TEXT[f]);
  return (
    <li className="flex flex-col gap-1.5 px-4 py-3 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          {p.employee}{p.code ? <span className="font-normal text-fg-muted"> · {p.code}</span> : null}
          <span className="font-normal text-fg-muted"> · {p.direction === "IN" ? "In" : p.direction === "OUT" ? "Out" : "Punch"} at {formatWallClock(new Date(`${p.punchLocal}Z`))}</span>
        </p>
        <StatusPill tone={s.tone}>{s.label}</StatusPill>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {shown.map((f) => (
          <span key={f} className={f === "LATE_SYNC" ? "rounded-full bg-subtle px-2 py-0.5 text-xs text-fg-muted" : f === "OUTSIDE_GEOFENCE" ? "rounded-full bg-info-soft px-2 py-0.5 text-xs text-info" : "rounded-full bg-warning-soft px-2 py-0.5 text-xs text-warning"}>
            {PUNCH_FLAG_TEXT[f]}
          </span>
        ))}
      </div>
      {p.reasons.map((x, i) => <p key={i} className="text-sm text-fg-muted">{x}</p>)}
      <p className="text-xs text-fg-muted">
        Reached us {fmtIstDateTime(p.receivedAt)}
        {p.phoneTime ? ` · phone clock said ${fmtIstDateTime(p.phoneTime)}` : ""}
        {p.lat != null && p.lng != null ? ` · at ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}${p.accuracyM != null ? ` (±${p.accuracyM} m)` : ""}` : ""}
      </p>
    </li>
  );
}
