import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft, CalendarClock, History, ShieldCheck, ShieldOff } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { PageHeader, DetailItem } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Avatar } from "@/components/ui/avatar";
import { AssetStatusPill, CategoryBadge, ConditionText } from "@/components/assets/bits";
import { AssetActionBar } from "@/components/assets/client";
import { AssignmentList, Timeline, heldFor } from "@/components/assets/views";
import { getAsset, assetFormOptions } from "@/lib/services/assets/register";
import { canViewRegister, fmtDate, fmtPaise, todayIST } from "@/lib/services/assets/common";
import { cn } from "@/lib/utils";

export const metadata = { title: "Asset" };

function warrantyLine(end: string | null) {
  if (!end) return { text: "Not recorded", tone: "muted" as const };
  const today = todayIST();
  const days = Math.round((new Date(end).getTime() - new Date(today).getTime()) / 86_400_000);
  if (days < 0) return { text: `Ended ${fmtDate(end)}`, tone: "muted" as const };
  if (days <= 30) return { text: `Ends ${fmtDate(end)} (in ${days} day${days === 1 ? "" : "s"})`, tone: "warning" as const };
  return { text: `Until ${fmtDate(end)}`, tone: "ok" as const };
}

export default async function AssetPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireRoute("/assets");
  const { id } = await params;
  const res = await getAsset(ctx, id);
  if (!res.ok) {
    if (res.status === 404) notFound();
    forbidden();
  }
  const a = res.data;
  const register = canViewRegister(ctx);
  const opts = a.canManage ? await assetFormOptions(ctx) : null;
  const open = a.assignments.find((x) => !x.returnedAt);
  const w = warrantyLine(a.warrantyEnd);
  const overdue = a.expectedReturn && a.expectedReturn < todayIST();
  const back = register ? { href: "/assets", label: "Register" } : a.holder?.id === ctx.actor.employeeId ? { href: "/assets", label: "My assets" } : { href: "/assets/team", label: "My team" };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={
          <Link href={back.href} className="mb-2 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg">
            <ArrowLeft className="size-4" /> {back.label}
          </Link>
        }
        title={a.name}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-mono">{a.tag}</span> · {a.category.name} <AssetStatusPill status={a.status} />
          </span>
        }
        actions={a.canManage && opts?.ok ? (
          <AssetActionBar
            asset={{ id: a.id, tag: a.tag, status: a.status, condition: a.condition, holderName: a.holder?.name ?? null, issuedCondition: open?.conditionAtIssue ?? null }}
            branches={opts.data.branches}
          />
        ) : undefined}
      />

      {/* Who has it now */}
      <Card className="overflow-hidden">
        <div className={cn("flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5", a.status === "ISSUED" ? "bg-primary-soft/40" : "")}>
          <CategoryBadge icon={a.category.icon} size={56} tone={a.status === "RETIRED" ? "muted" : "primary"} />
          <div className="min-w-0 flex-1">
            {a.status === "ISSUED" && a.holder ? (
              <>
                <p className="text-xs text-fg-muted">With</p>
                <Link href={`/assets/people/${a.holder.id}`} className="flex items-center gap-2 text-[17px] font-semibold hover:text-primary">
                  <Avatar name={a.holder.name} size={28} /> {a.holder.name}
                </Link>
                <p className="mt-1 text-sm text-fg-muted">
                  {[a.holder.designation, a.issuedAt ? `since ${fmtDate(a.issuedAt)} (${heldFor(a.issuedAt)})` : null].filter(Boolean).join(" · ")}
                </p>
              </>
            ) : a.status === "RETIRED" ? (
              <>
                <p className="text-[17px] font-semibold">Retired {a.retiredAt ? `on ${fmtDate(a.retiredAt)}` : ""}</p>
                <p className="mt-1 text-sm text-fg-muted">{a.retiredReason ?? "No reason recorded."} Its history stays below.</p>
              </>
            ) : (
              <>
                <p className="text-[17px] font-semibold">
                  {a.status === "IN_STOCK" ? "In stock" : a.status === "IN_REPAIR" ? "In repair" : "Lost"}
                  {a.branch ? ` at ${a.branch.name}` : ""}
                </p>
                <p className="mt-1 text-sm text-fg-muted">
                  {a.status === "IN_STOCK" ? (a.locationNote ? `${a.locationNote}. Ready to issue.` : "Ready to issue.") : a.status === "IN_REPAIR" ? "Can't be issued until it's back from repair." : "Mark it found if it turns up, or retire it to write it off."}
                </p>
              </>
            )}
          </div>
          {a.expectedReturn && a.status === "ISSUED" && (
            <span className={cn("inline-flex items-center gap-1.5 self-start rounded-full px-3 py-1 text-xs font-medium sm:self-center", overdue ? "bg-danger-soft text-danger" : "bg-surface text-fg-muted")}>
              <CalendarClock className="size-3.5" aria-hidden /> {overdue ? "Overdue since" : "Due back"} {fmtDate(a.expectedReturn)}
            </span>
          )}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader title="Details" />
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4 p-4 text-sm">
            <DetailItem label="Make" value={a.make} />
            <DetailItem label="Model" value={a.model} />
            <DetailItem label="Serial number" value={a.serialNumber ? <span className="font-mono text-[13px] break-all">{a.serialNumber}</span> : null} className="col-span-2" />
            <DetailItem label="Condition" value={<ConditionText condition={a.condition} />} />
            <DetailItem label="Location" value={a.branch?.name} />
            {a.locationNote && <DetailItem label="Spot" value={a.locationNote} className="col-span-2" />}
            {register && <DetailItem label="Purchased" value={a.purchaseDate ? fmtDate(a.purchaseDate) : null} />}
            {register && <DetailItem label="Cost" value={<span className="tnum">{fmtPaise(a.purchaseCostPaise)}</span>} />}
            <DetailItem
              label="Warranty"
              className="col-span-2"
              value={
                <span className={cn("inline-flex items-center gap-1.5", w.tone === "warning" ? "text-warning" : w.tone === "muted" ? "text-fg-muted" : "")}>
                  {w.tone === "ok" ? <ShieldCheck className="size-4 text-success" aria-hidden /> : <ShieldOff className="size-4" aria-hidden />} {w.text}
                </span>
              }
            />
            {a.notes && <DetailItem label="Notes" value={<span className="whitespace-pre-line">{a.notes}</span>} className="col-span-2" />}
          </dl>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader title="History" description={`${a.events.length} ${a.events.length === 1 ? "entry" : "entries"}, newest first`} action={<History className="size-4 text-fg-muted" aria-hidden />} />
          <Timeline events={a.events} />
        </Card>
      </div>

      <Card>
        <CardHeader title="Who had it" description={a.assignments.length ? `Issued ${a.assignments.length} ${a.assignments.length === 1 ? "time" : "times"}` : undefined} />
        <div className="mt-2">
          <AssignmentList rows={a.assignments} by="asset" />
        </div>
      </Card>
    </div>
  );
}
