"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Globe, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import type { DeviceRow } from "@/lib/services/account";
import { revokeOtherSessionsAction, revokeSessionAction } from "../actions";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "10 Dec 2026, 9:42 AM IST" */
function istDateTime(iso: string) {
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600_000);
  const h = d.getUTCHours();
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} IST`;
}

export function Devices({ devices }: { devices: DeviceRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const others = devices.filter((d) => !d.current).length;

  const revoke = async (id: string) => {
    setBusy(id);
    try {
      const r = await revokeSessionAction(id);
      if (r.ok) toast.success(r.message ?? "Signed out.");
      else toast.error(r.error);
      router.refresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col">
      <ul className="divide-y divide-border">
        {devices.map((d) => {
          const Icon = d.channel === "API" ? Smartphone : Globe;
          return (
            <li key={d.id} className="flex min-h-16 items-center gap-3 px-4 py-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-subtle text-fg-muted">
                <Icon className="size-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-medium">{d.deviceName}</span>
                  {d.current && <StatusPill tone="success">This device</StatusPill>}
                </div>
                <div className="truncate text-xs text-fg-muted">
                  {d.channel === "API" ? "Mobile app" : "Web"} · Last active {istDateTime(d.lastSeenAt)}
                  {d.ip ? ` · ${d.ip}` : ""}
                </div>
              </div>
              {!d.current && (
                <Button size="sm" variant="ghost" disabled={busy === d.id} onClick={() => revoke(d.id)} className="min-h-11 lg:min-h-9">
                  {busy === d.id ? "Signing out…" : "Sign out"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {others > 0 && (
        <div className="border-t border-border p-4">
          <ConfirmDialog
            trigger={<Button variant="secondary">Sign out everywhere else</Button>}
            title="Sign out everywhere else?"
            description={`You'll stay signed in here. ${others} other ${others === 1 ? "device" : "devices"} will need to sign in again.`}
            confirmLabel="Sign out others"
            danger
            onConfirm={async () => {
              const r = await revokeOtherSessionsAction();
              if (r.ok) toast.success(r.message ?? "Done.");
              else toast.error(r.error);
              router.refresh();
            }}
          />
        </div>
      )}
    </div>
  );
}
