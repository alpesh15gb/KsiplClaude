"use client";

import * as React from "react";
import { Dialog as D } from "radix-ui";
import { Check, Copy, KeyRound, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import { formatIstDateTime } from "@/lib/attendance/geo";
import type { ConnectionView, RelaySecretResult } from "@/lib/services/devices";
import { setConnectionModeAction, setupRelaySecretAction, syncNowAction } from "../actions";

const relayUrl = (origin: string) => `${origin}/api/integrations/ebioserver/relay`;

function minutesWords(n: number) {
  if (n < 1) return "just now";
  if (n < 60) return `${n} min ago`;
  const h = Math.floor(n / 60);
  return h < 48 ? `${h} h ago` : `${Math.floor(h / 24)} days ago`;
}

/** "Sync now" for the whole company: works out waiting days again and re-checks the relay and machines. */
export function SyncNowButton({ lastManualSyncAt }: { lastManualSyncAt: Date | null }) {
  const [pending, start] = React.useTransition();
  return (
    <div className="flex flex-col items-stretch gap-1 sm:items-end">
      <Button
        variant="secondary"
        disabled={pending}
        className="w-full sm:w-auto"
        onClick={() =>
          start(async () => {
            try {
              const r = await syncNowAction({});
              if (r.ok) toast.success(r.message ?? "Done.");
              else toast.error(r.error);
            } catch {
              toast.error("That didn't go through. Check your connection and try again.");
            }
          })
        }
      >
        <RefreshCw className={pending ? "animate-spin" : undefined} /> {pending ? "Refreshing…" : "Sync now"}
      </Button>
      {lastManualSyncAt && <span className="text-xs text-fg-muted">Last refreshed {formatIstDateTime(lastManualSyncAt)}</span>}
    </div>
  );
}

/** How punches reach the app: through the relay (recommended) or eBioServer pushing straight here. */
export function ConnectionModeChoice({ c }: { c: ConnectionView }) {
  const [mode, setMode] = React.useState(c.connectionMode);
  const [seen, setSeen] = React.useState(c.connectionMode);
  if (seen !== c.connectionMode) {
    setSeen(c.connectionMode);
    setMode(c.connectionMode);
  }
  const [pending, start] = React.useTransition();
  const options = [
    { value: "RELAY" as const, label: "Relay (recommended)", hint: "A small program on an office PC forwards punches over HTTPS." },
    { value: "DIRECT" as const, label: "eBioServer pushes directly", hint: "Only when eBioServer has HTTPS with a valid certificate." },
  ];
  return (
    <fieldset className="mt-4" disabled={pending}>
      <legend className="text-[13px] font-medium">How punches reach the app</legend>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={`flex min-h-11 cursor-pointer gap-3 rounded-[6px] border p-3 text-sm ${mode === o.value ? "border-primary bg-primary-soft" : "border-border"}`}
          >
            <input
              type="radio"
              name={`mode-${c.id}`}
              value={o.value}
              checked={mode === o.value}
              className="mt-0.5 accent-primary"
              onChange={() => {
                const prev = mode;
                setMode(o.value);
                start(async () => {
                  const r = await setConnectionModeAction({ id: c.id, connectionMode: o.value });
                  if (r.ok) toast.success(r.message ?? "Saved.");
                  else {
                    setMode(prev);
                    toast.error(r.error);
                  }
                });
              }}
            />
            <span>
              <span className="block font-medium">{o.label}</span>
              <span className="block text-xs text-fg-muted">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function RelayStatus({ c }: { c: ConnectionView }) {
  const r = c.relay;
  if (!r) return <StatusPill tone="neutral">Not set up</StatusPill>;
  if (!r.isActive) return <StatusPill tone="neutral">Switched off</StatusPill>;
  if (r.state === "NEVER") return <StatusPill tone="warning">Waiting for its first message</StatusPill>;
  if (r.state === "CONNECTED")
    return (
      <StatusPill tone="success">
        <span aria-hidden className="size-1.5 rounded-full bg-current" />
        Connected: last message {minutesWords(r.minutesSinceSeen ?? 0)}
      </StatusPill>
    );
  return (
    <StatusPill tone="danger">
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      Silent since {formatIstDateTime(r.lastSeenAt)}
    </StatusPill>
  );
}

/** The relay registered for one connection: status from its last heartbeat, and the secret actions. */
export function RelayCard({ c, origin }: { c: ConnectionView; origin: string }) {
  const r = c.relay;
  const hb = r?.heartbeat ?? null;
  const [shown, setShown] = React.useState<RelaySecretResult | null>(null);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [pending, start] = React.useTransition();

  const create = () =>
    start(async () => {
      try {
        const res = await setupRelaySecretAction({ id: c.id });
        if (res.ok) {
          setShown(res.data);
          setConfirmOpen(false);
        } else toast.error(res.error);
      } catch {
        toast.error("That didn't go through. Check your connection and try again.");
      }
    });

  return (
    <div className="mt-4 rounded-[6px] border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[13px] font-medium">Relay</p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <RelayStatus c={c} />
            {r && <span className="font-mono text-xs text-fg-muted">{r.relayId}</span>}
          </div>
          {c.connectionMode === "DIRECT" && <p className="mt-1 text-xs text-fg-muted">Not used while eBioServer pushes directly.</p>}
        </div>
        {r ? (
          <ConfirmDialog
            open={confirmOpen}
            onOpenChange={setConfirmOpen}
            trigger={
              <Button type="button" variant="tertiary" size="sm" disabled={pending}>
                <KeyRound /> Replace relay secret
              </Button>
            }
            title={`Replace the secret for ${r.relayId}?`}
            description="You get a new secret to paste into the relay's settings file. The current one keeps working for 24 hours, so punches keep flowing while you update the relay."
            confirmLabel="Replace secret"
            onConfirm={create}
          />
        ) : (
          <Button type="button" size="sm" onClick={create} disabled={pending}>
            <KeyRound /> {pending ? "Setting up…" : "Set up a relay"}
          </Button>
        )}
      </div>

      {r && (
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm lg:grid-cols-4">
          <Fact label="Computer">{hb?.host ?? "Not reported"}</Fact>
          <Fact label="Relay version">{hb?.version ?? "Not reported"}</Fact>
          <Fact label="eBioServer reachable">
            {hb?.ebioReachable == null ? "Not reported" : hb.ebioReachable ? <span className="text-success">Yes</span> : <span className="text-danger">No</span>}
          </Fact>
          <Fact label="Punches waiting on the relay">
            <span className="tnum">{hb?.queued ?? "Not reported"}</span>
          </Fact>
        </dl>
      )}
      {r?.previousSecretUntil && (
        <p className="mt-2 text-xs text-fg-muted">The previous secret still works until {formatIstDateTime(r.previousSecretUntil)}.</p>
      )}

      <SecretDialog result={shown} origin={origin} onClose={() => setShown(null)} />
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}

/** Shows the relay settings with the secret once. Closing it forgets the secret. */
function SecretDialog({ result, origin, onClose }: { result: RelaySecretResult | null; origin: string; onClose: () => void }) {
  const [copied, setCopied] = React.useState(false);
  const text = result
    ? [`RELAY_ID=${result.relayId}`, `RELAY_INTEGRATION_ID=${result.integrationId}`, `RELAY_SECRET=${result.secret}`, `CLOUD_URL=${relayUrl(origin)}`].join("\n")
    : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success("Settings copied.");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it by hand.");
    }
  };
  return (
    <D.Root open={!!result} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <D.Content
          className="fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[10px] bg-surface p-6 shadow-xl"
          onInteractOutside={(e) => e.preventDefault()}
        >
          <div className="flex items-start justify-between gap-3">
            <D.Title className="text-lg font-semibold">{result?.replaced ? "New relay secret" : "Relay settings"}</D.Title>
            <D.Close asChild>
              <Button variant="ghost" size="sm" aria-label="Close">
                <X />
              </Button>
            </D.Close>
          </div>
          <D.Description asChild>
            <div className="mt-2 text-sm text-fg-muted">
              <p className="font-medium text-danger">This secret is shown only now. Copy it before you close this window.</p>
            </div>
          </D.Description>
          <textarea
            readOnly
            value={text}
            rows={4}
            aria-label="Relay settings"
            className="mt-3 w-full resize-none rounded-[6px] border border-border bg-subtle p-3 font-mono text-xs break-all"
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button type="button" variant="secondary" onClick={copy} className="mt-2 w-full sm:w-auto">
            {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy settings"}
          </Button>
          <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm">
            <li>On the office PC that runs the relay, open the relay&apos;s settings file (for example hrms-relay.env).</li>
            <li>Paste these lines in, replacing any lines with the same names, and save the file.</li>
            <li>Restart the relay service. Within a minute this screen shows it as Connected.</li>
          </ol>
          {result?.replaced && result.previousValidUntil && (
            <p className="mt-3 text-sm text-fg-muted">The old secret keeps working until {formatIstDateTime(result.previousValidUntil)}, then stops.</p>
          )}
          <div className="mt-6 flex justify-end">
            <D.Close asChild>
              <Button>I&apos;ve copied it</Button>
            </D.Close>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
