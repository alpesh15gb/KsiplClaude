// Server-rendered building blocks for the asset screens (no hooks).
import Link from "next/link";
import { ArrowDownToLine, ArrowUpFromLine, CalendarClock, ChevronRight, CircleCheck, ClipboardList, Laptop, PackagePlus, Pencil, Plus, Wrench, X } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { Avatar } from "@/components/ui/avatar";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { fmtDate, fmtDateTime, fmtPaise, todayIST } from "@/lib/services/assets/common";
import type { AssetAssignmentView, AssetEventView, AssetListItem, AssetRequestView, HeldAsset } from "@/shared/assets";
import { ASSET_REQUEST_REASON_LABEL } from "@/shared/assets";
import { AssetStatusDot, AssetStatusPill, CategoryBadge, ConditionText, RequestStatusPill } from "./bits";
import { WithdrawRequestButton } from "./client";

/** "since 14 Mar 2025 (1 yr 8 mo)" */
export function heldFor(iso: string): string {
  const days = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
  if (days < 1) return "today";
  if (days < 31) return `${days} day${days === 1 ? "" : "s"}`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"}`;
  const y = Math.floor(months / 12);
  const m = months % 12;
  return `${y} yr${y > 1 ? "s" : ""}${m ? ` ${m} mo` : ""}`;
}

// ─── Held assets ───────────────────────────────────────────────────────────

