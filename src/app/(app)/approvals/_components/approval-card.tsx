"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, CircleDashed, Clock, Forward, MapPin, Minus, X } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { Field, Textarea } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import type {
  ApprovalCard as Card_,
  ApprovalStepView,
} from "@/lib/services/approvals";
import { decideApprovalAction } from "../actions";
import { StepInActions } from "./step-in";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "10 Dec 2026, 9:42 AM" in IST. */
export function istDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600_000);
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

function distanceText(m: number) {
  if (m < 1000) return `${m} m`;
  const km = m / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km).toLocaleString("en-IN")} km`;
}

const STATUS_PILL: Record<
  string,
  { tone: "warning" | "success" | "danger" | "neutral"; label: string }
> = {
  PENDING: { tone: "warning", label: "Waiting" },
  APPROVED: { tone: "success", label: "Approved" },
  AUTO_APPROVED: { tone: "success", label: "Auto-approved" },
  REJECTED: { tone: "danger", label: "Rejected" },
  WITHDRAWN: { tone: "neutral", label: "Withdrawn" },
  CANCELLED: { tone: "neutral", label: "Cancelled" },
};

const QUICK_REASONS = [
  "Not on approved work",
  "No visit planned for this place",
  "Please punch at the site",
  "Location doesn't match the reason",
];

export function ApprovalCard({ card }: { card: Card_ }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [comment, setComment] = React.useState("");
  const [error, setError] = React.useState<string | undefined>();
  const pill = STATUS_PILL[card.status] ?? STATUS_PILL.PENDING;

  const decide = (decision: "APPROVE" | "REJECT", note?: string) =>
    start(async () => {
      try {
        const r = await decideApprovalAction({
          requestId: card.id,
          decision,
          comment: note,
        });
        if (r.ok) {
          toast.success(r.message ?? "Saved.");
          setRejectOpen(false);
          setComment("");
          router.refresh();
        } else {
          setError(r.fieldErrors?.comment?.[0]);
          toast.error(r.error);
          if (r.status === 409) router.refresh();
        }
      } catch {
        toast.error("Couldn't save. Check your connection and try again.");
      }
    });

  const parallel =
    card.steps.filter((s) => s.order === card.currentStepOrder).length > 1;

  return (
    <Card className="flex flex-col">
      <div className="flex items-start gap-3 p-4 pb-3">
        {card.requester ? (
          <Avatar
            name={card.requester.name}
            src={card.requester.photoUrl}
            size={44}
          />
        ) : (
          <Avatar name="?" size={44} />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {card.requester ? (
              <Link
                href={`/people/${card.requester.id}`}
                className="truncate font-semibold hover:text-primary"
              >
                {card.requester.name}
              </Link>
            ) : (
              <span className="font-semibold">Unknown person</span>
            )}
            <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
          </div>
          <div className="truncate text-xs text-fg-muted">
            {[card.requester?.designation, card.requester?.department]
              .filter(Boolean)
              .join(" · ") || "—"}
          </div>
          <div className="mt-1 text-sm font-medium">{card.title}</div>
        </div>
      </div>

      <dl className="grid grid-cols-1 gap-2 px-4 text-sm sm:grid-cols-2">
        {card.when && <Line icon={Clock} label="When" value={card.when} />}
        {card.where && <Line icon={MapPin} label="Where" value={card.where} />}
        {card.reason && (
          <Line
            label="Reason"
            value={`“${card.reason}”`}
            className="sm:col-span-2"
          />
        )}
      </dl>

      {card.location && (
        <div className="mx-4 mt-3 flex gap-3 rounded-[10px] border border-border bg-app/60 px-3 py-2.5 text-sm">
          {card.location.selfieUrl && (
            <a
              href={card.location.selfieUrl}
              target="_blank"
              rel="noreferrer"
              className="shrink-0"
              title="Open the selfie"
            >
              {/* Plain img: the route checks the session cookie. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={card.location.selfieUrl}
                alt="Selfie taken with this punch"
                className="size-16 rounded-[10px] object-cover"
              />
            </a>
          )}
          <div className="min-w-0 flex-1">
            {card.location.nearest ? (
              <p>
                <span className="font-medium">
                  {distanceText(card.location.nearest.distanceM)}
                </span>{" "}
                from the nearest allowed location,{" "}
                <span className="font-medium">
                  {card.location.nearest.name}
                </span>{" "}
                <span className="text-fg-muted">
                  (allowed within {card.location.nearest.radiusM} m)
                </span>
              </p>
            ) : (
              <p className="text-fg-muted">
                No punch locations are assigned to them and their branch has no
                geofence.
              </p>
            )}
            <p className="mt-1 text-xs text-fg-muted">
              Punched at {card.location.lat.toFixed(4)}° N,{" "}
              {card.location.lng.toFixed(4)}° E
              {card.location.accuracyM != null &&
                ` · GPS accurate to about ${card.location.accuracyM} m`}{" "}
              ·{" "}
              <a
                href={`https://www.google.com/maps?q=${card.location.lat},${card.location.lng}`}
                target="_blank"
                rel="noreferrer noopener"
                className="font-medium text-primary hover:underline"
              >
                Open in Maps
              </a>
            </p>
            {card.location.mockLocation && (
              <StatusPill tone="danger" className="mt-2">
                Phone reported a fake (mock) location
              </StatusPill>
            )}
          </div>
        </div>
      )}

      <div className="mt-3 px-4">
        <ChainLine
          steps={card.steps}
          current={card.currentStepOrder}
          status={card.status}
        />
        {parallel && card.status === "PENDING" && (
          <p className="mt-1 text-xs text-fg-muted">
            {card.mode === "BOTH"
              ? "Both approvers must approve."
              : "Either approver can decide; the first decision counts."}
          </p>
        )}
        <p className="mt-1 text-xs text-fg-muted">
          Asked on {istDateTime(card.createdAt)}
        </p>
        {card.myDecision?.comment && (
          <p className="mt-1 text-xs text-fg-muted">
            Your note: “{card.myDecision.comment}”
          </p>
        )}
      </div>

      {card.canDecide ? (
        <div className="mt-auto grid grid-cols-2 gap-2 p-4">
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => setRejectOpen(true)}
          >
            <X /> Reject
          </Button>
          <Button disabled={pending} onClick={() => decide("APPROVE")}>
            <Check /> {pending ? "Saving…" : "Approve"}
          </Button>
        </div>
      ) : card.canStepIn || card.canPassOn ? null : (
        <div className="pb-4" />
      )}
      <StepInActions card={card} />

      <Sheet open={rejectOpen} onOpenChange={setRejectOpen}>
        <SheetContent
          title="Reject this request?"
          description={`${card.requester?.name ?? "They"} will see your reason.`}
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={() => setRejectOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                disabled={pending}
                onClick={() => decide("REJECT", comment)}
              >
                {pending ? "Saving…" : "Reject"}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-2">
              {QUICK_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setComment(r);
                    setError(undefined);
                  }}
                  className={cn(
                    "min-h-11 rounded-full border px-3 text-sm",
                    comment === r
                      ? "border-primary bg-primary-soft text-primary"
                      : "border-border hover:bg-subtle",
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
            <Field
              label="Reason"
              htmlFor={`reject-${card.id}`}
              required
              error={error}
              hint="Required. Keep it short and clear."
            >
              <Textarea
                id={`reject-${card.id}`}
                value={comment}
                maxLength={500}
                aria-invalid={!!error}
                onChange={(e) => {
                  setComment(e.target.value);
                  setError(undefined);
                }}
              />
            </Field>
          </div>
        </SheetContent>
      </Sheet>
    </Card>
  );
}

