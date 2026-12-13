"use client";
// Asset screens: forms, sheets and buttons that call the server actions.
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { ArrowDownToLine, ArrowUpFromLine, Check, MoreHorizontal, PackageCheck, Pencil, Search, Send, Undo2, Wrench, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Sheet, SheetClose, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Avatar } from "@/components/ui/avatar";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import {
  changeAssetStatusAction,
  closeAssetRequestAction,
  createAssetAction,
  createCategoryAction,
  inStockForAction,
  issueAssetAction,
  requestAssetAction,
  returnAssetAction,
  searchIssueesAction,
  updateAssetAction,
  updateCategoryAction,
  withdrawAssetRequestAction,
} from "@/app/(app)/assets/actions";
import {
  ASSET_CONDITIONS,
  ASSET_CONDITION_LABEL,
  ASSET_REQUEST_REASONS,
  ASSET_REQUEST_REASON_LABEL,
  ASSET_STATUSES,
  ASSET_STATUS_LABEL,
  type AssetConditionKey,
  type AssetRequestReasonKey,
  type AssetStatusKey,
} from "@/shared/assets";
import { CategoryBadge, ICON_CHOICES } from "./bits";

type Res<T = unknown> = { ok: true; data: T; message?: string } | { ok: false; status?: number; error: string; fieldErrors?: Record<string, string[] | undefined> };
type Errors = Record<string, string[] | undefined>;

/** Runs a server action, shows a toast and refreshes on success. */
function useRun() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const go = React.useCallback(
    <T,>(p: () => Promise<Res<T>>, after?: (r: Res<T>) => void) =>
      start(async () => {
        const r = await p();
        if (r.ok) {
          if (r.message) toast.success(r.message);
          router.refresh();
        } else toast.error(r.error);
        after?.(r);
      }),
    [router],
  );
  return { pending, go };
}

const errs = (r: Res<unknown>): Errors => (!r.ok && r.fieldErrors ? r.fieldErrors : {});

function ConditionPicker({ value, onChange, name = "condition" }: { value: AssetConditionKey | ""; onChange: (v: AssetConditionKey) => void; name?: string }) {
  return (
    <div role="radiogroup" aria-label="Condition" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {ASSET_CONDITIONS.map((c) => {
        const on = value === c;
        return (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={on}
            name={name}
            onClick={() => onChange(c)}
            className={cn(
              "flex min-h-11 items-center justify-center gap-1.5 rounded-[6px] border px-3 text-sm font-medium transition-colors",
              on ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-fg hover:bg-subtle",
            )}
          >
            {on && <Check className="size-4" aria-hidden />}
            {ASSET_CONDITION_LABEL[c]}
          </button>
        );
      })}
    </div>
  );
}

// ─── Register filters ──────────────────────────────────────────────────────

export function RegisterFilters({
  categories,
  branches,
}: {
  categories: { id: string; name: string }[];
  branches: { id: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = React.useState(sp.get("q") ?? "");
  const push = React.useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      next.delete("page");
      router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false });
    },
    [router, pathname, sp],
  );
  React.useEffect(() => {
    if ((sp.get("q") ?? "") === q) return;
    const t = setTimeout(() => push({ q: q.trim() || null }), 350);
    return () => clearTimeout(t);
  }, [q, sp, push]);

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
      <label className="relative">
        <span className="sr-only">Search assets</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tag, serial, model or person" className="pl-9" />
      </label>
      <Select aria-label="Category" value={sp.get("category") ?? ""} onChange={(e) => push({ category: e.target.value || null })} className="sm:w-48">
        <option value="">All categories</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </Select>
      <Select aria-label="Status" value={sp.get("status") ?? ""} onChange={(e) => push({ status: e.target.value || null })} className="sm:w-40">
        <option value="">Any status (not retired)</option>
        {ASSET_STATUSES.map((s) => (
          <option key={s} value={s}>{ASSET_STATUS_LABEL[s]}</option>
        ))}
      </Select>
      <Select aria-label="Location" value={sp.get("branch") ?? ""} onChange={(e) => push({ branch: e.target.value || null })} className="sm:w-48">
        <option value="">All locations</option>
        {branches.map((b) => (
          <option key={b.id} value={b.id}>{b.name}</option>
        ))}
      </Select>
    </div>
  );
}