export function HeldAssetCard({ a, href, mine = true }: { a: HeldAsset; href?: string; mine?: boolean }) {
  const overdue = a.expectedReturn && a.expectedReturn < todayIST();
  const inner = (
    <>
      <div className="flex items-start gap-3">
        <CategoryBadge icon={a.category.icon} size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{a.name}</div>
          <div className="truncate text-xs text-fg-muted">
            <span className="font-mono">{a.tag}</span> · {a.category.name}
          </div>
        </div>
        {href && <ChevronRight className="mt-1 size-4 shrink-0 text-fg-muted" aria-hidden />}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
        <div>
          <dt className="text-xs text-fg-muted">{mine ? "With you since" : "Held since"}</dt>
          <dd>{fmtDate(a.issuedAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-fg-muted">Condition when issued</dt>
          <dd><ConditionText condition={a.conditionAtIssue} /></dd>
        </div>
        {a.serialNumber && (
          <div className="col-span-2 min-w-0">
            <dt className="text-xs text-fg-muted">Serial</dt>
            <dd className="truncate font-mono text-[13px]">{a.serialNumber}</dd>
          </div>
        )}
      </dl>
      {a.expectedReturn && (
        <p className={cn("mt-3 flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-xs", overdue ? "bg-danger-soft text-danger" : "bg-subtle text-fg-muted")}>
          <CalendarClock className="size-3.5" aria-hidden /> {overdue ? "Was due back" : "Due back"} {fmtDate(a.expectedReturn)}
        </p>
      )}
    </>
  );
  return href ? (
    <Link href={href} className="block rounded-[10px] border border-border bg-surface shadow-card p-4 transition hover:border-primary/40 hover:shadow-sm">{inner}</Link>
  ) : (
    <div className="rounded-[10px] border border-border bg-surface shadow-card p-4">{inner}</div>
  );
}

// ─── Requests ──────────────────────────────────────────────────────────────

export function RequestRow({ r, showName, actions }: { r: AssetRequestView; showName?: boolean; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-3">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {showName ? <Avatar name={r.employee.name} size={40} /> : <CategoryBadge icon={r.category.icon} size={40} />}
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{showName ? `${r.employee.name} · ${r.category.name}` : r.category.name}</div>
          <div className="line-clamp-2 text-xs text-fg-muted">
            {ASSET_REQUEST_REASON_LABEL[r.reasonKind]}: {r.reason}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
            <span>Asked {fmtDate(r.createdAt)}</span>
            {r.neededBy && <span>· Needed by {fmtDate(r.neededBy)}</span>}
            {r.waitingOn && r.status === "PENDING" && <span>· {r.waitingOn}</span>}
            {r.fulfilledAsset && (
              <span>
                · Got <span className="font-mono">{r.fulfilledAsset.tag}</span> on {fmtDate(r.fulfilledAt)}
              </span>
            )}
            {r.decisionComment && (r.status === "REJECTED" || r.status === "APPROVED") && <span>· “{r.decisionComment}”</span>}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 pl-[52px] sm:pl-0">
        <RequestStatusPill status={r.status} forHr={showName} />
        {actions}
      </div>
    </div>
  );
}

export function MyRequestsCard({ requests }: { requests: AssetRequestView[] }) {
  if (!requests.length) return null;
  return (
    <Card>
      <CardHeader title="Your requests" description={requests.some((r) => r.status === "PENDING" || r.status === "APPROVED") ? "Open ones first" : undefined} />
      <div className="mt-2 divide-y divide-border">
        {requests.map((r) => (
          <RequestRow key={r.id} r={r} actions={r.status === "PENDING" || r.status === "APPROVED" ? <WithdrawRequestButton id={r.id} /> : undefined} />
        ))}
      </div>
    </Card>
  );
}

// ─── My assets ─────────────────────────────────────────────────────────────

export function MyAssetsBody({ held, requests, assetLinks }: { held: HeldAsset[]; requests: AssetRequestView[]; assetLinks: boolean }) {
  const open = requests.filter((r) => r.status === "PENDING" || r.status === "APPROVED");
  const closed = requests.filter((r) => !open.includes(r)).slice(0, 6);
  return (
    <div className="flex flex-col gap-4">
      {held.length === 0 ? (
        <Card>
          <EmptyState
            icon={Laptop}
            title="No assets assigned to you."
            action={
              <Button asChild variant="secondary" size="sm">
                <Link href="/assets/request">Request an asset</Link>
              </Button>
            }
          />
        </Card>
      ) : (
        <section aria-label="Assets you hold" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {held.map((a) => (
            <HeldAssetCard key={a.assignmentId} a={a} href={assetLinks ? `/assets/${a.assetId}` : undefined} />
          ))}
        </section>
      )}
      <MyRequestsCard requests={[...open, ...closed]} />
      {held.length > 0 && (
        <p className="text-xs text-fg-muted">
          Something wrong with an asset, or lost one? Tell HR straight away; they record it here. When you leave, HR takes these back before your full and final settlement.
        </p>
      )}
    </div>
  );
}

// ─── Register ──────────────────────────────────────────────────────────────

function holderCell(a: AssetListItem) {
  if (a.holder)
    return (
      <div className="flex min-w-0 items-center gap-2">
        <Avatar name={a.holder.name} size={28} />
        <div className="min-w-0">
          <div className="truncate text-sm">{a.holder.name}</div>
          {a.issuedAt && <div className="truncate text-xs text-fg-muted">since {fmtDate(a.issuedAt)}</div>}
        </div>
      </div>
    );
  return <span className="text-sm text-fg-muted">{a.locationNote ?? "—"}</span>;
}

export function RegisterTable({ items }: { items: AssetListItem[] }) {
  return (
    <>
      {/* Phones: cards */}
      <ul className="divide-y divide-border lg:hidden">
        {items.map((a) => (
          <li key={a.id}>
            <Link href={`/assets/${a.id}`} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-subtle">
              <CategoryBadge icon={a.category.icon} size={40} tone={a.status === "RETIRED" ? "muted" : "primary"} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{a.name}</div>
                <div className="truncate text-xs text-fg-muted">
                  <span className="font-mono">{a.tag}</span>
                  {a.holder ? ` · ${a.holder.name}` : a.branch ? ` · ${a.branch.name}` : ""}
                </div>
              </div>
              <AssetStatusDot status={a.status} />
              <ChevronRight className="size-4 text-fg-muted" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      {/* Web: table */}
      <div className="hidden lg:block">
        <Table>
          <THead>
            <TR>
              <TH>Asset</TH>
              <TH>Status</TH>
              <TH>Held by / spot</TH>
              <TH>Location</TH>
              <TH>Condition</TH>
              <TH className="text-right">Cost</TH>
            </TR>
          </THead>
          <TBody>
            {items.map((a) => (
              <TR key={a.id} className="relative">
                <TD>
                  <Link href={`/assets/${a.id}`} className="flex items-center gap-3 after:absolute after:inset-0 hover:text-primary">
                    <CategoryBadge icon={a.category.icon} size={36} tone={a.status === "RETIRED" ? "muted" : "primary"} />
                    <div className="min-w-0">
                      <div className="max-w-[280px] truncate font-medium">{a.name}</div>
                      <div className="text-xs text-fg-muted">
                        <span className="font-mono">{a.tag}</span> · {a.category.name}
                      </div>
                    </div>
                  </Link>
                </TD>
                <TD><AssetStatusPill status={a.status} /></TD>
                <TD className="max-w-[220px]">{holderCell(a)}</TD>
                <TD className="text-sm text-fg-muted">{a.branch?.name ?? "—"}</TD>
                <TD className="text-sm"><ConditionText condition={a.condition} /></TD>
                <TD className="text-right text-sm tnum">{fmtPaise(a.purchaseCostPaise)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
    </>
  );
}

// ─── Timeline ──────────────────────────────────────────────────────────────

const EVENT_ICON = {
  ADDED: { icon: PackagePlus, cls: "bg-subtle text-fg-muted" },
  EDITED: { icon: Pencil, cls: "bg-subtle text-fg-muted" },
  ISSUED: { icon: ArrowUpFromLine, cls: "bg-primary-soft text-primary" },
  RETURNED: { icon: ArrowDownToLine, cls: "bg-success-soft text-success" },
  SENT_TO_REPAIR: { icon: Wrench, cls: "bg-warning-soft text-warning" },
  BACK_FROM_REPAIR: { icon: CircleCheck, cls: "bg-success-soft text-success" },
  MARKED_LOST: { icon: X, cls: "bg-danger-soft text-danger" },
  FOUND: { icon: CircleCheck, cls: "bg-success-soft text-success" },
  RETIRED: { icon: X, cls: "bg-subtle text-fg-muted" },
} as const;

export function Timeline({ events }: { events: AssetEventView[] }) {
  if (!events.length) return <EmptyState compact icon={ClipboardList} title="Nothing recorded yet." className="mx-4 mb-4" />;
  return (
    <ol className="relative px-4 pt-2 pb-4">
      {events.map((e, i) => {
        const { icon: Icon, cls } = EVENT_ICON[e.type];
        return (
          <li key={e.id} className="relative flex gap-3 pb-4 last:pb-0">
            {i < events.length - 1 && <span className="absolute top-9 bottom-0 left-[15px] w-px bg-border" aria-hidden />}
            <span className={cn("relative z-10 inline-flex size-8 shrink-0 items-center justify-center rounded-full", cls)}>
              <Icon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1 pt-1">
              <div className="text-sm font-medium">
                {e.employee ? (
                  <>
                    {e.title.replace(e.employee.name, "")}
                    <Link href={`/assets/people/${e.employee.id}`} className="text-primary hover:underline">{e.employee.name}</Link>
                  </>
                ) : (
                  e.title
                )}
              </div>
              <div className="text-xs text-fg-muted">
                {fmtDateTime(e.at)}
                {e.by ? ` · by ${e.by}` : ""}
              </div>
              {e.note && <p className="mt-1 rounded-[6px] bg-subtle px-2.5 py-1.5 text-sm text-fg">{e.note}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** "Who had it, when": one row per stretch, newest first. */
export function AssignmentList({ rows, by }: { rows: AssetAssignmentView[]; by: "asset" | "person" }) {
  if (!rows.length)
    return <EmptyState icon={ClipboardList} title={by === "asset" ? "Nobody has held this asset yet." : "No assets issued yet."} className="py-8" />;
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {by === "asset" ? <Avatar name={r.employee.name} size={36} /> : null}
            <div className="min-w-0">
              {by === "asset" ? (
                <Link href={`/assets/people/${r.employee.id}`} className="truncate font-medium hover:text-primary">{r.employee.name}</Link>
              ) : (
                <Link href={`/assets/${r.asset.id}`} className="block truncate font-medium hover:text-primary">
                  {r.asset.name} <span className="font-mono text-xs font-normal text-fg-muted">{r.asset.tag}</span>
                </Link>
              )}
              <div className="text-xs text-fg-muted">
                {fmtDate(r.issuedAt)} → {r.returnedAt ? fmtDate(r.returnedAt) : <span className="font-medium text-primary">now</span>}
                {" · "}
                {heldFor(r.issuedAt)}
                {r.returnedAt ? "" : " so far"}
              </div>
            </div>
          </div>
          <div className="pl-12 text-xs text-fg-muted sm:pl-0 sm:text-right">
            <div>
              Out: <ConditionText condition={r.conditionAtIssue} />
              {r.returnedAt && (
                <>
                  {" · "}Back: {r.conditionAtReturn ? <ConditionText condition={r.conditionAtReturn} /> : <span className="font-medium text-danger">Lost</span>}
                </>
              )}
            </div>
            {(r.returnNote || r.issueNote) && <div className="max-w-xs truncate sm:ml-auto">“{r.returnNote ?? r.issueNote}”</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function AddAssetButton() {
  return (
    <Button asChild>
      <Link href="/assets/new"><Plus /> Add asset</Link>
    </Button>
  );
}

