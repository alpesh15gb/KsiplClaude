"use client";

// Updates thread on a task (spec §7.3 "Comments", §7.5 F): notes from the
// people on the task, with @mentions of anyone who can see it. Block, proof
// and reopen notes from status changes show inline with a small label.
import * as React from "react";
import { AtSign, Loader2, MessageSquare, Send } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { StatusPill } from "@/components/ui/badge";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { addCommentAction } from "@/app/(app)/tasks/actions";
import { SectionTitle } from "./task-ui";
import { formatDateTime, relativeDateTime, type PersonVM } from "./task-model";

export type CommentVM = {
  id: string;
  author: PersonVM | null;
  mine: boolean;
  kind: "COMMENT" | "PROOF_NOTE" | "BLOCK_NOTE" | "REOPEN_NOTE";
  body: string;
  mentions: string[];
  createdAt: string;
  synced: string | null;
};

const KIND: Record<CommentVM["kind"], { label: string; tone: "warning" | "success" | "danger" } | null> = {
  COMMENT: null,
  PROOF_NOTE: { label: "Done note", tone: "success" },
  BLOCK_NOTE: { label: "Blocked", tone: "warning" },
  REOPEN_NOTE: { label: "Reopened", tone: "danger" },
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function Body({ text, names }: { text: string; names: string[] }) {
  if (!names.length) return <>{text}</>;
  const re = new RegExp(`(@(?:${names.sort((a, b) => b.length - a.length).map(escapeRe).join("|")}))`, "g");
  return (
    <>
      {text.split(re).map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className="rounded bg-primary-soft px-0.5 font-medium text-primary">
            {part}
          </span>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </>
  );
}

export function TaskComments({
  taskId,
  comments,
  people,
  canComment,
  readOnlyNote,
  nowIso,
}: {
  taskId: string;
  comments: CommentVM[];
  /** People who can see the task (for @mentions), excluding the viewer. */
  people: PersonVM[];
  canComment: boolean;
  readOnlyNote?: string | null;
  nowIso: string;
}) {
  const nameOf = React.useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  const allNames = (ids: string[]) => ids.map((id) => nameOf.get(id)).filter((n): n is string => !!n);

  return (
    <section className="flex flex-col gap-4">
      <SectionTitle title="Updates" meta={comments.length || undefined} />
      {comments.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-fg-muted">
          <MessageSquare className="size-4" aria-hidden /> No updates yet.
          {canComment && " Post a note or ask a question below."}
        </p>
      ) : (
        <ol className="flex flex-col gap-4">
          {comments.map((c) => {
            const k = KIND[c.kind];
            return (
              <li key={c.id} className="flex gap-3">
                <Avatar name={c.author?.name ?? "Someone"} src={c.author?.photoUrl} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-medium">{c.mine ? "You" : (c.author?.name ?? "Someone")}</span>
                    <span className="text-xs text-fg-muted tnum" title={formatDateTime(c.createdAt)}>
                      {relativeDateTime(c.createdAt, nowIso)}
                      {c.synced && ` · ${c.synced}`}
                    </span>
                    {k && (
                      <StatusPill tone={k.tone} className="py-0 text-[11px]">
                        {k.label}
                      </StatusPill>
                    )}
                  </div>
                  {c.body && (
                    <p className={cn("mt-1 rounded-[10px] px-3 py-2 text-sm break-words whitespace-pre-wrap", c.mine ? "bg-primary-soft/60" : "bg-subtle")}>
                      <Body text={c.body} names={allNames(c.mentions)} />
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {canComment && <Composer taskId={taskId} people={people} note={readOnlyNote} />}
    </section>
  );
}

function Composer({ taskId, people, note }: { taskId: string; people: PersonVM[]; note?: string | null }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const [text, setText] = React.useState("");
  const [picked, setPicked] = React.useState<PersonVM[]>([]);
  const [query, setQuery] = React.useState<{ start: number; q: string } | null>(null);
  const [active, setActive] = React.useState(0);
  const [saving, setSaving] = React.useState(false);

  const suggestions = query ? people.filter((p) => p.name.toLowerCase().includes(query.q.toLowerCase())).slice(0, 6) : [];

  function detect(value: string, caret: number) {
    const before = value.slice(0, caret);
    const at = before.lastIndexOf("@");
    if (at < 0 || (at > 0 && !/\s/.test(before[at - 1]))) return setQuery(null);
    const q = before.slice(at + 1);
    if (q.length > 30 || /\n/.test(q)) return setQuery(null);
    setQuery({ start: at, q });
    setActive(0);
  }

  function choose(p: PersonVM) {
    if (!query) return;
    const el = ref.current;
    const caret = el?.selectionStart ?? text.length;
    const next = `${text.slice(0, query.start)}@${p.name} ${text.slice(caret)}`;
    setText(next);
    setPicked((list) => (list.some((x) => x.id === p.id) ? list : [...list, p]));
    setQuery(null);
    requestAnimationFrame(() => {
      const pos = query.start + p.name.length + 2;
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  }

  function insertAt() {
    const el = ref.current;
    const caret = el?.selectionStart ?? text.length;
    const pre = text.slice(0, caret);
    const add = pre && !/\s$/.test(pre) ? " @" : "@";
    const next = pre + add + text.slice(caret);
    setText(next);
    const pos = caret + add.length;
    setQuery({ start: pos - 1, q: "" });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  }

  async function submit() {
    const body = text.trim();
    if (!body) return;
    const mentions = picked.filter((p) => body.includes(`@${p.name}`)).map((p) => p.id);
    setSaving(true);
    const r = await addCommentAction(taskId, body, mentions);
    setSaving(false);
    if (!r.ok) return toast.error(r.error);
    setText("");
    setPicked([]);
    setQuery(null);
    toast.success(mentions.length ? `Posted. ${mentions.length === 1 ? "They've" : "They've all"} been told.` : "Update posted");
  }

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <div className="relative">
        <Textarea
          ref={ref}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            detect(e.target.value, e.target.selectionStart ?? e.target.value.length);
          }}
          onKeyDown={(e) => {
            if (query && suggestions.length) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => (a + 1) % suggestions.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => (a - 1 + suggestions.length) % suggestions.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                choose(suggestions[active]);
                return;
              }
              if (e.key === "Escape") {
                setQuery(null);
                return;
              }
            }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
          onBlur={() => setTimeout(() => setQuery(null), 150)}
          maxLength={2000}
          placeholder="Add an update. Type @ to mention someone."
          aria-label="Add an update"
          className="min-h-20 pr-3"
        />
        {query && suggestions.length > 0 && (
          <ul role="listbox" aria-label="Mention someone" className="absolute bottom-full left-0 z-20 mb-1 w-full max-w-xs overflow-hidden rounded-[10px] border border-border bg-surface py-1 shadow-lg">
            {suggestions.map((p, i) => (
              <li key={p.id} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(p);
                  }}
                  className={cn("flex min-h-11 w-full items-center gap-2.5 px-3 text-left text-sm", i === active ? "bg-subtle" : "hover:bg-subtle")}
                >
                  <Avatar name={p.name} src={p.photoUrl} size={26} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.name}</span>
                    {p.designation && <span className="block truncate text-xs text-fg-muted">{p.designation}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {people.length > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={insertAt} aria-label="Mention someone">
              <AtSign /> Mention
            </Button>
          )}
          {note && <span className="text-xs text-fg-muted">{note}</span>}
        </div>
        <Button size="sm" onClick={submit} disabled={saving || !text.trim()}>
          {saving ? <Loader2 className="animate-spin" /> : <Send />}
          Post update
        </Button>
      </div>
    </div>
  );
}
