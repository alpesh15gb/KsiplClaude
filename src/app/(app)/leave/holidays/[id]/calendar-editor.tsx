"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Pencil, Trash2, Send, Copy, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Checkbox } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/dialog";
import { StatusPill } from "@/components/ui/badge";
import { toast } from "@/components/ui/toaster";
import type { CalendarDetail } from "@/lib/services/leave/holidays";
import { fmtDate } from "@/lib/services/leave/engine/dates";
import { addHolidayAction, copyForwardAction, deleteHolidayAction, publishCalendarAction, setCalendarBranchesAction, updateCalendarAction, updateHolidayAction } from "../../actions";

type H = CalendarDetail["holidays"][number];
const TYPES = [["NATIONAL", "National"], ["STATE", "State"], ["FESTIVAL", "Festival"], ["COMPANY", "Company"], ["OPTIONAL", "Optional"]] as const;
const SUBS = [["NONE", "Nothing extra"], ["COMP_OFF", "Comp-off"], ["NEXT_WORKING_DAY", "Next working day off"]] as const;

type Res = { ok: boolean; error?: string; message?: string; data?: unknown };

export function CalendarEditor({ cal, branches }: { cal: CalendarDetail; branches: { id: string; name: string; stateCode: string }[] }) {
  const router = useRouter();
  const [editing, setEditing] = React.useState<H | "new" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [linked, setLinked] = React.useState(cal.branches.map((b) => b.id));
  const [quota, setQuota] = React.useState(cal.optionalQuota);
  const toConfirm = cal.holidays.filter((h) => h.dateToConfirm).length;

  const after = (res: Res, msg: string) => {
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error ?? "That didn't work.");
      return false;
    }
    const eff = (res.data as { effect?: { refundedDays: number; employees: number } } | undefined)?.effect;
    toast.success(res.message ?? (eff && eff.refundedDays ? `${msg} ${eff.refundedDays} leave days were given back to ${eff.employees} people.` : msg));
    router.refresh();
    return true;
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <div className="flex-1 text-sm text-fg-muted">
          {cal.status === "PUBLISHED" ? "Employees in the linked branches see these holidays. Changes reach them straight away, and leave already applied on a new holiday is given back." : toConfirm ? `${toConfirm} festival ${toConfirm === 1 ? "date is" : "dates are"} still to be confirmed. Check them against the state's gazette before you publish.` : "Check the list, then publish it so employees can see it."}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const res = await copyForwardAction(cal.id, cal.year + 1);
              if (after(res, `Copied to ${cal.year + 1} as a draft.`) && res.ok) router.push(`/leave/holidays/${res.data.id}`);
            }}
          >
            <Copy /> Copy to {cal.year + 1}
          </Button>
          {cal.status !== "PUBLISHED" && (
            <ConfirmDialog
              trigger={<Button disabled={busy}><Send /> Publish</Button>}
              title={`Publish ${cal.name}?`}
              description={toConfirm ? `${toConfirm} dates are still marked "to confirm". People in the linked branches will see the list as it is now.` : "People in the linked branches will see these holidays, and any leave on these dates will be given back."}
              confirmLabel="Publish"
              onConfirm={async () => {
                setBusy(true);
                after(await publishCalendarAction(cal.id), "Published.");
              }}
            />
          )}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Holidays</h2>
          <Button size="sm" onClick={() => setEditing("new")}><Plus /> Add holiday</Button>
        </div>
        {editing === "new" && <HolidayForm calId={cal.id} year={cal.year} onDone={() => setEditing(null)} after={after} />}
        <ul className="divide-y divide-border">
          {cal.holidays.map((h) => (
            <li key={h.id}>
              {editing !== "new" && editing?.id === h.id ? (
                <HolidayForm calId={cal.id} year={cal.year} h={h} onDone={() => setEditing(null)} after={after} />
              ) : (
                <div className="flex min-h-14 items-center gap-3 px-4 py-2">
                  <div className="w-24 shrink-0 text-sm tnum"><div className="font-medium">{fmtDate(h.date).replace(/ \d{4}$/, "")}</div><div className="text-xs text-fg-muted">{h.weekday}</div></div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{h.name}</div>
                    <div className="truncate text-xs text-fg-muted">
                      {TYPES.find((t) => t[0] === h.type)?.[1]}
                      {h.substituteRule !== "NONE" ? ` · if on a weekly off: ${SUBS.find((s) => s[0] === h.substituteRule)?.[1].toLowerCase()}` : ""}
                      {h.type === "OPTIONAL" ? ` · ${h.picks} picked` : ""}
                      {h.movedReason ? ` · moved: ${h.movedReason}` : ""}
                    </div>
                  </div>
                  {h.dateToConfirm && <StatusPill tone="warning"><AlertTriangle className="size-3" /> To confirm</StatusPill>}
                  <Button size="sm" variant="ghost" aria-label={`Edit ${h.name}`} onClick={() => setEditing(h)}><Pencil /></Button>
                  <ConfirmDialog
                    trigger={<Button size="sm" variant="ghost" aria-label={`Delete ${h.name}`}><Trash2 /></Button>}
                    title={`Delete ${h.name}?`}
                    description={cal.status === "PUBLISHED" ? "It becomes a working day for everyone in the linked branches. Optional picks on it are cancelled." : "It will be removed from this draft."}
                    confirmLabel="Delete"
                    danger
                    onConfirm={async () => {
                      setBusy(true);
                      after(await deleteHolidayAction(h.id), "Deleted.");
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-1 text-sm font-semibold">Branches on this calendar</h2>
          <p className="mb-3 text-xs text-fg-muted">Branches in {cal.stateName} follow it unless they&apos;re linked to another calendar.</p>
          <div className="flex max-h-60 flex-col gap-2 overflow-y-auto">
            {branches.map((b) => (
              <Checkbox key={b.id} label={`${b.name}${b.stateCode !== cal.stateCode ? ` (${b.stateCode})` : ""}`} checked={linked.includes(b.id)} onChange={(e) => setLinked((l) => (e.target.checked ? [...l, b.id] : l.filter((x) => x !== b.id)))} />
            ))}
          </div>
          <Button className="mt-3" size="sm" variant="secondary" disabled={busy} onClick={async () => { setBusy(true); after(await setCalendarBranchesAction(cal.id, linked), "Branches saved."); }}>Save branches</Button>
        </Card>
        <Card className="p-4">
          <h2 className="mb-1 text-sm font-semibold">Optional holidays</h2>
          <p className="mb-3 text-xs text-fg-muted">How many optional holidays each person can pick from this list in {cal.year}.</p>
          <div className="flex items-end gap-2">
            <Field label="Picks per person" htmlFor="quota">
              <Input id="quota" type="number" min={0} max={20} value={quota} onChange={(e) => setQuota(Number(e.target.value))} className="w-24" />
            </Field>
            <Button size="sm" variant="secondary" disabled={busy} onClick={async () => { setBusy(true); after(await updateCalendarAction({ calendarId: cal.id, optionalQuota: quota }), "Saved."); }}>Save</Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

function HolidayForm({ calId, year, h, onDone, after }: { calId: string; year: number; h?: H; onDone: () => void; after: (r: Res, m: string) => boolean }) {
  const [date, setDate] = React.useState(h?.date ?? `${year}-01-01`);
  const [name, setName] = React.useState(h?.name ?? "");
  const [type, setType] = React.useState(h?.type ?? "FESTIVAL");
  const [sub, setSub] = React.useState(h?.substituteRule ?? "NONE");
  const [confirm, setConfirm] = React.useState(h?.dateToConfirm ?? false);
  const [why, setWhy] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const moved = h && date !== h.date;
  return (
    <form
      className="grid grid-cols-1 gap-3 bg-subtle px-4 py-3 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const res = h
          ? await updateHolidayAction({ holidayId: h.id, date, name, type: type as H["type"] as never, substituteRule: sub as never, dateToConfirm: confirm, movedReason: moved ? why || undefined : undefined })
          : await addHolidayAction({ calendarId: calId, date, name, type: type as never, substituteRule: sub as never, dateToConfirm: confirm });
        setBusy(false);
        if (after(res, h ? "Saved." : "Holiday added.")) onDone();
      }}
    >
      <Field label="Name" htmlFor="hn"><Input id="hn" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} placeholder="For example: Ganesh Chaturthi" /></Field>
      <Field label="Date" htmlFor="hd"><Input id="hd" type="date" value={date} min={`${year}-01-01`} max={`${year}-12-31`} onChange={(e) => setDate(e.target.value)} required /></Field>
      <Field label="Type" htmlFor="ht"><Select id="ht" value={type} onChange={(e) => setType(e.target.value)}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
      <Field label="If it falls on a weekly off" htmlFor="hs"><Select id="hs" value={sub} onChange={(e) => setSub(e.target.value)}>{SUBS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
      {moved && <Field label="Why the date moved" htmlFor="hw" className="sm:col-span-2"><Input id="hw" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="For example: state notification dated 2 Aug" /></Field>}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
        <Checkbox label="Date still to be confirmed" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
          <Button type="submit" size="sm" disabled={busy || !name.trim()}>{h ? "Save" : "Add"}</Button>
        </div>
      </div>
    </form>
  );
}
