"use client";

import * as React from "react";
import Link from "next/link";
import { BellRing, DoorClosed, Fingerprint, MapPinned } from "lucide-react";
import { Switch as S } from "radix-ui";
import { Card } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { formatIstDateTime } from "@/lib/attendance/geo";
import type { DevicesData } from "@/lib/services/devices";
import { ResponsiveList } from "@/components/org/responsive-list";
import { mapLocationAction, setDeviceAttendanceAction } from "../actions";

type Device = DevicesData["devices"][number];
type Location = DevicesData["locations"][number];

const STATUS: Record<Device["status"], { label: string; tone: "success" | "danger" | "neutral" }> = {
  ONLINE: { label: "Online", tone: "success" },
  OFFLINE: { label: "Offline", tone: "danger" },
  UNKNOWN: { label: "Not known yet", tone: "neutral" },
  RETIRED: { label: "Retired", tone: "neutral" },
};

/** "for 3 hours", "for 2 days" from a past instant. */
function forHowLong(since: Date, now = new Date()) {
  const min = Math.max(0, Math.floor((now.getTime() - new Date(since).getTime()) / 60_000));
  if (min < 60) return `for ${min} ${min === 1 ? "minute" : "minutes"}`;
  const h = Math.floor(min / 60);
  if (h < 48) return `for ${h} ${h === 1 ? "hour" : "hours"}`;
  return `for ${Math.floor(h / 24)} days`;
}

function DevicePill({ d }: { d: Device }) {
  const s = STATUS[d.status];
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <StatusPill tone={s.tone}>
        <span aria-hidden className="size-1.5 rounded-full bg-current" />
        {s.label}
      </StatusPill>
      {d.status === "OFFLINE" && d.offlineSince && (
        <span className="text-xs text-fg-muted">
          Offline since {formatIstDateTime(d.offlineSince)} ({forHowLong(d.offlineSince)})
        </span>
      )}
    </span>
  );
}

function DoorTag() {
  return (
    <StatusPill tone="info" className="mt-1">
      <DoorClosed className="size-3" aria-hidden /> Not for attendance
    </StatusPill>
  );
}

function AlertsBanner({ a }: { a: DevicesData["openAlerts"] }) {
  const n = a.deviceOffline + a.relaySilent;
  if (!n) return null;
  const parts = [
    a.deviceOffline ? `${a.deviceOffline} ${a.deviceOffline === 1 ? "machine looks" : "machines look"} offline` : null,
    a.relaySilent ? `${a.relaySilent === 1 ? "the relay has" : `${a.relaySilent} relays have`} stopped calling in` : null,
  ].filter(Boolean);
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 border-warning/40 p-4">
      <p className="flex items-start gap-2 text-sm">
        <BellRing className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <span>
          <span className="font-medium">{n} open {n === 1 ? "alert" : "alerts"}:</span> {parts.join(" and ")}.
        </span>
      </p>
      <Link href="/attendance/alerts" className="text-sm font-medium text-primary hover:underline">
        See alerts
      </Link>
    </Card>
  );
}

function AttendanceToggle({ d }: { d: Device }) {
  const [on, setOn] = React.useState(d.isAttendanceDevice);
  const [pending, start] = React.useTransition();
  // Follow the server value after a refresh (state adjusted during render, not in an effect).
  const [seen, setSeen] = React.useState(d.isAttendanceDevice);
  if (seen !== d.isAttendanceDevice) {
    setSeen(d.isAttendanceDevice);
    setOn(d.isAttendanceDevice);
  }
  return (
    <span className="inline-flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
      <S.Root
        checked={on}
        disabled={pending}
        aria-label={`Count punches from ${d.name ?? d.serialNumber} for attendance`}
        onCheckedChange={(v) => {
          setOn(v);
          start(async () => {
            const r = await setDeviceAttendanceAction({ id: d.id, isAttendanceDevice: v });
            if (r.ok) toast.success(r.message ?? "Saved.");
            else {
              setOn(!v);
              toast.error(r.error);
            }
          });
        }}
        className="relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full bg-border transition-colors disabled:opacity-50 data-[state=checked]:bg-primary"
      >
        <S.Thumb className="block size-6 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[22px]" />
      </S.Root>
      <span className="text-xs text-fg-muted">{on ? "Yes" : "No"}</span>
    </span>
  );
}

