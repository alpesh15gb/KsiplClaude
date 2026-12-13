"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Checkbox } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { saveLeaveSettingsAction } from "../actions";

type S = { backdateDaysDefault: number; coverageMinPercent: number; cancelApprovedNeedsApproval: boolean; optionalHolidayNeedsApproval: boolean; autoAdjustAbsence: boolean };

export function GeneralSettings({ s }: { s: S }) {
  const router = useRouter();
  const [v, setV] = React.useState(s);
  const [busy, setBusy] = React.useState(false);
  return (
    <Card className="p-4">
      <h2 className="font-semibold">General</h2>
      <p className="mb-4 text-xs text-fg-muted">These apply to every policy.</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Late applications allowed for (days)" htmlFor="bd" hint="Used when a leave type doesn't set its own.">
          <Input id="bd" type="number" min={0} max={90} value={v.backdateDaysDefault} onChange={(e) => setV({ ...v, backdateDaysDefault: Number(e.target.value) })} />
        </Field>
        <Field label="Warn managers when team attendance falls below (%)" htmlFor="cv">
          <Input id="cv" type="number" min={0} max={100} value={v.coverageMinPercent} onChange={(e) => setV({ ...v, coverageMinPercent: Number(e.target.value) })} />
        </Field>
      </div>
      <div className="mt-4 flex flex-col gap-2.5">
        <Checkbox label="Cancelling approved future leave needs the approver's yes" checked={v.cancelApprovedNeedsApproval} onChange={(e) => setV({ ...v, cancelApprovedNeedsApproval: e.target.checked })} />
        <Checkbox label="Optional holiday picks need the manager's approval" checked={v.optionalHolidayNeedsApproval} onChange={(e) => setV({ ...v, optionalHolidayNeedsApproval: e.target.checked })} />
        <Checkbox label="Before payroll, adjust unexplained absences against casual leave, then earned leave" checked={v.autoAdjustAbsence} onChange={(e) => setV({ ...v, autoAdjustAbsence: e.target.checked })} />
      </div>
      <Button
        className="mt-4"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const res = await saveLeaveSettingsAction(v);
          setBusy(false);
          if (!res.ok) return toast.error(res.error);
          toast.success(res.message ?? "Saved.");
          router.refresh();
        }}
      >
        Save settings
      </Button>
    </Card>
  );
}
