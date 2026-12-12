"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { Sheet, SheetTrigger, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field, Input, Checkbox } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import type { PolicyRules } from "@/lib/services/leave/engine/types";
import { updatePolicyItemAction } from "../actions";

type NumKey = "accrualDays" | "maxBalance" | "carryForwardMax" | "maxPerRequest" | "noticeDays" | "backdateDays" | "docRequiredAboveDays" | "encashAboveDays" | "expiryDays" | "optionalQuota";
type BoolKey = "halfDayAllowed" | "sandwichRule" | "allowedInProbation" | "encashYearly" | "encashOnExit" | "reasonRequired";

const NUMS: { k: NumKey; label: string; hint?: string; nullable?: boolean; cats?: string[] }[] = [
  { k: "accrualDays", label: "Days per year" },
  { k: "maxBalance", label: "Most days someone can hold", nullable: true },
  { k: "carryForwardMax", label: "Most days carried to next year", hint: "Leave empty for none.", nullable: true },
  { k: "maxPerRequest", label: "Most days in one request", nullable: true },
  { k: "noticeDays", label: "Days of notice needed" },
  { k: "backdateDays", label: "Can apply up to this many days late" },
  { k: "docRequiredAboveDays", label: "Document needed above (days)", nullable: true },
  { k: "encashAboveDays", label: "Encash days above", hint: "Days above this are paid out at year-end.", nullable: true },
  { k: "expiryDays", label: "Expires after (days)", nullable: true, cats: ["COMP_OFF"] },
  { k: "optionalQuota", label: "Optional holidays per year", nullable: true, cats: ["OPTIONAL_HOLIDAY"] },
];
const BOOLS: { k: BoolKey; label: string }[] = [
  { k: "halfDayAllowed", label: "Half days allowed" },
  { k: "sandwichRule", label: "Count weekly offs and holidays between leave days (sandwich rule)" },
  { k: "allowedInProbation", label: "Allowed during probation" },
  { k: "encashYearly", label: "Encash extra days at year-end" },
  { k: "encashOnExit", label: "Pay out the balance when someone leaves" },
  { k: "reasonRequired", label: "Reason required" },
];

export function RuleEditor({ itemId, name, category, rules }: { itemId: string; name: string; category: string; rules: PolicyRules }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const init = () => ({
    ...Object.fromEntries(NUMS.map((f) => [f.k, (rules as Record<string, unknown>)[f.k] == null ? "" : String((rules as Record<string, unknown>)[f.k])])),
    ...Object.fromEntries(BOOLS.map((f) => [f.k, !!(rules as Record<string, unknown>)[f.k]])),
  }) as Record<string, string | boolean>;
  const [v, setV] = React.useState(init);
  const [busy, setBusy] = React.useState(false);
  const fields = NUMS.filter((f) => !f.cats || f.cats.includes(category));

  return (
    <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (o) setV(init()); }}>
      <SheetTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={`Edit ${name}`}><Pencil /> Edit</Button>
      </SheetTrigger>
      <SheetContent
        title={`Edit ${name}`}
        description="Changes apply to new requests and the next accrual. Leave already approved stays as it is."
        footer={
          <Button
            className="w-full"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const out: Record<string, unknown> = {};
              for (const f of fields) {
                const s = String(v[f.k]).trim();
                if (s === "") { if (f.nullable) out[f.k] = null; }
                else out[f.k] = Number(s);
              }
              for (const f of BOOLS) out[f.k] = v[f.k];
              const res = await updatePolicyItemAction({ itemId, rules: out });
              setBusy(false);
              if (!res.ok) return toast.error(res.error);
              toast.success(res.message ?? "Saved.");
              setOpen(false);
              router.refresh();
            }}
          >
            Save rules
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            {fields.map((f) => (
              <Field key={f.k} label={f.label} htmlFor={`${itemId}-${f.k}`} hint={f.hint}>
                <Input id={`${itemId}-${f.k}`} type="number" step="0.5" min={0} value={String(v[f.k])} onChange={(e) => setV((x) => ({ ...x, [f.k]: e.target.value }))} />
              </Field>
            ))}
          </div>
          <div className="flex flex-col gap-2.5">
            {BOOLS.map((f) => <Checkbox key={f.k} label={f.label} checked={!!v[f.k]} onChange={(e) => setV((x) => ({ ...x, [f.k]: e.target.checked }))} />)}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
