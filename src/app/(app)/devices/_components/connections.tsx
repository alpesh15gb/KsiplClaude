"use client";

import * as React from "react";
import { Check, Copy, Pencil, Plus, Router, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { formatDate, toDateInput } from "@/lib/utils";
import { formatIstDateTime } from "@/lib/attendance/geo";
import type { ConnectionView } from "@/lib/services/devices";
import { CheckField, ConfirmAction, EntityDrawer, FormField, FormSection, SelectField, TextAreaField, TextField, useFormState } from "@/components/org/action-form";
import { regenerateWebhookLinkAction, saveConnectionAction } from "../actions";
import { ConnectionModeChoice, RelayCard, SyncNowButton } from "./relay";

const webhookUrl = (origin: string, token: string) => `${origin}/api/integrations/ebioserver/webhook/${token}`;

export function ConnectionsTab({ connections, origin, timezones }: { connections: ConnectionView[]; origin: string; timezones: { value: string; label: string }[] }) {
  const [editingId, setEditingId] = React.useState<string | "new" | null>(null);
  const cur = editingId && editingId !== "new" ? (connections.find((c) => c.id === editingId) ?? null) : null;
  const lastManualSyncAt =
    connections
      .map((c) => c.lastManualSyncAt)
      .filter((d): d is Date => !!d)
      .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null;

  return (
    <div className="flex flex-col gap-4">
      <RelayExplainer />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-end">
        {connections.length > 0 && <SyncNowButton lastManualSyncAt={lastManualSyncAt} />}
        <Button onClick={() => setEditingId("new")} className="w-full sm:w-auto">
          <Plus /> Add connection
        </Button>
      </div>
      {connections.length === 0 ? (
        <Card>
          <EmptyState icon={Router} title="Connect your eBioServer so machine punches reach the app on their own." action={<Button onClick={() => setEditingId("new")}>Add connection</Button>} />
        </Card>
      ) : (
        connections.map((c) => <ConnectionCard key={c.id} c={c} origin={origin} onEdit={() => setEditingId(c.id)} />)
      )}

      <EntityDrawer
        open={editingId !== null}
        onOpenChange={(o) => !o && setEditingId(null)}
        title={cur ? "Edit connection" : "Add eBioServer connection"}
        description={cur ? cur.name : "The details the relay uses to read punches from your eBioServer."}
        action={saveConnectionAction}
        extra={cur ? { id: cur.id } : undefined}
      >
        {editingId && <ConnectionFields c={cur} timezones={timezones} />}
      </EntityDrawer>
    </div>
  );
}

function RelayExplainer() {
  return (
    <Card className="flex gap-3 p-4">
      <ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
      <div className="text-sm">
        <p className="font-medium">How machine punches reach the app</p>
        <p className="mt-1 text-fg-muted">
          Your eBioServer runs on plain HTTP inside the office network, so it shouldn&apos;t send punches across the internet by itself. A small relay
          program on a PC in that same network picks up each punch from eBioServer and forwards it here over HTTPS (encrypted). Keep that PC switched on.
          The status on each connection below shows whether punches are arriving.
        </p>
      </div>
    </Card>
  );
}

function ConnectionCard({ c, origin, onEdit }: { c: ConnectionView; origin: string; onEdit: () => void }) {
  const s = c.status;
  const lastPunch = s.lastAcceptedAt ?? s.lastPunchAt;
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[16px] leading-6 font-semibold">{c.name}</h3>
            <StatusPill tone={s.health.tone}>
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              {s.health.label}
            </StatusPill>
          </div>
          <p className="mt-1 text-sm text-fg-muted">{s.health.detail}</p>
        </div>
        <Button variant="secondary" size="sm" onClick={onEdit} aria-label={`Edit ${c.name}`}>
          <Pencil /> Edit
        </Button>
      </div>

      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Last punch received">{lastPunch ? formatIstDateTime(lastPunch) : "Waiting for the first punch"}</Fact>
        <Fact label="Last message from the relay">
          {s.lastDelivery ? (
            <>
              {formatIstDateTime(s.lastDelivery.receivedAt)}
              {s.lastDelivery.outcome !== "ACCEPTED" && <span className="block text-xs text-fg-muted">{s.lastDelivery.error ?? s.lastDelivery.outcome.toLowerCase()}</span>}
            </>
          ) : (
            "None yet"
          )}
        </Fact>
        <Fact label="Last sync">
          {s.lastRun ? (
            <>
              {formatIstDateTime(s.lastRun.finishedAt ?? s.lastRun.startedAt)}
              {s.lastRun.error && <span className="block text-xs text-danger">{s.lastRun.error}</span>}
            </>
          ) : s.lastSyncSuccessAt ? (
            formatIstDateTime(s.lastSyncSuccessAt)
          ) : (
            "None yet"
          )}
        </Fact>
        <Fact label="Devices">
          {s.deviceTotal ? (
            <span className="tnum">
              {s.devices.ONLINE} online
              {s.devices.OFFLINE ? ` · ${s.devices.OFFLINE} offline` : ""}
              {s.devices.UNKNOWN ? ` · ${s.devices.UNKNOWN} not known yet` : ""}
            </span>
          ) : (
            "None found yet"
          )}
        </Fact>
      </dl>

      <ConnectionModeChoice c={c} />
      <RelayCard c={c} origin={origin} />

      <div className="mt-4 rounded-[6px] bg-subtle p-3">
        <p className="text-[13px] font-medium">Webhook link for eBioServer</p>
        <p className="mt-0.5 text-xs text-fg-muted">
          {c.connectionMode === "DIRECT"
            ? "Paste this into eBioServer's webhook URL. Keep it private: anyone with the link can send punches."
            : "Only needed if eBioServer pushes directly; the relay uses its own settings above. Keep it private: anyone with the link can send punches."}
        </p>
        <WebhookLink url={webhookUrl(origin, c.webhookPathToken)} />
        <div className="mt-2 flex flex-wrap gap-2">
          <ConfirmAction
            label="Generate new link"
            size="sm"
            variant="tertiary"
            title={`Generate a new link for ${c.name}?`}
            description="The current link stops working straight away. Punches sent to it are refused until you paste the new link into the relay or eBioServer."
            confirmLabel="Generate new link"
            run={() => regenerateWebhookLinkAction({ id: c.id })}
          />
        </div>
      </div>

      <p className="mt-3 text-xs text-fg-muted">
        Server {c.baseUrl} · API user {c.apiUsername} · {c.pollEnabled ? `checks for missed punches every ${c.pollIntervalMin} min` : "regular checks off"}
        {c.backfillFrom ? ` · punches from ${formatDate(c.backfillFrom)}` : ""}
        {c.allowedSourceIps.length ? ` · accepts only ${c.allowedSourceIps.join(", ")}` : ""}
      </p>
    </Card>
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

function WebhookLink({ url }: { url: string }) {
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Link copied.");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Select the link and copy it by hand.");
    }
  };
  return (
    <div className="mt-2 flex gap-2">
      <Input readOnly value={url} aria-label="Webhook link" className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
      <Button type="button" variant="secondary" onClick={copy} aria-label="Copy webhook link">
        {copied ? <Check /> : <Copy />} <span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
      </Button>
    </div>
  );
}

