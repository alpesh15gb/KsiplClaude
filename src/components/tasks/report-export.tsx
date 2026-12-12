"use client";

import * as React from "react";
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownTrigger } from "@/components/ui/dropdown";
import { buildHref, type QueryRecord } from "./report-shared";

/** Export menu for the board: Excel workbook, or a CSV of tasks or of people. */
export function ReportExport({ query, disabled }: { query: QueryRecord; disabled?: boolean }) {
  const base = "/tasks/report/export";
  const q = { ...query };
  delete q.view;
  return (
    <Dropdown>
      <DropdownTrigger asChild>
        <Button variant="secondary" disabled={disabled} aria-label="Export this report">
          <Download /> Export
        </Button>
      </DropdownTrigger>
      <DropdownContent>
        <DropdownLabel>Download what you see</DropdownLabel>
        <DropdownItem asChild>
          <a href={buildHref(base, q, { format: "xlsx" })} download>
            <FileSpreadsheet /> Excel (.xlsx)
          </a>
        </DropdownItem>
        <DropdownItem asChild>
          <a href={buildHref(base, q, { format: "csv" })} download>
            <FileText /> CSV · task list
          </a>
        </DropdownItem>
        <DropdownItem asChild>
          <a href={buildHref(base, q, { format: "csv", sheet: "people" })} download>
            <FileText /> CSV · summary by person
          </a>
        </DropdownItem>
      </DropdownContent>
    </Dropdown>
  );
}
