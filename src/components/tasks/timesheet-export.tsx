"use client";

import * as React from "react";
import { ChevronDown, Download, FileSpreadsheet, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { formatShortDate } from "./shared";

type Scope = "self" | "team" | "all";
const SCOPE_LABEL: Record<Scope, string> = { self: "My hours", team: "My team", all: "Everyone" };

function monthOf(key: string) {
  const first = `${key.slice(0, 7)}-01`;
  const [y, m] = first.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { from: first, to: last, label: new Date(`${first}T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }) };
}

/** Excel / CSV download of timesheet entries (one row per entry). */
export function TimesheetExportMenu({ from, to, scopes }: { from: string; to: string; scopes: Scope[] }) {
  const month = monthOf(from);
  const periods = [
    { from, to, label: from === to ? formatShortDate(from, true) : `${formatShortDate(from)} – ${formatShortDate(to, true)}` },
    { from: month.from, to: month.to, label: month.label },
  ];
  const href = (scope: Scope, p: { from: string; to: string }, format: "xlsx" | "csv") => `/timesheets/export?format=${format}&from=${p.from}&to=${p.to}&scope=${scope}`;
  return (
    <Dropdown>
      <DropdownTrigger asChild>
        <Button variant="secondary">
          <Download /> Download <ChevronDown className="opacity-60" />
        </Button>
      </DropdownTrigger>
      <DropdownContent className="w-72">
        {scopes.map((scope, si) => (
          <React.Fragment key={scope}>
            {si > 0 && <DropdownSeparator />}
            {scopes.length > 1 && <DropdownLabel>{SCOPE_LABEL[scope]}</DropdownLabel>}
            {periods.map((p) => (
              <React.Fragment key={p.from + p.to}>
                <DropdownItem asChild>
                  <a href={href(scope, p, "xlsx")} download>
                    <FileSpreadsheet /> <span className="flex-1">{p.label}</span> <span className="text-xs text-fg-muted">Excel</span>
                  </a>
                </DropdownItem>
                <DropdownItem asChild>
                  <a href={href(scope, p, "csv")} download>
                    <FileText /> <span className="flex-1">{p.label}</span> <span className="text-xs text-fg-muted">CSV</span>
                  </a>
                </DropdownItem>
              </React.Fragment>
            ))}
          </React.Fragment>
        ))}
      </DropdownContent>
    </Dropdown>
  );
}