/** Write-only secret: shows when it was saved, with Replace to type a new one. */
function SecretField({
  name,
  label,
  savedAt,
  required,
  hint,
  maxLength,
  removable,
}: {
  name: string;
  label: string;
  savedAt: Date | null;
  required?: boolean;
  hint?: string;
  maxLength?: number;
  removable?: string;
}) {
  const [replacing, setReplacing] = React.useState(!savedAt);
  const { errors } = useFormState();
  if (!replacing && savedAt) {
    return (
      <FormField name={name} label={label} hint={hint}>
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-[6px] border border-border px-3 py-2">
          <span className="text-sm">
            <StatusPill tone="success">Saved</StatusPill> <span className="text-fg-muted">set on {formatDate(savedAt)}</span>
          </span>
          <Button type="button" variant="tertiary" size="sm" onClick={() => setReplacing(true)}>
            Replace
          </Button>
        </div>
        {removable && <CheckField name={`clear${name.charAt(0).toUpperCase()}${name.slice(1)}`} label={removable} className="mt-1" />}
      </FormField>
    );
  }
  return (
    <TextField
      name={name}
      label={label}
      type="password"
      autoComplete="new-password"
      required={required}
      maxLength={maxLength}
      hint={errors[name] ? undefined : savedAt ? "Type the new value. Leave empty to keep the saved one." : hint}
      placeholder={savedAt ? "New value" : undefined}
    />
  );
}

