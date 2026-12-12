"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { SlidersHorizontal } from "lucide-react";
import { Sheet, SheetTrigger, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { adjustBalanceAction } from "../actions";

export function AdjustBalance({ employee, types, year }: { employee: { id: string; name: string }; types: { id: string; name: string }[]; year: number }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [typeId, setTypeId] = React.useState(types[0]?.id ?? "");
  const [days, setDays] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={`Adjust ${employee.name}'s balance`}><SlidersHorizontal /> Adjust</Button>
      </SheetTrigger>
      <SheetContent
        title={`Adjust ${employee.name.split(" ")[0]}'s balance`}
        description={`The change goes into the leave ledger for ${year} with your name and reason. Use a minus sign to take days away.`}
        footer={
          <Button
            className="w-full"
            disabled={busy || !days || reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              const res = await adjustBalanceAction({ employeeId: employee.id, leaveTypeId: typeId, year, days: Number(days), reason });
              setBusy(false);
              if (!res.ok) return toast.error(res.error);
              toast.success(res.message ?? `Saved. New balance: ${res.data.available}.`);
              setOpen(false);
              setDays("");
              setReason("");
              router.refresh();
            }}
          >
            Save adjustment
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="Leave type" htmlFor="at"><Select id="at" value={typeId} onChange={(e) => setTypeId(e.target.value)}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
          <Field label="Days" htmlFor="ad" hint="For example 2 to add, -1.5 to take away."><Input id="ad" type="number" step="0.5" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          <Field label="Reason" htmlFor="ar"><Textarea id="ar" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: opening balance from the old system" /></Field>
        </div>
      </SheetContent>
    </Sheet>
  );
}
