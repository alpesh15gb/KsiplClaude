import Link from "next/link";
import { ChevronRight, Mail, Phone } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import type { DirectoryRow } from "@/lib/services/employees";
import { formatDate } from "@/lib/utils";
import { EmployeeStatusPill } from "./people-ui";

const display = (r: DirectoryRow) => (r.preferredName && r.preferredName !== r.name.split(" ")[0] ? `${r.name} (${r.preferredName})` : r.name);

export function DirectoryList({ rows }: { rows: DirectoryRow[] }) {
  return (
    <>
      {/* Phones and tablets: card list */}
      <ul className="divide-y divide-border overflow-hidden rounded-[10px] border border-border bg-surface shadow-card lg:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/people/${r.id}`} className="flex min-h-[72px] items-center gap-3 px-4 py-3 hover:bg-subtle active:bg-subtle">
              <Avatar name={r.name} src={r.photoUrl} size={44} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">{display(r)}</span>
                </div>
                <div className="truncate text-sm text-fg-muted">{r.designation ?? "—"}</div>
                <div className="truncate text-xs text-fg-muted">
                  <span className="tnum">{r.code}</span>
                  {r.machineId && r.machineId !== r.code ? ` · Machine ID ${r.machineId}` : ""}
                  {[r.department, r.branch].filter(Boolean).length ? ` · ${[r.department, r.branch].filter(Boolean).join(" · ")}` : ""}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <EmployeeStatusPill status={r.status} />
                <ChevronRight className="size-4 text-fg-muted" aria-hidden />
              </div>
            </Link>
          </li>
        ))}
      </ul>

      {/* Desktop: table */}
      <div className="hidden overflow-hidden rounded-[10px] border border-border bg-surface shadow-card lg:block">
        <Table>
          <THead>
            <TR className="hover:bg-transparent">
              <TH>Name</TH>
              <TH>Designation</TH>
              <TH>Department</TH>
              <TH>Branch</TH>
              <TH>Contact</TH>
              <TH>Joined</TH>
              <TH>Status</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.id} className="relative">
                <TD>
                  <Link href={`/people/${r.id}`} className="flex items-center gap-3 after:absolute after:inset-0 hover:text-primary">
                    <Avatar name={r.name} src={r.photoUrl} size={36} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{display(r)}</span>
                      <span className="block text-xs text-fg-muted tnum">
                        {r.code}
                        {r.machineId && r.machineId !== r.code && <> · Machine ID {r.machineId}</>}
                      </span>
                    </span>
                  </Link>
                </TD>
                <TD>{r.designation ?? "—"}</TD>
                <TD>{r.department ?? "—"}</TD>
                <TD>{r.branch ?? "—"}</TD>
                <TD className="text-[13px]">
                  {r.workEmail && (
                    <span className="flex items-center gap-1.5 text-fg-muted">
                      <Mail className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">{r.workEmail}</span>
                    </span>
                  )}
                  {r.mobile && (
                    <span className="tnum flex items-center gap-1.5 text-fg-muted">
                      <Phone className="size-3.5 shrink-0" aria-hidden />
                      {r.mobile}
                    </span>
                  )}
                  {!r.workEmail && !r.mobile && <span className="text-fg-muted">—</span>}
                </TD>
                <TD className="tnum whitespace-nowrap">{r.dateOfJoining ? formatDate(r.dateOfJoining) : <span className="text-fg-muted">—</span>}</TD>
                <TD>{r.status ? <EmployeeStatusPill status={r.status} /> : <span className="text-fg-muted">—</span>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
    </>
  );
}
