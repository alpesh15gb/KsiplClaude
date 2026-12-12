"use client";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CsvImportSheet, type ActionResult } from "@/components/payroll/client";
import { importOpeningYtdAction } from "../actions";

export function OpeningImport({ fiscalYear }: { fiscalYear: string }) {
  return (
    <CsvImportSheet
      title="Load figures from your current payroll"
      description={`What each person has been paid and taxed so far in ${fiscalYear}, so income tax for the rest of the year comes out right.`}
      columns="Employee code, taxable gross so far, TDS so far, PT so far, employee PF so far, last month included (YYYY-MM)"
      example={"code,gross,tds,pt,pf,through\nSIC0002,1585600,191248,1600,14400,2026-11"}
      trigger={<Button><Upload aria-hidden /> Load opening figures</Button>}
      action={(csv) => importOpeningYtdAction({ fiscalYear, csv }) as Promise<ActionResult<{ skipped?: string[] }>>}
    />
  );
}