function ConnectionFields({ c, timezones }: { c: ConnectionView | null; timezones: { value: string; label: string }[] }) {
  return (
    <>
      <FormSection title="eBioServer">
        <TextField name="name" label="Name" required defaultValue={c?.name ?? "Main"} maxLength={60} hint="Only matters if you run more than one eBioServer." />
        <TextField
          name="baseUrl"
          label="Server address"
          required
          defaultValue={c?.baseUrl ?? ""}
          placeholder="http://192.168.1.20:8080"
          inputMode="url"
          hint="eBioServer's address on the office network. Only the relay uses it; it's never opened from the internet."
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField name="apiUsername" label="API user" required defaultValue={c?.apiUsername ?? ""} autoComplete="off" />
          <SecretField name="apiPassword" label="API password" savedAt={c?.apiPasswordSetAt ?? null} required={!c} />
        </div>
      </FormSection>

      <FormSection title="Webhook" description="Settings that must match eBioServer's webhook page.">
        <SecretField
          name="webhookAesKey"
          label="Webhook encryption password (optional)"
          savedAt={c?.webhookAesKeySetAt ?? null}
          maxLength={32}
          hint="Up to 32 characters. Use the same password in eBioServer. Leave empty if encryption is off there."
          removable={c?.hasWebhookAesKey ? "Remove the saved encryption password" : undefined}
        />
        <TextField name="webhookSuccessText" label="Reply text on success" defaultValue={c?.webhookSuccessText ?? "Success"} maxLength={60} hint="What eBioServer expects back. Usually Success." />
        <TextAreaField
          name="allowedSourceIps"
          label="Accept punches only from these IP addresses"
          defaultValue={c?.allowedSourceIps.join("\n") ?? ""}
          rows={3}
          placeholder={"203.0.113.10\n198.51.100.0/24"}
          hint="The office's public internet address, where the relay runs. One per line. Leave empty to accept from anywhere; the private link still protects it."
        />
      </FormSection>

      <FormSection title="Catching missed punches">
        <SelectField name="deviceTimezone" label="Machine time zone" required defaultValue={c?.deviceTimezone ?? "Asia/Kolkata"} options={timezones} />
        <div className="grid grid-cols-[1fr_auto] items-end gap-4">
          <CheckField name="pollEnabled" label="Check eBioServer regularly for missed punches" defaultChecked={c?.pollEnabled ?? true} />
          <TextField name="pollIntervalMin" label="Every (minutes)" defaultValue={c?.pollIntervalMin ?? 10} inputMode="numeric" className="w-32" />
        </div>
        <TextField
          name="backfillFrom"
          label="Bring in punches from"
          type="date"
          defaultValue={toDateInput(c?.backfillFrom ? new Date(c.backfillFrom) : null)}
          hint="Optional. Older punches already on eBioServer are pulled in from this date on the first sync."
        />
        {c && <CheckField name="isActive" label="Connection switched on" defaultChecked={c.isActive} hint="Switch off to ignore everything sent to this connection's link." />}
      </FormSection>
    </>
  );
}
