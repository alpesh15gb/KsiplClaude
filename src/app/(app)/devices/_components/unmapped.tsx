"use client";

import * as React from "react";
import { CircleCheck, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { formatWallClock } from "@/lib/attendance/geo";
import type { UnmappedRow } from "@/lib/services/devices";
import { ResponsiveList } from "@/components/org/responsive-list";
import { EntityDrawer, FormField, TextField } from "@/components/org/action-form";
import { EmployeePicker } from "@/components/org/employee-picker";
import { linkMachineIdAction } from "../actions";
import { Pager } from "./pager";

type Paged = { rows: UnmappedRow[]; total: number; page: number; pageCount: number };

export function UnmappedTab({ data }: { data: Paged }) {
  const [linking, setLinking] = React.useState<UnmappedRow | null>(null);
  const linkBtn = (r: UnmappedRow) => (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={(e) => {
        e.stopPropagation();
        setLinking(r);
      }}
    >
      <Link2 /> Link to employee
    </Button>
  );
  return (
    <div>
      <p className="mb-3 text-sm text-fg-muted">
        Punches from machine user IDs that don&apos;t match anyone&apos;s Machine ID on that date. Link each one to the right person and their attendance for those days is worked out again. The punches themselves are never changed.
      </p>
      {data.total === 0 ? (
        <Card>
          <EmptyState icon={CircleCheck} title="Every machine punch matches someone. Nothing to link." />
        </Card>
      ) : (
        <ResponsiveList
          rows={data.rows}
          getKey={(r) => r.ebioCode}
          columns={[
            { key: "code", header: "Machine ID", cell: (r) => <span className="font-mono font-medium">{r.ebioCode}</span> },
            { key: "n", header: "Punches", cell: (r) => <span className="tnum">{r.count}</span> },
            { key: "first", header: "First seen", cell: (r) => <span className="text-xs whitespace-nowrap">{formatWallClock(new Date(r.firstSeen))}</span> },
            { key: "last", header: "Last seen", cell: (r) => <span className="text-xs whitespace-nowrap">{formatWallClock(new Date(r.lastSeen))}</span> },
            { key: "dev", header: "Machine", cell: (r) => <span className="text-fg-muted">{r.device ?? "—"}</span> },
            { key: "act", header: <span className="sr-only">Action</span>, cell: linkBtn, className: "text-right" },
          ]}
          mobile={(r) => ({
            title: <span className="font-mono">Machine ID {r.ebioCode}</span>,
            subtitle: `${r.count} ${r.count === 1 ? "punch" : "punches"} · last ${formatWallClock(new Date(r.lastSeen))}`,
            meta: r.device ? <span className="text-xs text-fg-muted">{r.device}</span> : undefined,
            trailing: linkBtn(r),
          })}
        />
      )}
      <Pager tab="unmapped" param="upage" page={data.page} pageCount={data.pageCount} />

      <EntityDrawer
        open={linking !== null}
        onOpenChange={(o) => !o && setLinking(null)}
        title={linking ? `Link Machine ID ${linking.ebioCode}` : "Link Machine ID"}
        description={linking ? `${linking.count} ${linking.count === 1 ? "punch" : "punches"} since ${formatWallClock(new Date(linking.firstSeen))}` : undefined}
        action={linkMachineIdAction}
        extra={linking ? { ebioCode: linking.ebioCode } : undefined}
        submitLabel="Link and recompute"
      >
        {linking && (
          <>
            <FormField name="employeeId" label="Employee" required>
              <EmployeePicker name="employeeId" id="link-employee" />
            </FormField>
            <TextField
              name="validFrom"
              label="Belongs to them from"
              type="date"
              required
              defaultValue={new Date(linking.firstSeen).toISOString().slice(0, 10)}
              hint="Punches on and after this date count for them. Defaults to the first punch we saw."
            />
          </>
        )}
      </EntityDrawer>
    </div>
  );
}
