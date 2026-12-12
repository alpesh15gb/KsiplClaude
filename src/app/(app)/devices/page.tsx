import { headers } from "next/headers";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { DEVICE_TIMEZONES, devicesSummary, listConnections, listDevices, listSyncLog, listUnmapped } from "@/lib/services/devices";
import { DevicesTabs } from "./_components/devices-tabs";

export const metadata = { title: "Devices & punching" };

const TABS = ["connections", "devices", "unmapped", "log"] as const;

export default async function DevicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission("devices.manage");
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));
  const tab = (TABS as readonly string[]).includes(one("tab") ?? "") ? one("tab")! : "connections";
  const upage = Math.max(1, Number(one("upage")) || 1);
  const lpage = Math.max(1, Number(one("lpage")) || 1);

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${proto}://${host}`;

  const [connections, devices, unmapped, log, summary] = await Promise.all([
    listConnections(ctx),
    listDevices(ctx),
    listUnmapped(ctx, upage),
    listSyncLog(ctx, lpage),
    devicesSummary(ctx),
  ]);

  const parts = [
    summary.connections ? `${summary.connections} ${summary.connections === 1 ? "connection" : "connections"}` : "Not connected yet",
    summary.total ? `${summary.online} of ${summary.total} devices online` : null,
    unmapped.total ? `${unmapped.total} unmapped machine ${unmapped.total === 1 ? "ID" : "IDs"}` : null,
  ].filter(Boolean);

  return (
    <div>
      <PageHeader title="Devices & punching" description={parts.join(" · ")} />
      <DevicesTabs
        initialTab={tab}
        origin={origin}
        connections={connections}
        timezones={DEVICE_TIMEZONES.map((t) => ({ value: t.value, label: t.label }))}
        devices={devices}
        unmapped={unmapped}
        log={log}
      />
    </div>
  );
}
