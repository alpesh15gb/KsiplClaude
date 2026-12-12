"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Label } from "@/components/ui/input";
import { Sheet, SheetTrigger, SheetContent, SheetClose } from "@/components/ui/sheet";
import { DIRECTORY_SORTS } from "@/lib/services/employee-schemas";
import { cn } from "@/lib/utils";

type Opt = { id: string; name: string };
export type DirectoryFilterOptions = {
  departments: Opt[];
  branches: Opt[];
  designations: Opt[];
  legalEntities: Opt[];
  employmentTypes: Opt[];
};

const STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Active" },
  { value: "ON_NOTICE", label: "On notice" },
  { value: "DRAFT", label: "Draft" },
  { value: "INVITED", label: "Invited" },
  { value: "EXITED", label: "Exited" },
  { value: "CURRENT", label: "Everyone except exited" },
  { value: "ALL", label: "Everyone, including exited" },
];

const FILTER_KEYS = [
  { key: "department", label: "Department", opts: "departments" },
  { key: "branch", label: "Branch / site", opts: "branches" },
  { key: "designation", label: "Designation", opts: "designations" },
  { key: "entity", label: "Legal entity", opts: "legalEntities" },
  { key: "type", label: "Employment type", opts: "employmentTypes" },
] as const;

export function DirectoryFilters({ options, canFilterStatus }: { options: DirectoryFilterOptions; canFilterStatus: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const urlQ = sp.get("q") ?? "";
  const [q, setQ] = React.useState(urlQ);
  const [seenQ, setSeenQ] = React.useState(urlQ);
  if (urlQ !== seenQ) {
    // The top-bar search or "Clear all" changed ?q=; follow it.
    setSeenQ(urlQ);
    setQ(urlQ);
  }

  const push = (mutate: (p: URLSearchParams) => void) => {
    const p = new URLSearchParams(sp.toString());
    mutate(p);
    p.delete("page");
    const qs = p.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname));
  };
  const setParam = (key: string, value: string) => push((p) => (value ? p.set(key, value) : p.delete(key)));

  // Hide legal entity when there's only one; it adds nothing.
  const keys = FILTER_KEYS.filter((f) => f.key !== "entity" || options.legalEntities.length > 1);
  const active = keys.filter((f) => sp.get(f.key));
  const statusVal = sp.get("status") ?? "";
  const activeCount = active.length + (canFilterStatus && statusVal && statusVal !== "ACTIVE" ? 1 : 0);
  const nameOf = (key: (typeof FILTER_KEYS)[number], id: string) => options[key.opts].find((o) => o.id === id)?.name ?? "Unknown";

  const selects = (
    <>
      {canFilterStatus && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="f-status">Status</Label>
          <Select id="f-status" value={statusVal || "ACTIVE"} onChange={(e) => setParam("status", e.target.value === "ACTIVE" ? "" : e.target.value)}>
            {STATUS_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
      )}
      {keys.map((f) => (
        <div key={f.key} className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`f-${f.key}`}>{f.label}</Label>
          <Select id={`f-${f.key}`} value={sp.get(f.key) ?? ""} onChange={(e) => setParam(f.key, e.target.value)}>
            <option value="">All</option>
            {options[f.opts].map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </div>
      ))}
    </>
  );

  return (
    <div className={cn("flex flex-col gap-3", pending && "opacity-70")}>
      <div className="flex gap-2">
        <form
          role="search"
          className="relative flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            setParam("q", q.trim());
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name, Employee ID, Machine ID, email or mobile"
            aria-label="Search people"
            className="pl-9"
          />
        </form>
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="secondary" className="lg:hidden" aria-label={`Filters${activeCount ? `, ${activeCount} on` : ""}`}>
              <SlidersHorizontal />
              {activeCount ? <span className="tnum">{activeCount}</span> : <span className="sr-only sm:not-sr-only">Filters</span>}
            </Button>
          </SheetTrigger>
          <SheetContent
            title="Filter people"
            footer={
              <SheetClose asChild>
                <Button className="w-full">Show results</Button>
              </SheetClose>
            }
          >
            <div className="flex flex-col gap-4">
              {selects}
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="f-sort-m">Sort by</Label>
                <Select id="f-sort-m" value={sp.get("sort") ?? "name"} onChange={(e) => setParam("sort", e.target.value === "name" ? "" : e.target.value)}>
                  {Object.entries(DIRECTORY_SORTS).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </SheetContent>
        </Sheet>
        <div className="hidden w-48 shrink-0 lg:block">
          <Select aria-label="Sort by" value={sp.get("sort") ?? "name"} onChange={(e) => setParam("sort", e.target.value === "name" ? "" : e.target.value)}>
            {Object.entries(DIRECTORY_SORTS).map(([k, l]) => (
              <option key={k} value={k}>
                Sort: {l}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className={cn("hidden gap-3 lg:grid", canFilterStatus ? "lg:grid-cols-6" : "lg:grid-cols-5")}>{selects}</div>

      {(activeCount > 0 || sp.get("q")) && (
        <div className="flex flex-wrap items-center gap-2">
          {sp.get("q") && <Chip label={`“${sp.get("q")}”`} onRemove={() => setParam("q", "")} />}
          {canFilterStatus && statusVal && statusVal !== "ACTIVE" && (
            <Chip label={STATUS_OPTIONS.find((s) => s.value === statusVal)?.label ?? statusVal} onRemove={() => setParam("status", "")} />
          )}
          {active.map((f) => (
            <Chip key={f.key} label={nameOf(f, sp.get(f.key)!)} onRemove={() => setParam(f.key, "")} />
          ))}
          <button
            type="button"
            className="min-h-9 px-2 text-sm font-medium text-primary hover:underline"
            onClick={() => push((p) => ["q", "status", ...FILTER_KEYS.map((f) => f.key)].forEach((k) => p.delete(k)))}
          >
            Clear all
          </button>
        </div>
      )}
    </div>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex min-h-9 items-center gap-1 rounded-full bg-primary-soft pr-1 pl-3 text-sm text-primary">
      <span className="max-w-48 truncate">{label}</span>
      <button type="button" onClick={onRemove} className="rounded-full p-1.5 hover:bg-primary/10" aria-label={`Remove filter ${label}`}>
        <X className="size-3.5" />
      </button>
    </span>
  );
}
