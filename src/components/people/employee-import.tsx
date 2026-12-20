"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, RotateCcw, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatChip, StatusPill } from "@/components/ui/badge";
import { toast } from "@/components/ui/toaster";
import type { ImportCheck, ImportRowView, ImportSaveResult } from "@/lib/services/employee-sheet";

const MAX_BYTES = 9 * 1024 * 1024;
const SHOW_ROWS = 200;

type Phase =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "checked"; check: ImportCheck }
  | { kind: "saving"; check: ImportCheck; done: number; total: number; result: ImportSaveResult }
  | { kind: "saved"; check: ImportCheck; result: ImportSaveResult };

async function post(url: string, file: File, extra?: Record<string, string>) {
  const fd = new FormData();
  fd.set("file", file);
  for (const [k, v] of Object.entries(extra ?? {})) fd.set(k, v);
  const res = await fetch(url, { method: "POST", body: fd });
  return res;
}

async function postJson<T>(url: string, file: File, extra?: Record<string, string>): Promise<T> {
  const res = await post(url, file, extra);
  let body: { ok: boolean; error?: string } & Record<string, unknown>;
  try {
    body = await res.json();
  } catch {
    throw new Error(res.status === 413 ? "This file is too large to upload. Split it into smaller sheets." : "The server didn't answer. Try again in a moment.");
  }
  if (!res.ok || !body.ok) throw new Error(body.error ?? "Something went wrong. Try again.");
  return body as T;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const ACTION: Record<ImportRowView["action"], { label: string; tone: "success" | "info" | "neutral" | "danger" }> = {
  create: { label: "New", tone: "success" },
  update: { label: "Update", tone: "info" },
  unchanged: { label: "No change", tone: "neutral" },
  error: { label: "Fix", tone: "danger" },
};

export function EmployeeImport() {
  const [file, setFile] = React.useState<File | null>(null);
  const [phase, setPhase] = React.useState<Phase>({ kind: "idle" });
  const [filter, setFilter] = React.useState<"problems" | "all">("problems");
  const [reporting, setReporting] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const busy = phase.kind === "checking" || phase.kind === "saving";

  function choose(f: File | null) {
    if (!f) return;
    if (f.size > MAX_BYTES) {
      toast.error("This file is over 9 MB. Split it into smaller sheets.");
      return;
    }
    if (!/\.(xlsx|csv)$/i.test(f.name)) {
      toast.error("Choose an .xlsx file (or .csv). Older .xls files: open in Excel and Save As .xlsx.");
      return;
    }
    setFile(f);
    void runCheck(f);
  }

  async function runCheck(f: File) {
    setPhase({ kind: "checking" });
    try {
      const { check } = await postJson<{ check: ImportCheck }>("/people/import/check", f);
      setPhase({ kind: "checked", check });
      setFilter(check.counts.error ? "problems" : "all");
    } catch (e) {
      setPhase({ kind: "idle" });
      toast.error((e as Error).message);
    }
  }

  async function save(c: ImportCheck) {
    if (!file) return;
    const total = c.order.length;
    const result: ImportSaveResult = { created: 0, updated: 0, skipped: 0, failed: [], notes: [] };
    setPhase({ kind: "saving", check: c, done: 0, total, result });
    for (let i = 0; i < total; i += c.chunk) {
      const rows = c.order.slice(i, i + c.chunk);
      try {
        const { result: r } = await postJson<{ result: ImportSaveResult }>("/people/import/save", file, { rows: JSON.stringify(rows) });
        result.created += r.created;
        result.updated += r.updated;
        result.skipped += r.skipped;
        result.failed.push(...r.failed);
        result.notes.push(...r.notes);
      } catch (e) {
        result.notes.push(`Saving stopped at row ${rows[0]}: ${(e as Error).message} Import the same file again to carry on; rows already saved will show as no change.`);
        setPhase({ kind: "saved", check: c, result: { ...result } });
        return;
      }
      setPhase({ kind: "saving", check: c, done: Math.min(total, i + rows.length), total, result: { ...result } });
    }
    setPhase({ kind: "saved", check: c, result });
  }

  async function problems() {
    if (!file) return;
    setReporting(true);
    try {
      const res = await post("/people/import/problems", file);
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error(b.error ?? "We couldn't make the problem report. Try again.");
      }
      download(await res.blob(), `employee-import-problems.xlsx`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setReporting(false);
    }
  }

  function reset() {
    setFile(null);
    setPhase({ kind: "idle" });
    if (input.current) input.current.value = "";
  }

  const checked = phase.kind === "checked" || phase.kind === "saving" || phase.kind === "saved" ? phase.check : null;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="1. Get the sheet" description="The template's drop-downs list your departments, designations, branches, managers and shifts." />
        <CardBody className="flex flex-wrap gap-2">
          <Button asChild variant="secondary">
            <a href="/people/import/template" download>
              <Download /> Download template
            </a>
          </Button>
          <Button asChild variant="secondary">
            <a href="/people/export?format=xlsx&status=ALL" download>
              <FileSpreadsheet /> Export everyone to edit
            </a>
          </Button>
          <p className="w-full text-sm text-fg-muted">
            Employee ID matches people: a code already in the app updates that person, a new code adds someone. Blank cells keep what&apos;s stored. The old Employee Master layout is read too.
          </p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="2. Upload and check" description="Checks every row first. Nothing is saved yet." />
        <CardBody>
          <input
            ref={input}
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="sr-only"
            onChange={(e) => choose(e.target.files?.[0] ?? null)}
          />
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!busy) choose(e.dataTransfer.files?.[0] ?? null);
            }}
            className="flex flex-col items-center justify-center gap-3 rounded-[8px] border border-dashed border-border px-4 py-8 text-center"
          >
            {phase.kind === "checking" ? (
              <p className="flex items-center gap-2 text-sm text-fg-muted">
                <Loader2 className="size-4 animate-spin" /> Checking {file?.name}…
              </p>
            ) : (
              <>
                <p className="text-sm text-fg-muted">{file ? file.name : "Drop the filled sheet here, or choose it."}</p>
                <div className="flex gap-2">
                  <Button type="button" onClick={() => input.current?.click()} disabled={busy}>
                    <Upload /> {file ? "Choose another file" : "Choose file"}
                  </Button>
                  {file && checked && phase.kind !== "saving" && (
                    <Button type="button" variant="secondary" onClick={() => void runCheck(file)}>
                      <RotateCcw /> Check again
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </CardBody>
      </Card>

      {checked && <Results check={checked} phase={phase} filter={filter} setFilter={setFilter} onSave={() => void save(checked)} onProblems={() => void problems()} reporting={reporting} onReset={reset} />}
    </div>
  );

}

function Results({
  check,
  phase,
  filter,
  setFilter,
  onSave,
  onProblems,
  reporting,
  onReset,
}: {
  check: ImportCheck;
  phase: Phase;
  filter: "problems" | "all";
  setFilter: (f: "problems" | "all") => void;
  onSave: () => void;
  onProblems: () => void;
  reporting: boolean;
  onReset: () => void;
}) {
  const c = check.counts;
  const toSave = check.order.length;
  const rows = filter === "problems" ? check.rows.filter((r) => r.action === "error" || r.warnings.length) : check.rows;
  const shown = rows.slice(0, SHOW_ROWS);

  return (
    <Card>
      <CardHeader title="3. Review and save" description={`${check.fileName} · sheet "${check.sheetName}" · ${check.total.toLocaleString("en-IN")} rows`} />
      <CardBody className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <StatChip label="New" value={c.create} tone="success" />
          <StatChip label="Updates" value={c.update} tone="info" />
          <StatChip label="No change" value={c.unchanged} />
          <StatChip label="To fix" value={c.error} tone={c.error ? "danger" : "neutral"} />
          {c.warning > 0 && <StatChip label="With notes" value={c.warning} tone="warning" />}
        </div>

        {(check.unknownHeaders.length > 0 || check.missingColumns.length > 0) && (
          <div className="space-y-1 rounded-[6px] bg-warning-soft px-3 py-2 text-sm text-warning">
            {check.missingColumns.length > 0 && <p>Columns not in this sheet: {check.missingColumns.join(", ")}. New people need them; existing people keep what&apos;s stored.</p>}
            {check.unknownHeaders.length > 0 && <p>Columns we don&apos;t use, so they&apos;re ignored: {check.unknownHeaders.join(", ")}.</p>}
          </div>
        )}

        {phase.kind === "saving" && (
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" /> Saving {phase.done.toLocaleString("en-IN")} of {phase.total.toLocaleString("en-IN")}… keep this page open.
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-subtle">
              <div className="h-full bg-primary transition-all" style={{ width: `${phase.total ? (phase.done / phase.total) * 100 : 100}%` }} />
            </div>
          </div>
        )}

        {phase.kind === "saved" && <Saved result={phase.result} onReset={onReset} />}

        {phase.kind === "checked" && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={onSave} disabled={!toSave}>
              <CheckCircle2 /> {toSave ? `Save ${toSave.toLocaleString("en-IN")} ${toSave === 1 ? "row" : "rows"}` : "Nothing to save"}
            </Button>
            {c.error > 0 && (
              <Button type="button" variant="secondary" onClick={onProblems} disabled={reporting}>
                {reporting ? <Loader2 className="animate-spin" /> : <Download />} Download problem report
              </Button>
            )}
            {c.error > 0 && toSave > 0 && <p className="text-sm text-fg-muted">Rows to fix are skipped. Fix them in the problem report and import it again.</p>}
          </div>
        )}

        {check.rows.length > 0 && (
          <div className="space-y-2">
            <div className="flex gap-1 text-sm">
              <button type="button" className={`rounded-[6px] px-3 py-1.5 ${filter === "problems" ? "bg-subtle font-medium" : "text-fg-muted"}`} onClick={() => setFilter("problems")}>
                Problems and notes
              </button>
              <button type="button" className={`rounded-[6px] px-3 py-1.5 ${filter === "all" ? "bg-subtle font-medium" : "text-fg-muted"}`} onClick={() => setFilter("all")}>
                All changes
              </button>
            </div>
            {shown.length === 0 ? (
              <p className="text-sm text-fg-muted">No problems. Every row can be saved.</p>
            ) : (
              <div className="overflow-x-auto rounded-[6px] border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-subtle text-left text-xs text-fg-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">Row</th>
                      <th className="px-3 py-2 font-medium">Employee</th>
                      <th className="px-3 py-2 font-medium">Result</th>
                      <th className="px-3 py-2 font-medium">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.row} className="border-t border-border align-top">
                        <td className="tnum px-3 py-2 text-fg-muted">{r.row}</td>
                        <td className="px-3 py-2">
                          <div className="font-medium">{r.name || "—"}</div>
                          <div className="text-xs text-fg-muted">{r.code || "No Employee ID"}</div>
                        </td>
                        <td className="px-3 py-2">
                          <StatusPill tone={ACTION[r.action].tone}>{ACTION[r.action].label}</StatusPill>
                        </td>
                        <td className="space-y-1 px-3 py-2">
                          {r.errors.map((e, i) => (
                            <p key={`e${i}`} className="text-danger">
                              {e}
                            </p>
                          ))}
                          {r.warnings.map((w, i) => (
                            <p key={`w${i}`} className="flex gap-1 text-warning">
                              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {w}
                            </p>
                          ))}
                          {r.action === "update" && r.changes.length > 0 && <p className="text-fg-muted">Changes: {r.changes.join(", ")}</p>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {rows.length > SHOW_ROWS && <p className="text-xs text-fg-muted">Showing the first {SHOW_ROWS} of {rows.length.toLocaleString("en-IN")}. The problem report has every row.</p>}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function Saved({ result, onReset }: { result: ImportSaveResult; onReset: () => void }) {
  return (
    <div className="space-y-2 rounded-[6px] bg-success-soft px-3 py-3 text-sm">
      <p className="font-medium text-success">
        Saved: {result.created.toLocaleString("en-IN")} added, {result.updated.toLocaleString("en-IN")} updated.
        {result.failed.length > 0 && ` ${result.failed.length} couldn't be saved.`}
      </p>
      {result.failed.slice(0, 50).map((f) => (
        <p key={f.row} className="text-danger">
          Row {f.row} ({f.code}): {f.error}
        </p>
      ))}
      {result.notes.map((n, i) => (
        <p key={i} className="text-warning">
          {n}
        </p>
      ))}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button asChild variant="secondary" size="sm">
          <Link href="/people">Go to People</Link>
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onReset}>
          Import another sheet
        </Button>
      </div>
    </div>
  );
}
