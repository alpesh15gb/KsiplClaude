"use client";
import { SelfieThumb } from "@/components/attendance/selfie-thumb";
// Day detail for one person (ui-guide §7.1 day sheet, opened from a muster cell): status, shift, punches with
// their machine, requests, and "Mark / fix" when the viewer may mark this day.
import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Fingerprint,
  Lock,
  PenLine,
  Smartphone,
  Wrench,
} from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/misc";
import { StatusPill as Tone } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  StatusPill,
  fmtDate,
  fmtMinutes,
  fmtTime,
  statusMeta,
} from "@/components/attendance/status";
import type { DayDetail } from "@/lib/services/attendance/views";
import { teamDayDetailAction } from "@/app/(app)/team/attendance/actions";
import { MarkForm } from "./mark-form";

export type DayTarget = { employeeId: string; name: string; date: string };

const REQ_TONE: Record<string, "warning" | "success" | "danger" | "neutral"> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  WITHDRAWN: "neutral",
  CANCELLED: "neutral",
};
const REQ_WORD: Record<string, string> = {
  PENDING: "Waiting",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
  CANCELLED: "Cancelled",
};

export function DaySheet({
  target,
  onClose,
  reasons,
  kindLabels,
}: {
  target: DayTarget | null;
  onClose: () => void;
  reasons: readonly string[];
  kindLabels: Record<string, string>;
}) {
  const [loaded, setLoaded] = React.useState<{
    key: string;
    detail: DayDetail | null;
    error: string | null;
  }>({ key: "", detail: null, error: null });
  const [marking, setMarking] = React.useState(false);
  const [nonce, setNonce] = React.useState(0);

  const key = target ? `${target.employeeId}|${target.date}|${nonce}` : "";
  React.useEffect(() => {
    if (!target) return;
    let live = true;
    teamDayDetailAction({ employeeId: target.employeeId, date: target.date })
      .then((r) => {
        if (live)
          setLoaded(
            r.ok
              ? { key, detail: r.data, error: null }
              : { key, detail: null, error: r.error },
          );
      })
      .catch(() => {
        if (live)
          setLoaded({
            key,
            detail: null,
            error:
              "Couldn't load this day. Check your connection and try again.",
          });
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = loaded.key === key;
  const detail = current ? loaded.detail : null;
  const error = current ? loaded.error : null;

  const close = (open: boolean) => {
    if (open) return;
    setMarking(false);
    onClose();
  };

  const day = detail?.day;
  const meta = statusMeta(day?.status);

  return (
    <Sheet open={!!target} onOpenChange={close}>
      {target && (
        <SheetContent
          title={marking ? "Mark or fix this day" : target.name}
          description={fmtDate(target.date, { weekday: true })}
        >
          {marking && detail ? (
            <div className="flex flex-col gap-4">
              <button
                type="button"
                onClick={() => setMarking(false)}
                className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-primary hover:underline"
              >
                <ArrowLeft className="size-4" aria-hidden /> Back to the day
              </button>
              <MarkForm
                target={{
                  employeeId: target.employeeId,
                  name: target.name,
                  date: target.date,
                  shift: day?.shift ?? null,
                }}
                reasons={reasons}
                initialMode={
                  detail.punches.some((p) => p.counted) ||
                  !day?.status ||
                  day.status === "MISSED_PUNCH" ||
                  day.status === "ABSENT"
                    ? "FIX_PUNCH"
                    : "MARK_STATUS"
                }
                onCancel={() => setMarking(false)}
                onDone={() => {
                  setMarking(false);
                  setNonce((n) => n + 1);
                }}
              />
            </div>
          ) : error ? (
            <div
              className="flex items-start gap-2 rounded-[10px] border border-danger/30 bg-danger-soft p-3 text-sm text-danger"
              role="alert"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />{" "}
              {error}
            </div>
          ) : !detail || !day ? (
            <div className="flex flex-col gap-3" aria-busy>
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {/* Who + status */}
              <div className="flex items-center gap-3">
                <Avatar
                  name={detail.employee.fullName}
                  src={detail.employee.photoUrl}
                  size={44}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">
                    {detail.employee.fullName}
                  </div>
                  <div className="truncate text-xs text-fg-muted">
                    {detail.employee.code}
                    {detail.employee.designation
                      ? ` · ${detail.employee.designation}`
                      : ""}
                    {detail.employee.branch
                      ? ` · ${detail.employee.branch}`
                      : ""}
                  </div>
                </div>
                <StatusPill
                  status={day.status}
                  code={day.leaveCode}
                  late={day.isLate}
                  pending={!!day.pending}
                />
              </div>

              <div className="rounded-[12px] border border-border bg-subtle/60 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="text-base font-semibold">
                    {meta ? meta.label : "Not worked out yet"}
                    {day.isLate && day.lateMinutes > 0 && (
                      <span className="font-normal text-warning">
                        {" "}
                        · late by {fmtMinutes(day.lateMinutes)}
                      </span>
                    )}
                    {day.isEarlyOut && day.earlyMinutes > 0 && (
                      <span className="font-normal text-warning">
                        {" "}
                        · left {fmtMinutes(day.earlyMinutes)} early
                      </span>
                    )}
                  </div>
                  {day.shift && (
                    <div className="text-xs text-fg-muted tnum">
                      {day.shift.name} · {fmtTime(day.shift.start)} –{" "}
                      {fmtTime(day.shift.end)}
                    </div>
                  )}
                </div>
                {day.holidayName && (
                  <div className="mt-1 text-sm text-fg-muted">
                    {day.holidayName}
                  </div>
                )}
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                  <Stat
                    label="First in"
                    value={day.firstIn ? fmtTime(day.firstIn) : "—"}
                  />
                  <Stat
                    label="Last out"
                    value={
                      day.lastOut
                        ? fmtTime(day.lastOut)
                        : day.isInProgress
                          ? "Still in"
                          : "—"
                    }
                  />
                  <Stat
                    label="Effective"
                    value={fmtMinutes(day.effectiveMinutes)}
                  />
                  <Stat label="Gross" value={fmtMinutes(day.grossMinutes)} />
                  {day.otMinutes > 0 && (
                    <Stat label="Overtime" value={fmtMinutes(day.otMinutes)} />
                  )}
                  <Stat label="Payable" value={`${day.payable} day`} />
                </dl>
                {day.isRegularised && (
                  <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-fg-muted">
                    <Wrench className="size-3.5" aria-hidden /> Corrected by an
                    approved fix
                  </p>
                )}
              </div>

              {/* Punches */}
              <section>
                <h3 className="mb-2 text-[13px] font-medium text-fg-muted">
                  Punches
                </h3>
                {detail.punches.length === 0 ? (
                  <p className="rounded-[10px] border border-dashed border-border px-3 py-4 text-center text-sm text-fg-muted">
                    No punches on this day.
                  </p>
                ) : (
                  <ol className="divide-y divide-border rounded-[10px] border border-border">
                    {detail.punches.map((p) => {
                      const Icon =
                        p.source === "MOBILE"
                          ? Smartphone
                          : p.source === "MANUAL"
                            ? PenLine
                            : Fingerprint;
                      const dir = (p.direction ?? "").toUpperCase();
                      return (
                        <li
                          key={p.id}
                          className={cn(
                            "flex items-center gap-3 px-3 py-2.5 text-sm",
                            !p.counted && "text-fg-muted",
                          )}
                        >
                          <span
                            className={cn(
                              "w-16 shrink-0 font-semibold tnum",
                              !p.counted &&
                                "line-through decoration-fg-muted/60",
                            )}
                          >
                            {fmtTime(p.at)}
                          </span>
                          <span
                            className={cn(
                              "w-9 shrink-0 text-xs font-semibold",
                              dir === "IN"
                                ? "text-success"
                                : dir === "OUT"
                                  ? "text-info"
                                  : "text-fg-muted",
                            )}
                          >
                            {dir || "—"}
                          </span>
                          <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
                            <Icon
                              className="size-3.5 shrink-0 text-fg-muted"
                              aria-hidden
                            />
                            <span className="truncate">
                              {p.where ?? "Machine"}
                            </span>
                          </span>
                          {p.note && (
                            <Tone
                              tone={
                                p.note === "Waiting for approval"
                                  ? "warning"
                                  : p.counted
                                    ? "success"
                                    : "neutral"
                              }
                              className="shrink-0"
                            >
                              {p.note}
                            </Tone>
                          )}
                          {p.selfieUrl && <SelfieThumb url={p.selfieUrl} when={fmtTime(p.at)} />}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>

              {/* Requests */}
              {detail.requests.length > 0 && (
                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-fg-muted">
                    Fixes and requests
                  </h3>
                  <ul className="flex flex-col gap-2">
                    {detail.requests.map((r) => (
                      <li
                        key={r.id}
                        className={cn(
                          "rounded-[10px] border px-3 py-2.5 text-sm",
                          r.status === "PENDING"
                            ? "border-dashed border-warning/60"
                            : "border-border",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">
                            {kindLabels[r.kind] ?? r.kind}
                          </span>
                          <Tone tone={REQ_TONE[r.status] ?? "neutral"}>
                            {REQ_WORD[r.status] ?? r.status}
                          </Tone>
                        </div>
                        <div className="mt-0.5 text-xs text-fg-muted tnum">
                          {[
                            r.inTime && `In ${fmtTime(r.inTime)}`,
                            r.outTime && `Out ${fmtTime(r.outTime)}`,
                            r.reason,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                        {r.decisionComment && (
                          <div className="mt-0.5 text-xs text-fg-muted">
                            “{r.decisionComment}”
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                  {detail.requests.some((r) => r.status === "PENDING") && (
                    <Link
                      href="/approvals"
                      className="mt-2 inline-block text-sm font-medium text-primary hover:underline"
                    >
                      Review in Approvals
                    </Link>
                  )}
                </section>
              )}

              {/* Action */}
              {detail.canMark ? (
                <div className="sticky bottom-0 -mx-4 -mb-4 border-t border-border bg-surface px-4 py-3 sm:-mx-6 sm:px-6">
                  <Button className="w-full" onClick={() => setMarking(true)}>
                    <PenLine /> Mark / fix this day
                  </Button>
                </div>
              ) : day.isLocked ? (
                <p className="inline-flex items-center gap-1.5 text-sm text-fg-muted">
                  <Lock className="size-4" aria-hidden /> This day is locked for
                  payroll. Ask HR to correct it.
                </p>
              ) : null}
            </div>
          )}
        </SheetContent>
      )}
    </Sheet>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="mt-0.5 font-medium tnum">{value}</dd>
    </div>
  );
}
