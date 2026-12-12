"use client";

import * as React from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { BLOOD_GROUPS } from "@/lib/constants/india";
import type { ActionResult, AddressInput } from "@/lib/services/employee-schemas";
import { useSave, FormSheet, AddressFields, EmergencyContactsFields, type ContactRow } from "./form-kit";

type SelfValues = { preferredName: string; bloodGroup: string; personalEmail: string; currentAddress: AddressInput };

/** /me: the few personal fields people can change themselves. */
export function SelfDetailsButton({ values, action }: { values: SelfValues; action: (input: SelfValues) => Promise<ActionResult<unknown>> }) {
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState(values);
  const s = useSave();
  return (
    <FormSheet
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setV(values);
          s.reset();
        }
      }}
      trigger={
        <Button variant="tertiary" size="sm">
          <Pencil /> Edit
        </Button>
      }
      title="Edit my details"
      description="These save straight away. For anything else, ask HR."
      formId="f-self"
      pending={s.pending}
      formError={s.formError}
      onSubmit={() => s.run(() => action(v), (r) => (toast.success(r.message ?? "Saved"), setOpen(false)))}
    >
      <Field label="Preferred name" htmlFor="me-pref" hint="What colleagues call you" error={s.errors.preferredName}>
        <Input id="me-pref" value={v.preferredName} onChange={(e) => setV({ ...v, preferredName: e.target.value })} />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Blood group" htmlFor="me-blood" error={s.errors.bloodGroup}>
          <Select id="me-blood" value={v.bloodGroup} onChange={(e) => setV({ ...v, bloodGroup: e.target.value })}>
            <option value="">Not specified</option>
            {BLOOD_GROUPS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Personal email" htmlFor="me-email" error={s.errors.personalEmail}>
          <Input id="me-email" type="email" inputMode="email" value={v.personalEmail} onChange={(e) => setV({ ...v, personalEmail: e.target.value })} />
        </Field>
      </div>
      <h3 className="pt-2 text-sm font-semibold">Current address</h3>
      <AddressFields prefix="currentAddress" value={v.currentAddress} onChange={(a) => setV({ ...v, currentAddress: a })} errors={s.errors} />
    </FormSheet>
  );
}

export function SelfEmergencyButton({ contacts, action }: { contacts: ContactRow[]; action: (input: { contacts: ContactRow[] }) => Promise<ActionResult<unknown>> }) {
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState(contacts);
  const s = useSave();
  return (
    <FormSheet
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setV(contacts);
          s.reset();
        }
      }}
      trigger={
        <Button variant="tertiary" size="sm">
          <Pencil /> Edit
        </Button>
      }
      title="My emergency contacts"
      description="Up to 3 people we can call if something happens at work."
      formId="f-self-ec"
      pending={s.pending}
      formError={s.formError}
      onSubmit={() => s.run(() => action({ contacts: v }), (r) => (toast.success(r.message ?? "Saved"), setOpen(false)))}
    >
      <EmergencyContactsFields value={v} onChange={setV} errors={s.errors} />
    </FormSheet>
  );
}
