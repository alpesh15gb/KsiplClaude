// Task timeline (spec §7.3 "Audit"): TaskStatusHistory rows as plain-English
// lines. `historyLines` runs on the server; `TaskHistory` renders the result.
// No hooks, so it works in server and client components.
import * as React from "react";
import { STATUS_LABEL, type TaskStatusKey } from "@/lib/services/tasks/core";
import { cn } from "@/lib/utils";
import { formatDateTime, relativeDateTime } from "./task-model";

type HistoryRow = {
  id: string;
  event: string;
  fromStatus: string | null;
  toStatus: string | null;
  fromAssigneeId: string | null;
  toAssigneeId: string | null;
  fromDueAt: Date | null;
  toDueAt: Date | null;
  reason: string | null;
  actorEmployeeId: string | null;
  at: Date;
  clientAt: Date | null;
};

export type HistoryLine = { id: string; text: string; at: string; tone: "neutral" | "success" | "warning" | "danger" | "info" | "primary"; synced: string | null };

const st = (s: string | null) => (s ? (STATUS_LABEL[s as TaskStatusKey] ?? s) : "");

/** Builds the timeline lines. `name(id)` resolves people; `viewerId` turns them into "You". */
export function historyLines(rows: HistoryRow[], opts: { name: (id: string | null) => string | null; viewerId: string | null; assigneeId: string }): HistoryLine[] {
  const who = (id: string | null) => {
    if (!id) return null;
    if (id === opts.viewerId) return "You";
    return opts.name(id) ?? "Someone";
  };
  const obj = (id: string | null) => (id === opts.viewerId ? "you" : (opts.name(id) ?? "someone"));
  const due = (d: Date | null) => (d ? formatDateTime(d, false) : "no date");
  const why = (r: string | null) => (r ? `: ${r}` : "");

  return rows.map((h) => {
    const actor = who(h.actorEmployeeId);
    const subject = actor ?? "The system";
    let text = "";
    let tone: HistoryLine["tone"] = "neutral";
    switch (h.event) {
      case "CREATED":
        if (!h.actorEmployeeId) text = `Created by the repeating schedule for ${obj(h.toAssigneeId)}`;
        else if (h.toAssigneeId === h.actorEmployeeId) text = `${subject} added this task`;
        else text = `${subject} assigned it to ${obj(h.toAssigneeId)}`;
        if (h.toDueAt) text += `, due ${due(h.toDueAt)}`;
        tone = "primary";
        break;
      case "STATUS_CHANGED": {
        const assigneeActed = h.actorEmployeeId === opts.assigneeId;
        if (h.toStatus === "DONE") {
          text = `${subject} marked it done`;
          tone = "success";
        } else if (h.toStatus === "BLOCKED") {
          text = `${subject} marked it blocked${why(h.reason)}`;
          tone = "warning";
          break;
        } else if (h.fromStatus === "BLOCKED" && h.toStatus === "IN_PROGRESS" && !assigneeActed) {
          text = `${subject} resolved the block`;
          tone = "info";
        } else if (h.fromStatus === "DONE") {
          text = `${subject} undid Done, back to ${st(h.toStatus)}`;
        } else if (h.toStatus === "IN_PROGRESS" && h.fromStatus === "TODO") {
          text = h.reason === "Checklist started" ? `${subject} started it by ticking the checklist` : `${subject} started it`;
          tone = "info";
          break;
        } else {
          text = `${subject} moved it from ${st(h.fromStatus)} to ${st(h.toStatus)}`;
        }
        if (h.reason) text += `. Note: ${h.reason}`;
        break;
      }
      case "REASSIGNED":
        text = `${subject} reassigned it from ${obj(h.fromAssigneeId)} to ${obj(h.toAssigneeId)}${why(h.reason)}`;
        tone = "info";
        break;
      case "DUE_CHANGED":
        text = `${subject} changed the due date from ${due(h.fromDueAt)} to ${due(h.toDueAt)}`;
        break;
      case "CARRIED_FORWARD":
        text = `${subject} carried it forward to ${due(h.toDueAt)}`;
        break;
      case "EDITED": {
        const r = h.reason ? h.reason.charAt(0).toLowerCase() + h.reason.slice(1) : "edited the details";
        text = `${subject} ${r}`;
        break;
      }
      case "VERIFIED":
        text = `${subject} checked and verified it`;
        tone = "success";
        break;
      case "REOPENED":
        text = `${subject} reopened it${why(h.reason)}`;
        if (h.toDueAt && h.fromDueAt?.getTime() !== h.toDueAt.getTime()) text += `. New due ${due(h.toDueAt)}`;
        tone = "warning";
        break;
      case "CANCELLED":
        text = `${subject} cancelled it${why(h.reason)}`;
        tone = "danger";
        break;
      case "RESTORED":
        text = `${subject} restored it to ${st(h.toStatus)}`;
        tone = "info";
        break;
      case "PROPOSAL_APPROVED":
        text = `${subject} approved the proposal${h.toDueAt ? `, due ${due(h.toDueAt)}` : ""}`;
        tone = "success";
        break;
      case "PROPOSAL_REJECTED":
        text = `${subject} declined the proposal${why(h.reason)}`;
        tone = "danger";
        break;
      default:
        text = `${subject} updated it`;
    }
    let synced: string | null = null;
    if (h.clientAt) {
      const gap = h.at.getTime() - h.clientAt.getTime();
      if (gap > 15 * 60_000) {
        const hrs = Math.round(gap / 3600_000);
        synced = hrs >= 1 ? `Synced ${hrs}h later` : `Synced ${Math.round(gap / 60_000)}m later`;
      }
    }
    return { id: h.id, text, at: h.at.toISOString(), tone, synced };
  });
}

const DOT: Record<HistoryLine["tone"], string> = {
  neutral: "bg-muted",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  primary: "bg-primary",
};

export function TaskHistory({ lines, nowIso, className }: { lines: HistoryLine[]; nowIso: string; className?: string }) {
  if (!lines.length) return <p className="text-sm text-fg-muted">No changes yet.</p>;
  const ordered = [...lines].reverse();
  return (
    <ol className={cn("relative flex flex-col gap-4", className)}>
      <span aria-hidden className="absolute top-2 bottom-2 left-[5px] w-px bg-border" />
      {ordered.map((l) => (
        <li key={l.id} className="relative flex gap-3 pl-0">
          <span aria-hidden className={cn("relative mt-1.5 size-[11px] shrink-0 rounded-full ring-4 ring-surface", DOT[l.tone])} />
          <div className="min-w-0 text-sm">
            <p className="break-words">{l.text}</p>
            <p className="mt-0.5 text-xs text-fg-muted tnum" title={formatDateTime(l.at)}>
              {relativeDateTime(l.at, nowIso)}
              {l.synced && <span> · {l.synced}</span>}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
