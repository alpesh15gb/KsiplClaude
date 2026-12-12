"use client";

import * as React from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ConnectionView, DevicesData, SyncLogEntry, UnmappedRow } from "@/lib/services/devices";
import { ConnectionsTab } from "./connections";
import { DevicesTab } from "./devices-list";
import { UnmappedTab } from "./unmapped";
import { SyncLogTab } from "./sync-log";

type Paged<T> = { rows: T[]; total: number; page: number; pageCount: number };

export function DevicesTabs({
  initialTab,
  origin,
  connections,
  timezones,
  devices,
  unmapped,
  log,
}: {
  initialTab: string;
  origin: string;
  connections: ConnectionView[];
  timezones: { value: string; label: string }[];
  devices: DevicesData;
  unmapped: Paged<UnmappedRow>;
  log: Paged<SyncLogEntry>;
}) {
  const [tab, setTab] = React.useState(initialTab);
  const [seen, setSeen] = React.useState(initialTab);
  if (seen !== initialTab) {
    setSeen(initialTab);
    setTab(initialTab);
  }
  const tabs = [
    { value: "connections", label: "Connections", n: connections.length },
    { value: "devices", label: "Devices", n: devices.devices.length },
    { value: "unmapped", label: "Unmapped punches", n: unmapped.total },
    { value: "log", label: "Sync log", n: null },
  ];
  return (
    <Tabs
      value={tab}
      onValueChange={(v) => {
        setTab(v);
        window.history.replaceState(null, "", `?tab=${v}`);
      }}
    >
      <TabsList aria-label="Devices sections">
        {tabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value}>
            {t.label}
            {t.n !== null && <span className={`tnum ml-1 text-xs ${t.value === "unmapped" && t.n ? "text-warning" : "text-fg-muted"}`}>{t.n}</span>}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="connections">
        <ConnectionsTab connections={connections} origin={origin} timezones={timezones} />
      </TabsContent>
      <TabsContent value="devices">
        <DevicesTab data={devices} />
      </TabsContent>
      <TabsContent value="unmapped">
        <UnmappedTab data={unmapped} />
      </TabsContent>
      <TabsContent value="log">
        <SyncLogTab data={log} />
      </TabsContent>
    </Tabs>
  );
}