export function DevicesTab({ data }: { data: DevicesData }) {
  return (
    <div className="flex flex-col gap-6">
      <AlertsBanner a={data.openAlerts} />
      <section aria-labelledby="dev-h">
        <h2 id="dev-h" className="mb-1 text-[15px] font-semibold">
          Biometric machines
        </h2>
        <p className="mb-3 text-sm text-fg-muted">Turn off &quot;Counts for attendance&quot; for door or canteen machines, so their punches don&apos;t change anyone&apos;s attendance.</p>
        <ResponsiveList
          rows={data.devices}
          getKey={(d) => d.id}
          empty={<EmptyState icon={Fingerprint} title="No machines yet. They show up here after the relay's first device sync from eBioServer." />}
          columns={[
            {
              key: "name",
              header: "Machine",
              cell: (d) => (
                <div className="min-w-0">
                  <div className="font-medium">{d.name ?? "Unnamed machine"}</div>
                  <div className="font-mono text-xs text-fg-muted">{d.serialNumber}</div>
                  {!d.isAttendanceDevice && <DoorTag />}
                </div>
              ),
            },
            {
              key: "loc",
              header: "Location → branch",
              cell: (d) => (
                <div>
                  <div>{d.location ?? <span className="text-fg-muted">—</span>}</div>
                  <div className="text-xs text-fg-muted">{d.branch ?? (d.location ? "Not mapped to a branch" : "")}</div>
                </div>
              ),
            },
            { key: "status", header: "Status", cell: (d) => <DevicePill d={d} /> },
            { key: "last", header: "Last punch", cell: (d) => <span className="text-xs whitespace-nowrap">{d.lastPunchAt ? formatIstDateTime(d.lastPunchAt) : <span className="text-fg-muted">None yet</span>}</span> },
            { key: "att", header: "Counts for attendance", cell: (d) => <AttendanceToggle d={d} /> },
          ]}
          mobile={(d) => ({
            title: d.name ?? d.serialNumber,
            subtitle: [d.serialNumber, d.branch ?? d.location].filter(Boolean).join(" · "),
            meta: (
              <>
                <DevicePill d={d} />
                {!d.isAttendanceDevice && <DoorTag />}
                <span className="text-xs text-fg-muted">Last punch {d.lastPunchAt ? formatIstDateTime(d.lastPunchAt) : "none yet"}</span>
              </>
            ),
            trailing: <AttendanceToggle d={d} />,
          })}
        />
      </section>

      <section aria-labelledby="loc-h">
        <h2 id="loc-h" className="mb-1 text-[15px] font-semibold">
          eBioServer locations
        </h2>
        <p className="mb-3 text-sm text-fg-muted">Tell us which branch each eBioServer location belongs to, so machines and punches show against the right branch.</p>
        {data.locations.length === 0 ? (
          <Card>
            <EmptyState icon={MapPinned} title="Locations appear here after the first sync from eBioServer." />
          </Card>
        ) : (
          <Card className="divide-y divide-border">
            {data.locations.map((l) => (
              <LocationRow key={l.id} l={l} branches={data.branches} />
            ))}
          </Card>
        )}
      </section>
    </div>
  );
}

function LocationRow({ l, branches }: { l: Location; branches: DevicesData["branches"] }) {
  const [value, setValue] = React.useState(l.branchId ?? "");
  const [pending, start] = React.useTransition();
  const [seen, setSeen] = React.useState(l.branchId ?? "");
  if (seen !== (l.branchId ?? "")) {
    setSeen(l.branchId ?? "");
    setValue(l.branchId ?? "");
  }
  const id = `loc-${l.id}`;
  return (
    <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <label htmlFor={id} className="min-w-0">
        <span className="block font-medium">{l.description ?? l.code}</span>
        <span className="block text-xs text-fg-muted">
          Code {l.code} · {l.deviceCount} {l.deviceCount === 1 ? "machine" : "machines"}
          {l.integration ? ` · ${l.integration}` : ""}
        </span>
      </label>
      <Select
        id={id}
        value={value}
        disabled={pending}
        className="sm:w-64"
        onChange={(e) => {
          const next = e.target.value;
          const prev = value;
          setValue(next);
          start(async () => {
            const r = await mapLocationAction({ id: l.id, branchId: next });
            if (r.ok) toast.success(r.message ?? "Saved.");
            else {
              setValue(prev);
              toast.error(r.error);
            }
          });
        }}
      >
        <option value="">Not mapped</option>
        {branches
          .filter((b) => b.isActive || b.id === l.branchId)
          .map((b) => (
            <option key={b.id} value={b.id}>
              {b.isActive ? b.name : `${b.name} (inactive)`}
            </option>
          ))}
      </Select>
    </div>
  );
}