// ─── Add / edit ────────────────────────────────────────────────────────────

export type AssetFormValues = {
  categoryId: string;
  tag: string;
  name: string;
  serialNumber: string;
  make: string;
  model: string;
  purchaseDate: string;
  purchaseCost: string;
  warrantyEnd: string;
  condition: AssetConditionKey;
  branchId: string;
  locationNote: string;
  notes: string;
};

export function AssetForm({
  id,
  initial,
  categories,
  branches,
}: {
  id?: string;
  initial: AssetFormValues;
  categories: { id: string; code: string; name: string; isActive: boolean }[];
  branches: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [v, setV] = React.useState(initial);
  const [e, setE] = React.useState<Errors>({});
  const [pending, start] = React.useTransition();
  const set = <K extends keyof AssetFormValues>(k: K, val: AssetFormValues[K]) => setV((s) => ({ ...s, [k]: val }));
  const prefix = categories.find((c) => c.id === v.categoryId)?.code;

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    start(async () => {
      const r = id ? await updateAssetAction(id, v) : await createAssetAction(v);
      if (r.ok) {
        toast.success(r.message ?? "Saved.");
        router.push(`/assets/${id ?? (r.data as { id: string }).id}`);
        router.refresh();
      } else {
        setE(errs(r));
        toast.error(r.error);
      }
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pb-24 lg:pb-0">
      <section className="grid grid-cols-1 gap-4 rounded-[10px] border border-border bg-surface shadow-card p-4 sm:grid-cols-2 sm:p-6">
        <h2 className="text-[15px] font-semibold sm:col-span-2">What it is</h2>
        <Field label="Category" htmlFor="categoryId" required error={e.categoryId}>
          <Select id="categoryId" value={v.categoryId} onChange={(x) => set("categoryId", x.target.value)} aria-invalid={!!e.categoryId}>
            <option value="">Pick a category</option>
            {categories.filter((c) => c.isActive || c.id === initial.categoryId).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Tag" htmlFor="tag" hint={id ? "Printed on the label." : prefix ? `Leave blank for the next ${prefix} number.` : "Leave blank to number it for you."} error={e.tag}>
          <Input id="tag" value={v.tag} onChange={(x) => set("tag", x.target.value.toUpperCase())} placeholder={prefix ? `${prefix}-0042` : "LAP-0042"} aria-invalid={!!e.tag} />
        </Field>
        <Field label="Name" htmlFor="name" required error={e.name} className="sm:col-span-2">
          <Input id="name" value={v.name} onChange={(x) => set("name", x.target.value)} placeholder="Dell Latitude 5440" aria-invalid={!!e.name} />
        </Field>
        <Field label="Make" htmlFor="make" error={e.make}>
          <Input id="make" value={v.make} onChange={(x) => set("make", x.target.value)} placeholder="Dell" />
        </Field>
        <Field label="Model" htmlFor="model" error={e.model}>
          <Input id="model" value={v.model} onChange={(x) => set("model", x.target.value)} placeholder="Latitude 5440" />
        </Field>
        <Field label="Serial number" htmlFor="serialNumber" hint="IMEI for phones, chassis number for vehicles." error={e.serialNumber} className="sm:col-span-2">
          <Input id="serialNumber" value={v.serialNumber} onChange={(x) => set("serialNumber", x.target.value)} aria-invalid={!!e.serialNumber} />
        </Field>
      </section>

      <section className="grid grid-cols-1 gap-4 rounded-[10px] border border-border bg-surface shadow-card p-4 sm:grid-cols-3 sm:p-6">
        <h2 className="text-[15px] font-semibold sm:col-span-3">Purchase</h2>
        <Field label="Purchase date" htmlFor="purchaseDate" error={e.purchaseDate}>
          <Input id="purchaseDate" type="date" value={v.purchaseDate} onChange={(x) => set("purchaseDate", x.target.value)} />
        </Field>
        <Field label="Cost (₹)" htmlFor="purchaseCost" hint="Without GST if you claim input credit." error={e.purchaseCost}>
          <Input id="purchaseCost" inputMode="decimal" value={v.purchaseCost} onChange={(x) => set("purchaseCost", x.target.value)} placeholder="78,500" aria-invalid={!!e.purchaseCost} />
        </Field>
        <Field label="Warranty ends" htmlFor="warrantyEnd" error={e.warrantyEnd}>
          <Input id="warrantyEnd" type="date" value={v.warrantyEnd} onChange={(x) => set("warrantyEnd", x.target.value)} aria-invalid={!!e.warrantyEnd} />
        </Field>
      </section>

      <section className="grid grid-cols-1 gap-4 rounded-[10px] border border-border bg-surface shadow-card p-4 sm:grid-cols-2 sm:p-6">
        <h2 className="text-[15px] font-semibold sm:col-span-2">Where and how it is</h2>
        <Field label="Location" htmlFor="branchId" error={e.branchId}>
          <Select id="branchId" value={v.branchId} onChange={(x) => set("branchId", x.target.value)}>
            <option value="">Not set</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Spot" htmlFor="locationNote" hint="e.g. IT cupboard, 4th floor" error={e.locationNote}>
          <Input id="locationNote" value={v.locationNote} onChange={(x) => set("locationNote", x.target.value)} />
        </Field>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="text-[13px] font-medium">Condition</span>
          <ConditionPicker value={v.condition} onChange={(c) => set("condition", c)} />
        </div>
        <Field label="Notes" htmlFor="notes" error={e.notes} className="sm:col-span-2">
          <Textarea id="notes" value={v.notes} onChange={(x) => set("notes", x.target.value)} placeholder="Accessories, insurance or calibration dates, anything HR should know." />
        </Field>
      </section>

      <div className="pb-safe fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-border bg-surface px-4 py-3 lg:static lg:justify-end lg:border-0 lg:bg-transparent lg:p-0">
        <Button type="button" variant="secondary" className="flex-1 lg:flex-none" onClick={() => router.back()}>Cancel</Button>
        <Button type="submit" className="flex-1 lg:flex-none" disabled={pending}>{pending ? "Saving…" : id ? "Save changes" : "Add asset"}</Button>
      </div>
    </form>
  );
}

// ─── Issue ─────────────────────────────────────────────────────────────────

type Person = { id: string; name: string; code: string; designation: string | null; holds?: number };

function PersonSearch({ value, onChange }: { value: Person | null; onChange: (p: Person | null) => void }) {
  const [q, setQ] = React.useState("");
  const [list, setList] = React.useState<Person[]>([]);
  const [loading, setLoading] = React.useState(false);
  React.useEffect(() => {
    if (value) return;
    let live = true;
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await searchIssueesAction(q);
      if (live) {
        setList(r.ok ? r.data : []);
        setLoading(false);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, value]);

  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-[6px] border border-primary/40 bg-primary-soft/40 px-3 py-2">
        <Avatar name={value.name} size={36} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{value.name}</div>
          <div className="truncate text-xs text-fg-muted">{[value.code, value.designation].filter(Boolean).join(" · ")}</div>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>Change</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <label className="relative">
        <span className="sr-only">Search by name or employee ID</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or employee ID" className="pl-9" />
      </label>
      <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-[6px] border border-border" aria-busy={loading}>
        {list.length === 0 ? (
          <li className="px-3 py-4 text-center text-sm text-fg-muted">{loading ? "Looking…" : "No one matches. Try part of the name."}</li>
        ) : (
          list.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onChange(p)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-subtle">
                <Avatar name={p.name} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{p.name}</div>
                  <div className="truncate text-xs text-fg-muted">{[p.code, p.designation].filter(Boolean).join(" · ")}</div>
                </div>
                {p.holds ? <span className="text-xs text-fg-muted">holds {p.holds}</span> : null}
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

export function IssueSheet({ assetId, tag, condition, trigger }: { assetId: string; tag: string; condition: AssetConditionKey; trigger?: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const [person, setPerson] = React.useState<Person | null>(null);
  const [cond, setCond] = React.useState<AssetConditionKey>(condition);
  const [note, setNote] = React.useState("");
  const [due, setDue] = React.useState("");
  const [e, setE] = React.useState<Errors>({});
  const { pending, go } = useRun();
  const submit = () =>
    go(
      () => issueAssetAction(assetId, { employeeId: person?.id ?? "", condition: cond, note, expectedReturn: due || null }),
      (r) => {
        setE(errs(r));
        if (r.ok) {
          setOpen(false);
          setPerson(null);
          setNote("");
          setDue("");
        }
      },
    );
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{trigger ?? <Button><ArrowUpFromLine /> Issue</Button>}</SheetTrigger>
      <SheetContent
        title={`Issue ${tag}`}
        description="Who gets it, and in what condition."
        footer={
          <div className="flex gap-2">
            <SheetClose asChild><Button variant="secondary" className="flex-1">Cancel</Button></SheetClose>
            <Button className="flex-1" disabled={pending || !person} onClick={submit}>{pending ? "Issuing…" : person ? `Issue to ${person.name.split(" ")[0]}` : "Issue"}</Button>
          </div>
        }
      >
        <div className="flex flex-col gap-5">
          <Field label="Issue to" required error={e.employeeId}>
            <PersonSearch value={person} onChange={setPerson} />
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">Condition when issued</span>
            <ConditionPicker value={cond} onChange={setCond} />
          </div>
          <Field label="Return by (optional)" htmlFor="due" hint="For loaner tools and instruments." error={e.expectedReturn}>
            <Input id="due" type="date" value={due} onChange={(x) => setDue(x.target.value)} />
          </Field>
          <Field label="Note (optional)" htmlFor="issue-note" error={e.note}>
            <Textarea id="issue-note" value={note} onChange={(x) => setNote(x.target.value)} placeholder="Charger and bag included." className="min-h-20" />
          </Field>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ─── Take back ─────────────────────────────────────────────────────────────

export function ReturnSheet({
  assetId,
  tag,
  holderName,
  issuedCondition,
  branches,
  trigger,
}: {
  assetId: string;
  tag: string;
  holderName: string;
  issuedCondition: AssetConditionKey;
  branches: { id: string; name: string }[];
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const [cond, setCond] = React.useState<AssetConditionKey | "">("");
  const [note, setNote] = React.useState("");
  const [branchId, setBranchId] = React.useState("");
  const [e, setE] = React.useState<Errors>({});
  const { pending, go } = useRun();
  const worse = cond && ASSET_CONDITIONS.indexOf(cond) > ASSET_CONDITIONS.indexOf(issuedCondition);
  const submit = () =>
    go(
      () => returnAssetAction(assetId, { condition: cond as AssetConditionKey, note, branchId: branchId || null }),
      (r) => {
        setE(errs(r));
        if (r.ok) setOpen(false);
      },
    );
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{trigger ?? <Button><ArrowDownToLine /> Take back</Button>}</SheetTrigger>
      <SheetContent
        title={`Take back ${tag}`}
        description={`From ${holderName}. Issued in ${ASSET_CONDITION_LABEL[issuedCondition].toLowerCase()} condition.`}
        footer={
          <div className="flex gap-2">
            <SheetClose asChild><Button variant="secondary" className="flex-1">Cancel</Button></SheetClose>
            <Button className="flex-1" disabled={pending || !cond} onClick={submit}>{pending ? "Saving…" : "Take back"}</Button>
          </div>
        }
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">Condition on return <span className="text-danger">*</span></span>
            <ConditionPicker value={cond} onChange={setCond} />
            {e.condition && <p className="text-xs text-danger">{e.condition[0]}</p>}
            {cond === "NOT_WORKING" && <p className="text-xs text-warning">It will go to “In repair” instead of stock.</p>}
            {worse && cond !== "NOT_WORKING" && <p className="text-xs text-warning">Worse than when it was issued. Say what happened in the note.</p>}
          </div>
          <Field label="Note" htmlFor="ret-note" hint={worse ? "What's damaged or missing?" : "Optional"} error={e.note}>
            <Textarea id="ret-note" value={note} onChange={(x) => setNote(x.target.value)} className="min-h-20" />
          </Field>
          <Field label="Returned to (optional)" htmlFor="ret-branch" hint="Leave as is if it stays where it was." error={e.branchId}>
            <Select id="ret-branch" value={branchId} onChange={(x) => setBranchId(x.target.value)}>
              <option value="">Same location</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </Select>
          </Field>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ─── Other status changes ──────────────────────────────────────────────────

type StatusAction = "repair" | "repaired" | "lost" | "found" | "retire";

const ACTION_TEXT: Record<StatusAction, { label: string; title: string; description: string; note: string; required?: boolean; danger?: boolean; condition?: boolean }> = {
  repair: { label: "Send for repair", title: "Send for repair", description: "It stays out of stock until it's back.", note: "What's wrong, and where it went" },
  repaired: { label: "Back from repair", title: "Back from repair", description: "It goes back into stock.", note: "What was done (optional)", condition: true },
  lost: { label: "Report lost", title: "Report lost", description: "If someone holds it, their record closes as lost.", note: "What happened", required: true, danger: true },
  found: { label: "Mark found", title: "Mark found", description: "It goes back into stock.", note: "Where it was found (optional)", condition: true },
  retire: { label: "Retire", title: "Retire this asset", description: "Retired assets keep their history but can't be issued or edited again.", note: "Why (sold, scrapped, written off…)", required: true, danger: true },
};

const NEXT_ACTIONS: Record<AssetStatusKey, StatusAction[]> = {
  IN_STOCK: ["repair", "lost", "retire"],
  ISSUED: ["lost"],
  IN_REPAIR: ["repaired", "lost", "retire"],
  LOST: ["found", "retire"],
  RETIRED: [],
};

function StatusSheet({ assetId, tag, action, open, onOpenChange, condition }: { assetId: string; tag: string; action: StatusAction; open: boolean; onOpenChange: (o: boolean) => void; condition: AssetConditionKey }) {
  const t = ACTION_TEXT[action];
  const [note, setNote] = React.useState("");
  const [cond, setCond] = React.useState<AssetConditionKey>(condition === "NOT_WORKING" || condition === "DAMAGED" ? "GOOD" : condition);
  const [e, setE] = React.useState<Errors>({});
  const { pending, go } = useRun();
  const submit = () =>
    go(
      () => changeAssetStatusAction(assetId, { action, note, ...(t.condition ? { condition: cond } : {}) }),
      (r) => {
        setE(errs(r));
        if (r.ok) {
          onOpenChange(false);
          setNote("");
        }
      },
    );
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title={`${t.title}: ${tag}`}
        description={t.description}
        footer={
          <div className="flex gap-2">
            <SheetClose asChild><Button variant="secondary" className="flex-1">Cancel</Button></SheetClose>
            <Button variant={t.danger ? "danger" : "primary"} className="flex-1" disabled={pending || (t.required && note.trim().length < 3)} onClick={submit}>
              {pending ? "Saving…" : t.label}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-5">
          {t.condition && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium">Condition now</span>
              <ConditionPicker value={cond} onChange={setCond} />
            </div>
          )}
          <Field label={t.note} htmlFor="status-note" required={t.required} error={e.note}>
            <Textarea id="status-note" value={note} onChange={(x) => setNote(x.target.value)} className="min-h-24" />
          </Field>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** The action bar on an asset's page: one primary action plus a "More" menu. */
export function AssetActionBar({
  asset,
  branches,
}: {
  asset: { id: string; tag: string; status: AssetStatusKey; condition: AssetConditionKey; holderName: string | null; issuedCondition: AssetConditionKey | null };
  branches: { id: string; name: string }[];
}) {
  const [sheet, setSheet] = React.useState<StatusAction | null>(null);
  const [menu, setMenu] = React.useState(false);
  const more = NEXT_ACTIONS[asset.status];
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);
  if (asset.status === "RETIRED") return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" asChild>
        <Link href={`/assets/${asset.id}/edit`}><Pencil /> Edit</Link>
      </Button>
      {more.length > 0 && (
        <div ref={ref} className="relative">
          <Button variant="secondary" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            <MoreHorizontal /> More
          </Button>
          {menu && (
            <div role="menu" className="absolute right-0 z-40 mt-1 w-52 overflow-hidden rounded-[10px] border border-border bg-surface py-1 shadow-lg">
              {more.map((a) => (
                <button
                  key={a}
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setMenu(false);
                    setSheet(a);
                  }}
                  className={cn("flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-subtle", ACTION_TEXT[a].danger && "text-danger")}
                >
                  {a === "repair" || a === "repaired" ? <Wrench className="size-4" aria-hidden /> : a === "found" ? <PackageCheck className="size-4" aria-hidden /> : <X className="size-4" aria-hidden />}
                  {ACTION_TEXT[a].label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {asset.status === "IN_STOCK" && <IssueSheet assetId={asset.id} tag={asset.tag} condition={asset.condition} />}
      {asset.status === "ISSUED" && (
        <ReturnSheet assetId={asset.id} tag={asset.tag} holderName={asset.holderName ?? "the holder"} issuedCondition={asset.issuedCondition ?? asset.condition} branches={branches} />
      )}
      {sheet && <StatusSheet assetId={asset.id} tag={asset.tag} action={sheet} open={!!sheet} onOpenChange={(o) => !o && setSheet(null)} condition={asset.condition} />}
    </div>
  );
}

// ─── Request an asset ──────────────────────────────────────────────────────

export function RequestForm({
  categories,
  initialCategoryId,
  chainText,
}: {
  categories: { id: string; name: string; icon: string; description: string | null; holds: number; open: string | null }[];
  initialCategoryId?: string;
  chainText: string;
}) {
  const router = useRouter();
  const [categoryId, setCategoryId] = React.useState(initialCategoryId ?? "");
  const [kind, setKind] = React.useState<AssetRequestReasonKey | "">("");
  const [reason, setReason] = React.useState("");
  const [neededBy, setNeededBy] = React.useState("");
  const [e, setE] = React.useState<Errors>({});
  const [pending, start] = React.useTransition();
  const chosen = categories.find((c) => c.id === categoryId);

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    start(async () => {
      const r = await requestAssetAction({ categoryId, reasonKind: kind || "OTHER", reason, neededBy: neededBy || null });
      if (r.ok) {
        toast.success(r.message ?? "Request sent.");
        router.push("/assets/mine");
        router.refresh();
      } else {
        setE(errs(r));
        toast.error(r.error);
      }
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5 pb-24 lg:pb-0">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-[13px] font-medium">What do you need? <span className="text-danger">*</span></legend>
        <div role="radiogroup" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {categories.map((c) => {
            const on = c.id === categoryId;
            return (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setCategoryId(c.id)}
                disabled={!!c.open}
                className={cn(
                  "flex min-h-[92px] flex-col items-start gap-2 rounded-[10px] border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-55",
                  on ? "border-primary bg-primary-soft/60 ring-2 ring-primary/20" : "border-border bg-surface hover:border-primary/40",
                )}
              >
                <CategoryBadge icon={c.icon} size={36} tone={on ? "primary" : "muted"} />
                <span className="text-sm leading-5 font-medium">{c.name}</span>
                {c.open ? <span className="text-[11px] text-fg-muted">{c.open}</span> : c.holds ? <span className="text-[11px] text-fg-muted">You hold {c.holds}</span> : null}
              </button>
            );
          })}
        </div>
        {e.categoryId && <p className="text-xs text-danger">{e.categoryId[0]}</p>}
        {chosen?.description && <p className="text-xs text-fg-muted">{chosen.description}</p>}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-[13px] font-medium">Why?</legend>
        <div className="flex flex-wrap gap-2">
          {ASSET_REQUEST_REASONS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(kind === k ? "" : k)}
              className={cn("min-h-11 rounded-full border px-4 text-sm font-medium lg:min-h-9", kind === k ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface hover:bg-subtle")}
            >
              {ASSET_REQUEST_REASON_LABEL[k]}
            </button>
          ))}
        </div>
        <Textarea
          aria-label="Reason"
          value={reason}
          onChange={(x) => setReason(x.target.value)}
          placeholder={kind === "REPLACEMENT" ? "What happened to the one you have?" : "A line on what it's for, e.g. site visits for the RA bill."}
          aria-invalid={!!e.reason}
          className="min-h-24"
        />
        {e.reason && <p className="text-xs text-danger">{e.reason[0]}</p>}
      </fieldset>

      <Field label="Needed by (optional)" htmlFor="neededBy" error={e.neededBy} className="sm:max-w-xs">
        <Input id="neededBy" type="date" value={neededBy} onChange={(x) => setNeededBy(x.target.value)} />
      </Field>

      <p className="flex items-center gap-2 rounded-[10px] bg-subtle px-3 py-2.5 text-sm text-fg-muted">
        <Send className="size-4 shrink-0" aria-hidden /> Goes to: {chainText}
      </p>

      <div className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface px-4 py-3 lg:static lg:border-0 lg:bg-transparent lg:p-0">
        <Button type="submit" className="w-full lg:w-auto" disabled={pending || !categoryId || reason.trim().length < 3}>
          {pending ? "Sending…" : "Send request"}
        </Button>
      </div>
    </form>
  );
}

export function WithdrawRequestButton({ id }: { id: string }) {
  const { pending, go } = useRun();
  return (
    <Button variant="tertiary" size="sm" disabled={pending} onClick={() => go(() => withdrawAssetRequestAction(id))}>
      <Undo2 /> {pending ? "Withdrawing…" : "Withdraw"}
    </Button>
  );
}

// ─── HR: fulfil a request ──────────────────────────────────────────────────

export function FulfilSheet({ request }: { request: { id: string; employee: { id: string; name: string }; category: { id: string; name: string } } }) {
  const [open, setOpen] = React.useState(false);
  const [stock, setStock] = React.useState<{ id: string; tag: string; name: string; condition: AssetConditionKey; branchName: string | null }[] | null>(null);
  const [pick, setPick] = React.useState("");
  const [note, setNote] = React.useState("");
  const { pending, go } = useRun();
  React.useEffect(() => {
    if (!open) return;
    let live = true;
    inStockForAction(request.category.id).then((r) => {
      if (!live) return;
      const list = r.ok ? r.data : [];
      setStock(list);
      setPick(list[0]?.id ?? "");
    });
    return () => {
      live = false;
    };
  }, [open, request.category.id]);
  const chosen = stock?.find((s) => s.id === pick);
  const submit = () =>
    go(
      () => issueAssetAction(pick, { employeeId: request.employee.id, requestId: request.id, note, condition: chosen?.condition }),
      (r) => r.ok && setOpen(false),
    );
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button size="sm"><ArrowUpFromLine /> Issue</Button>
      </SheetTrigger>
      <SheetContent
        title={`Issue a ${request.category.name.toLowerCase()}`}
        description={`To ${request.employee.name}, from stock.`}
        footer={
          <div className="flex gap-2">
            <SheetClose asChild><Button variant="secondary" className="flex-1">Cancel</Button></SheetClose>
            <Button className="flex-1" disabled={pending || !pick} onClick={submit}>{pending ? "Issuing…" : chosen ? `Issue ${chosen.tag}` : "Issue"}</Button>
          </div>
        }
      >
        <div className="flex flex-col gap-5">
          {stock === null ? (
            <p className="text-sm text-fg-muted">Looking for stock…</p>
          ) : stock.length === 0 ? (
            <div className="rounded-[10px] border border-warning/30 bg-warning-soft px-3 py-3 text-sm">
              Nothing in this category is in stock. Add the new one to the register first, then issue it here.
              <div className="mt-2"><Link className="font-medium text-primary" href="/assets/new">Add an asset</Link></div>
            </div>
          ) : (
            <fieldset>
              <legend className="mb-2 text-[13px] font-medium">Pick one from stock</legend>
              <div className="flex flex-col gap-2">
                {stock.map((s) => (
                  <label key={s.id} className={cn("flex cursor-pointer items-center gap-3 rounded-[10px] border px-3 py-2.5", pick === s.id ? "border-primary bg-primary-soft/50" : "border-border hover:bg-subtle")}>
                    <input type="radio" name="pick" className="size-4 accent-[var(--primary-600)]" checked={pick === s.id} onChange={() => setPick(s.id)} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium"><span className="font-mono text-xs text-fg-muted">{s.tag}</span> {s.name}</div>
                      <div className="truncate text-xs text-fg-muted">{ASSET_CONDITION_LABEL[s.condition]}{s.branchName ? ` · ${s.branchName}` : ""}</div>
                    </div>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <Field label="Note (optional)" htmlFor="fulfil-note">
            <Textarea id="fulfil-note" value={note} onChange={(x) => setNote(x.target.value)} className="min-h-20" />
          </Field>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function CloseRequestSheet({ id, name }: { id: string; name: string }) {
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const { pending, go } = useRun();
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm">Close</Button>
      </SheetTrigger>
      <SheetContent
        title="Close without issuing"
        description={`${name} will see your reason.`}
        footer={
          <div className="flex gap-2">
            <SheetClose asChild><Button variant="secondary" className="flex-1">Cancel</Button></SheetClose>
            <Button variant="danger" className="flex-1" disabled={pending || reason.trim().length < 3} onClick={() => go(() => closeAssetRequestAction(id, reason), (r) => r.ok && setOpen(false))}>
              {pending ? "Closing…" : "Close request"}
            </Button>
          </div>
        }
      >
        <Field label="Reason" htmlFor="close-reason" required>
          <Textarea id="close-reason" value={reason} onChange={(x) => setReason(x.target.value)} placeholder="e.g. Bought directly by the project; no longer needed." />
        </Field>
      </SheetContent>
    </Sheet>
  );
}

// ─── HR: categories ────────────────────────────────────────────────────────

export type CategoryFormValues = { code: string; name: string; icon: string; description: string; usefulLifeMonths: string; requestable: boolean; isActive: boolean };

export function CategorySheet({ id, initial, trigger, locked }: { id?: string; initial?: CategoryFormValues; trigger: React.ReactNode; locked?: boolean }) {
  const blank: CategoryFormValues = { code: "", name: "", icon: "box", description: "", usefulLifeMonths: "", requestable: true, isActive: true };
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState<CategoryFormValues>(initial ?? blank);
  const [e, setE] = React.useState<Errors>({});
  const { pending, go } = useRun();
  const set = <K extends keyof CategoryFormValues>(k: K, val: CategoryFormValues[K]) => setV((s) => ({ ...s, [k]: val }));
  const submit = () =>
    go(
      () => (id ? updateCategoryAction(id, v) : createCategoryAction(v)),
      (r) => {
        setE(errs(r));
        if (r.ok) {
          setOpen(false);
          if (!id) setV(blank);
        }
      },
    );
  return (
    <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (o) setV(initial ?? blank); }}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        title={id ? `Edit ${initial?.name ?? "category"}` : "Add a category"}
        footer={
          <div className="flex gap-2">
            <SheetClose asChild><Button variant="secondary" className="flex-1">Cancel</Button></SheetClose>
            <Button className="flex-1" disabled={pending} onClick={submit}>{pending ? "Saving…" : id ? "Save" : "Add category"}</Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="Name" htmlFor="cat-name" required error={e.name}>
            <Input id="cat-name" value={v.name} onChange={(x) => set("name", x.target.value)} placeholder="Mobile phone" />
          </Field>
          <Field label="Tag prefix" htmlFor="cat-code" required hint={locked ? "Assets already use this prefix, so it can't change." : "2 to 6 letters. Tags become PHN-0001, PHN-0002…"} error={e.code}>
            <Input id="cat-code" value={v.code} disabled={locked} onChange={(x) => set("code", x.target.value.toUpperCase())} placeholder="PHN" className="uppercase" />
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">Icon</span>
            <div className="flex flex-wrap gap-2">
              {ICON_CHOICES.map((ic) => (
                <button key={ic} type="button" aria-label={ic} aria-pressed={v.icon === ic} onClick={() => set("icon", ic)} className={cn("rounded-[10px] p-0.5", v.icon === ic ? "ring-2 ring-primary" : "")}>
                  <CategoryBadge icon={ic} size={40} tone={v.icon === ic ? "primary" : "muted"} />
                </button>
              ))}
            </div>
          </div>
          <Field label="Description" htmlFor="cat-desc" error={e.description}>
            <Textarea id="cat-desc" value={v.description} onChange={(x) => set("description", x.target.value)} className="min-h-20" placeholder="Shown to employees when they ask for one." />
          </Field>
          <Field label="Useful life (months)" htmlFor="cat-life" hint="For depreciation and replacement planning." error={e.usefulLifeMonths}>
            <Input id="cat-life" inputMode="numeric" value={v.usefulLifeMonths} onChange={(x) => set("usefulLifeMonths", x.target.value.replace(/\D/g, ""))} placeholder="36" />
          </Field>
          <label className="flex min-h-11 items-center justify-between gap-3 rounded-[10px] border border-border px-3">
            <span className="text-sm">Employees can ask for one</span>
            <input type="checkbox" className="size-5 accent-[var(--primary-600)]" checked={v.requestable} onChange={(x) => set("requestable", x.target.checked)} />
          </label>
          {id && (
            <label className="flex min-h-11 items-center justify-between gap-3 rounded-[10px] border border-border px-3">
              <span className="text-sm">In use (switch off to hide it from new assets and requests)</span>
              <input type="checkbox" className="size-5 accent-[var(--primary-600)]" checked={v.isActive} onChange={(x) => set("isActive", x.target.checked)} />
            </label>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
