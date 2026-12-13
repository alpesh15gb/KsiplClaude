import Link from "next/link";
import { ChevronLeft, ChevronRight, ScrollText } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Field, Input, Select } from "@/components/ui/input";
import { getAuditFilterOptions, listAuditLogs, type AuditFilters } from "@/lib/services/access-audit";
import { AuditList } from "@/components/access/audit-list";

export const metadata = { title: "Audit log" };

const FILTER_KEYS = ["actor", "action", "entityType", "from", "to", "channel", "entityId"] as const;

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission("audit.view");
  const sp = await searchParams;
  const one = (k: string) => {
    const v = sp[k];
    return ((Array.isArray(v) ? v[0] : v) ?? "").slice(0, 200);
  };
  const filters: AuditFilters = {
    actor: one("actor") || undefined,
    action: one("action") || undefined,
    entityType: one("entityType") || undefined,
    from: one("from") || undefined,
    to: one("to") || undefined,
    channel: one("channel") || undefined,
    entityId: one("entityId") || undefined,
    page: Number(one("page")) || 1,
  };
  const [result, opts] = await Promise.all([listAuditLogs(ctx, filters), getAuditFilterOptions(ctx)]);
  const filtered = FILTER_KEYS.some((k) => !!one(k));

  const pageHref = (p: number) => {
    const params = new URLSearchParams();
    for (const k of FILTER_KEYS) if (one(k)) params.set(k, one(k));
    if (p > 1) params.set("page", String(p));
    const s = params.toString();
    return s ? `/audit?${s}` : "/audit";
  };
  const firstShown = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const lastShown = Math.min(result.total, result.page * result.pageSize);

  return (
    <div>
      <PageHeader
        title="Audit log"
        description="Every sign-in and change, newest first. Times are in IST. Entries can't be edited or deleted."
      />

      <details className="mb-4 rounded-[10px] border border-border bg-surface shadow-card open:pb-2 lg:open:pb-0" open={filtered}>
        <summary className="flex min-h-12 cursor-pointer items-center justify-between px-4 text-sm font-medium">
          Filters{filtered ? " (on)" : ""}
          <span className="text-xs font-normal text-fg-muted">Tap to {filtered ? "change" : "show"}</span>
        </summary>
        <form method="get" action="/audit" className="grid grid-cols-1 gap-3 px-4 pb-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Who" htmlFor="f-actor">
            <Select id="f-actor" name="actor" defaultValue={one("actor")}>
              <option value="">Anyone</option>
              {opts.actors.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Area" htmlFor="f-action" hint="Action starts with, e.g. employee.">
            <Input id="f-action" name="action" list="audit-action-prefixes" defaultValue={one("action")} placeholder="Any area" />
            <datalist id="audit-action-prefixes">
              {opts.actionPrefixes.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </datalist>
          </Field>
          <Field label="Record type" htmlFor="f-entity">
            <Select id="f-entity" name="entityType" defaultValue={one("entityType")}>
              <option value="">Any</option>
              {opts.entityTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Source" htmlFor="f-channel-src">
            <Select id="f-channel-src" name="channel" defaultValue={one("channel")}>
              <option value="">Web, app and jobs</option>
              <option value="WEB">Web</option>
              <option value="API">App / API</option>
              <option value="JOB">Scheduled job</option>
            </Select>
          </Field>
          <Field label="Date from" htmlFor="f-from">
            <Input id="f-from" type="date" name="from" defaultValue={one("from")} />
          </Field>
          <Field label="Date to" htmlFor="f-to">
            <Input id="f-to" type="date" name="to" defaultValue={one("to")} />
          </Field>
          <Field label="Record ID" htmlFor="f-entity-id" className="sm:col-span-2 lg:col-span-1">
            <Input id="f-entity-id" name="entityId" defaultValue={one("entityId")} placeholder="Paste an ID" autoComplete="off" />
          </Field>
          <div className="flex items-end gap-2">
            <Button type="submit" className="flex-1 lg:flex-none">
              Apply
            </Button>
            {filtered && (
              <Button asChild variant="secondary">
                <Link href="/audit">Clear</Link>
              </Button>
            )}
          </div>
        </form>
      </details>

      <Card>
        {result.rows.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title={filtered ? "No records for these filters." : "Nothing has been recorded yet."}
            action={
              filtered ? (
                <Button asChild variant="secondary">
                  <Link href="/audit">Clear filters</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <AuditList rows={result.rows} />
        )}
      </Card>

      {result.total > 0 && (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-2">
          <p className="tnum text-sm text-fg-muted">
            {firstShown}–{lastShown} of {result.total.toLocaleString("en-IN")}
          </p>
          <div className="flex gap-2">
            {result.page > 1 ? (
              <Button asChild variant="secondary" size="sm" className="h-11 lg:h-9">
                <Link href={pageHref(result.page - 1)} aria-label="Newer entries">
                  <ChevronLeft aria-hidden /> Newer
                </Link>
              </Button>
            ) : null}
            {result.page < result.pages ? (
              <Button asChild variant="secondary" size="sm" className="h-11 lg:h-9">
                <Link href={pageHref(result.page + 1)} aria-label="Older entries">
                  Older <ChevronRight aria-hidden />
                </Link>
              </Button>
            ) : null}
          </div>
        </nav>
      )}
    </div>
  );
}
