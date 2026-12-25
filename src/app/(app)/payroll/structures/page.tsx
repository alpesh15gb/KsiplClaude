import { Layers, AlertTriangle } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { BackLink, LinkTabs } from "@/components/payroll/ui";
import { FormSheet } from "@/components/payroll/client";
import { listComponents, listTemplates, type ComponentView, type TemplateLineInput } from "@/lib/services/payroll/structures";
import { payrollAccess } from "@/lib/services/payroll/common";
import { TemplateEditor } from "./_components/template-editor";
import { saveComponentAction } from "../actions";

export const metadata = { title: "Salary structures" };

const CLASS_TEXT: Record<string, string> = {
  WAGE: "Wages",
  EXCL_ADDBACK: "Allowance (added back above 50%)",
  EXCL_NEVER: "Kept out of wages",
  NOT_REMUNERATION: "Not pay (reimbursement)",
};

function lineText(l: TemplateLineInput, names: Record<string, string>) {
  switch (l.calcType) {
    case "PERCENT_OF_CTC": return `${l.value}% of CTC`;
    case "PERCENT_OF_COMPONENT": return `${l.value}% of ${names[l.baseComponentCode ?? ""] ?? l.baseComponentCode}`;
    case "FIXED": return `₹${l.value.toLocaleString("en-IN")} a month`;
    default: return "Whatever is left";
  }
}

