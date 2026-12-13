// Warning when an attendance machine is offline: its punches are stuck on the machine until it reconnects.
import Link from "next/link";
import { WifiOff } from "lucide-react";

export type OfflineDevice = { id: string; name: string; since: string | null };

export function DeviceBanner({
  devices,
  isHr,
}: {
  devices: OfflineDevice[];
  isHr: boolean;
}) {
  if (!devices.length) return null;
  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-3 rounded-[10px] border border-warning/40 bg-warning-soft px-4 py-3 text-sm"
    >
      <WifiOff className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        {devices.map((d) => (
          <p key={d.id} className="text-fg">
            <span className="font-medium">{d.name}</span> has been offline
            {d.since ? ` since ${d.since}` : ""}. Punches from it will show once
            it&apos;s back.
          </p>
        ))}
        <p className="text-xs text-fg-muted">
          People there may show as not punched.{" "}
          {isHr ? (
            <>
              Check its power and network, or see{" "}
              <Link
                href="/devices"
                className="font-medium text-primary hover:underline"
              >
                Devices
              </Link>
              .
            </>
          ) : (
            "HR has been alerted."
          )}
        </p>
      </div>
    </div>
  );
}