function Line({
  icon: Icon,
  label,
  value,
  className,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 items-start gap-2", className)}>
      {Icon ? (
        <Icon className="mt-0.5 size-4 shrink-0 text-fg-muted" aria-hidden />
      ) : (
        <span className="w-4 shrink-0" />
      )}
      <div className="min-w-0">
        <dt className="sr-only">{label}</dt>
        <dd className="break-words">{value}</dd>
      </div>
    </div>
  );
}

const STEP_ICON: Record<string, React.ReactNode> = {
  APPROVED: <Check className="size-3.5 text-success" aria-hidden />,
  REJECTED: <X className="size-3.5 text-danger" aria-hidden />,
  SKIPPED: <Minus className="size-3.5 text-fg-muted" aria-hidden />,
  WAITING: <CircleDashed className="size-3.5 text-warning" aria-hidden />,
  ESCALATED: <Forward className="size-3.5 text-fg-muted" aria-hidden />,
  REASSIGNED: <Forward className="size-3.5 text-fg-muted" aria-hidden />,
};
const STEP_WORD: Record<string, string> = {
  APPROVED: "approved",
  REJECTED: "rejected",
  SKIPPED: "not needed",
  WAITING: "waiting",
  ESCALATED: "passed on (no decision in time)",
  REASSIGNED: "passed on",
};

/** "Sunil Patil ✓ approved · Priya Nair – not needed" (ui-guide §8 chain visible). */
function ChainLine({
  steps,
  current,
  status,
}: {
  steps: ApprovalStepView[];
  current: number;
  status: string;
}) {
  const orders = [...new Set(steps.map((s) => s.order))].sort((a, b) => a - b);
  return (
    <ol className="flex flex-col gap-1 text-xs">
      {orders.map((o) => (
        <li key={o} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {orders.length > 1 && (
            <span
              className={cn(
                "font-medium",
                o === current && status === "PENDING"
                  ? "text-fg"
                  : "text-fg-muted",
              )}
            >
              Step {o} of {orders.length}
            </span>
          )}
          {steps
            .filter((s) => s.order === o)
            .map((s) => (
              <span
                key={s.id}
                className="inline-flex items-center gap-1"
                title={s.comment ?? undefined}
              >
                {STEP_ICON[s.status] ?? null}
                <span className={cn(s.isMe && "font-medium")}>
                  {s.isMe ? "You" : s.approverName}
                </span>
                <span className="text-fg-muted">
                  {STEP_WORD[s.status] ?? s.status.toLowerCase()}
                  {s.decidedAt && s.status !== "SKIPPED"
                    ? ` · ${istDateTime(s.decidedAt)}`
                    : ""}
                </span>
              </span>
            ))}
        </li>
      ))}
    </ol>
  );
}