export default async function StructuresPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission(["payroll.view", "payroll.approve", "reports.payroll"]);
  const tab = (await searchParams).tab === "components" ? "components" : "structures";
  const edit = payrollAccess(ctx).run;
  const [tpl, comps] = await Promise.all([listTemplates(ctx), listComponents(ctx)]);
  if (!tpl.ok || !comps.ok) return <Card><EmptyState icon={AlertTriangle} title={!tpl.ok ? tpl.error : !comps.ok ? comps.error : ""} /></Card>;
  const names = Object.fromEntries(comps.data.map((c) => [c.code, c.name]));
  const earnings = comps.data.filter((c) => c.kind === "EARNING" && c.inStructures && c.active).map((c) => ({ code: c.code, name: c.name }));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={<BackLink href="/payroll" label="Payroll" />}
        title="Salary structures"
        description="How a CTC is split into Basic, HRA and allowances."
        actions={edit ? (tab === "structures" ? <TemplateEditor components={earnings} /> : <ComponentForm />) : undefined}
      />
      <LinkTabs
        label="Structures"
        active={tab}
        tabs={[
          { key: "structures", label: "Structures", href: "/payroll/structures", count: tpl.data.length },
          { key: "components", label: "Pay components", href: "/payroll/structures?tab=components", count: comps.data.length },
        ]}
      />
      {tab === "structures" ? (
        tpl.data.length === 0 ? (
          <Card><EmptyState icon={Layers} title="No structures yet. Start with one for staff." /></Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {tpl.data.map((t) => (
              <Card key={t.id} className="flex flex-col">
                <CardHeader
                  title={t.name}
                  description={`${t.employees} ${t.employees === 1 ? "person" : "people"}${t.active ? "" : " · not in use"}`}
                  action={edit ? <TemplateEditor template={t} components={earnings} /> : undefined}
                />
                <CardBody className="flex-1">
                  {t.description && <p className="mb-3 text-sm text-fg-muted">{t.description}</p>}
                  <ul className="flex flex-col gap-1.5">
                    {t.lines.map((l) => (
                      <li key={l.id} className="flex items-center justify-between gap-3 text-sm">
                        <span className="flex items-center gap-2">
                          <span className={`size-2 rounded-full ${l.componentCode === "BASIC" ? "bg-primary" : l.calcType === "BALANCING" ? "bg-accent" : "bg-muted"}`} aria-hidden />
                          {l.componentName}
                        </span>
                        <span className="text-fg-muted">{lineText(l, names)}</span>
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
            ))}
          </div>
        )
      ) : (
        <Card>
          <CardBody className="overflow-x-auto">
            <Table stack>
              <THead>
                <TR><TH>Component</TH><TH>Type</TH><TH>For PF and gratuity</TH><TH>Prorated</TH><TH>Taxable</TH>{edit && <TH><span className="sr-only">Edit</span></TH>}</TR>
              </THead>
              <TBody>
                {comps.data.map((c) => (
                  <TR key={c.id}>
                    <TD>
                      <p className="font-medium">{c.name} {!c.active && <StatusPill tone="neutral">Off</StatusPill>}</p>
                      <p className="text-xs text-fg-muted">{c.code}{c.nameInPayslip !== c.name ? ` · on payslip as "${c.nameInPayslip}"` : ""}{c.isStatutory ? " · statutory" : ""}</p>
                    </TD>
                    <TD label="Type">{c.kind === "EARNING" ? "Earning" : "Deduction"}</TD>
                    <TD label="For PF and gratuity" className="text-sm">{c.kind === "EARNING" ? CLASS_TEXT[c.labourCodeClass] ?? c.labourCodeClass : "—"}</TD>
                    <TD label="Prorated">{c.prorate ? "Yes" : "No"}</TD>
                    <TD label="Taxable">{c.kind === "EARNING" ? (c.taxable ? "Yes" : "No") : "—"}</TD>
                    {edit && <TD><ComponentForm component={c} /></TD>}
                  </TR>
                ))}
              </TBody>
            </Table>
          </CardBody>
        </Card>
      )}
    </div>
  );
}

function ComponentForm({ component: c }: { component?: ComponentView }) {
  const yesNo = [{ value: "true", label: "Yes" }, { value: "false", label: "No" }];
  return (
    <FormSheet
      title={c ? `Edit ${c.name}` : "New pay component"}
      description={c?.isStatutory ? "Statutory parts are worked out by law; you can only rename them on the payslip." : "How the labour codes treat it decides whether it counts towards PF and gratuity."}
      trigger={c ? <Button variant="ghost" size="sm">Edit</Button> : <Button>New component</Button>}
      submitLabel="Save"
      initial={{
        code: c?.code ?? "",
        name: c?.name ?? "",
        nameInPayslip: c?.nameInPayslip ?? "",
        kind: c?.kind ?? "EARNING",
        labourCodeClass: c?.labourCodeClass ?? "EXCL_ADDBACK",
        prorate: String(c?.prorate ?? true),
        taxable: String(c?.taxable ?? true),
        payslipOrder: String(c?.payslipOrder ?? 50),
        active: String(c?.active ?? true),
      }}
      fields={[
        ...(c ? [] : [{ name: "code", label: "Short code", hint: "Capitals, like SITEALW", required: true }]),
        { name: "name", label: "Name", required: true },
        { name: "nameInPayslip", label: "Name on the payslip", required: true },
        ...(c ? [] : [{ name: "kind", label: "Type", type: "select" as const, options: [{ value: "EARNING", label: "Earning" }, { value: "DEDUCTION", label: "Deduction" }] }]),
        ...(c?.isStatutory ? [] : [
          { name: "labourCodeClass", label: "Under the labour codes", type: "select" as const, options: Object.entries(CLASS_TEXT).map(([value, label]) => ({ value, label })) },
          { name: "prorate", label: "Cut for leave without pay", type: "select" as const, options: yesNo },
          { name: "taxable", label: "Taxable", type: "select" as const, options: yesNo },
          { name: "active", label: "In use", type: "select" as const, options: yesNo },
        ]),
        { name: "payslipOrder", label: "Order on the payslip", type: "number" as const },
      ]}
      action={async (v) => {
        "use server";
        const b = (x?: string) => (x === undefined ? undefined : x === "true");
        return saveComponentAction({
          id: c?.id,
          code: c ? undefined : v.code,
          name: v.name,
          nameInPayslip: v.nameInPayslip,
          kind: c ? undefined : v.kind,
          labourCodeClass: c?.isStatutory ? undefined : v.labourCodeClass,
          prorate: c?.isStatutory ? undefined : b(v.prorate),
          taxable: c?.isStatutory ? undefined : b(v.taxable),
          active: c?.isStatutory ? undefined : b(v.active),
          payslipOrder: v.payslipOrder,
        });
      }}
    />
  );
}
