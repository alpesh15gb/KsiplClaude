"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import type { MessagingView } from "@/lib/services/messaging";
import { saveMessagingAction, sendTestMessageAction } from "../actions";

type Errors = Record<string, string[]>;

const CHANNEL_LABEL = { SMS: "SMS", WHATSAPP: "WhatsApp", PUSH: "Push" } as const;
const STATUS: Record<string, { tone: "success" | "danger" | "warning" | "neutral"; label: string }> = {
  SENT: { tone: "success", label: "Sent" },
  FAILED: { tone: "danger", label: "Failed" },
  QUEUED: { tone: "warning", label: "Waiting" },
  SKIPPED: { tone: "neutral", label: "Not sent" },
};

function istShort(iso: string) {
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600_000);
  const h = d.getUTCHours();
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1}, ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function Ready({ on, yes, no }: { on: boolean; yes: string; no: string }) {
  return <StatusPill tone={on ? "success" : "neutral"}>{on ? yes : no}</StatusPill>;
}

/** A key field: blank keeps the saved key; a tick clears it. Saved keys are never shown again. */
function SecretField({ name, label, has, value, onChange, clear, onClear, error, hint }: {
  name: string; label: string; has: boolean; value: string; onChange: (v: string) => void; clear: boolean; onClear: (v: boolean) => void; error?: string[]; hint?: string;
}) {
  return (
    <Field label={label} htmlFor={name} error={error} hint={has ? "A key is saved. Leave this blank to keep it, or paste a new one." : hint}>
      <Input id={name} type="password" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} placeholder={has ? "••••••••  (saved)" : ""} disabled={clear} />
      {has && <Checkbox label="Remove the saved key" checked={clear} onChange={(e) => onClear(e.target.checked)} />}
    </Field>
  );
}

export function MessagingForm({ settings: s }: { settings: MessagingView }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [errors, setErrors] = React.useState<Errors>({});
  const [v, setV] = React.useState({
    smsProvider: s.smsProvider, msg91AuthKey: "", clearMsg91AuthKey: false, msg91SenderId: s.msg91SenderId, msg91OtpTemplateId: s.msg91OtpTemplateId, msg91OtpVar: s.msg91OtpVar,
    msg91AlertTemplateId: s.msg91AlertTemplateId, msg91AlertVar: s.msg91AlertVar, whatsappProvider: s.whatsappProvider, waPhoneNumberId: s.waPhoneNumberId, waAccessToken: "",
    clearWaAccessToken: false, waAlertTemplate: s.waAlertTemplate, waTemplateLang: s.waTemplateLang, webhookUrl: s.webhookUrl, webhookSecret: "", clearWebhookSecret: false,
    pushEnabled: s.pushEnabled, smsAlerts: s.smsAlerts, whatsappAlerts: s.whatsappAlerts,
  });
  const set = <K extends keyof typeof v>(k: K) => (val: (typeof v)[K]) => setV((o) => ({ ...o, [k]: val }));
  const text = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((o) => ({ ...o, [k]: e.target.value }));
  const usesWebhook = v.smsProvider === "WEBHOOK" || v.whatsappProvider === "WEBHOOK";

  const save = () =>
    start(async () => {
      const r = await saveMessagingAction(v);
      if (r.ok) {
        setErrors({});
        setV((o) => ({ ...o, msg91AuthKey: "", waAccessToken: "", webhookSecret: "", clearMsg91AuthKey: false, clearWaAccessToken: false, clearWebhookSecret: false }));
        toast.success(r.message ?? "Saved.");
        router.refresh();
      } else {
        setErrors(r.fieldErrors ?? {});
        toast.error(r.error);
      }
    });

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader title="SMS" description="Sign-in codes, and approval alerts if you turn them on" action={<Ready on={s.status.otp} yes="Sign-in codes working" no="Not set up" />} />
        <CardBody className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="SMS provider" htmlFor="smsProvider" className="sm:col-span-2" hint="In India every SMS needs a DLT-registered sender ID and template. MSG91 handles DLT for you; your own gateway can be any provider.">
            <Select id="smsProvider" value={v.smsProvider} onChange={text("smsProvider")}>
              <option value="NONE">Not set up</option>
              <option value="MSG91">MSG91</option>
              <option value="WEBHOOK">My own SMS gateway (webhook)</option>
            </Select>
          </Field>
          {v.smsProvider === "MSG91" && (
            <>
              <SecretField name="msg91AuthKey" label="MSG91 authkey" has={s.hasMsg91Key} value={v.msg91AuthKey} onChange={set("msg91AuthKey")} clear={v.clearMsg91AuthKey} onClear={set("clearMsg91AuthKey")} error={errors.msg91AuthKey} hint="From MSG91: profile menu > Authkey." />
              <Field label="Sender ID" htmlFor="msg91SenderId" error={errors.msg91SenderId} hint="The 6 letters approved on DLT.">
                <Input id="msg91SenderId" value={v.msg91SenderId} maxLength={6} onChange={text("msg91SenderId")} className="uppercase" />
              </Field>
              <Field label="Sign-in code template ID" htmlFor="msg91OtpTemplateId" error={errors.msg91OtpTemplateId} hint="MSG91 template with your DLT template linked.">
                <Input id="msg91OtpTemplateId" value={v.msg91OtpTemplateId} onChange={text("msg91OtpTemplateId")} />
              </Field>
              <Field label="Variable for the code" htmlFor="msg91OtpVar" error={errors.msg91OtpVar} hint="The ##name## used in that template, like otp or var1.">
                <Input id="msg91OtpVar" value={v.msg91OtpVar} onChange={text("msg91OtpVar")} />
              </Field>
              <Field label="Alert template ID" htmlFor="msg91AlertTemplateId" error={errors.msg91AlertTemplateId} hint="Optional. Needed only for SMS approval alerts.">
                <Input id="msg91AlertTemplateId" value={v.msg91AlertTemplateId} onChange={text("msg91AlertTemplateId")} />
              </Field>
              <Field label="Variable for the alert text" htmlFor="msg91AlertVar" error={errors.msg91AlertVar}>
                <Input id="msg91AlertVar" value={v.msg91AlertVar} onChange={text("msg91AlertVar")} />
              </Field>
            </>
          )}
          {v.smsProvider !== "NONE" && (
            <Checkbox className="sm:col-span-2" label="Also send approval alerts by SMS (new request, reminder, decision)" checked={v.smsAlerts} onChange={(e) => set("smsAlerts")(e.target.checked)} />
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="WhatsApp" description="Approval alerts on WhatsApp" action={<Ready on={s.status.whatsapp} yes="Working" no="Not set up" />} />
        <CardBody className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="WhatsApp provider" htmlFor="whatsappProvider" className="sm:col-span-2" hint="Business messages need a WhatsApp Business account and a template approved by Meta.">
            <Select id="whatsappProvider" value={v.whatsappProvider} onChange={text("whatsappProvider")}>
              <option value="NONE">Not set up</option>
              <option value="META_CLOUD">WhatsApp Cloud API (Meta)</option>
              <option value="WEBHOOK">My own gateway (webhook)</option>
            </Select>
          </Field>
          {v.whatsappProvider === "META_CLOUD" && (
            <>
              <Field label="Phone number ID" htmlFor="waPhoneNumberId" error={errors.waPhoneNumberId} hint="From Meta: WhatsApp > API setup.">
                <Input id="waPhoneNumberId" inputMode="numeric" value={v.waPhoneNumberId} onChange={text("waPhoneNumberId")} />
              </Field>
              <SecretField name="waAccessToken" label="Access token" has={s.hasWaToken} value={v.waAccessToken} onChange={set("waAccessToken")} clear={v.clearWaAccessToken} onClear={set("clearWaAccessToken")} error={errors.waAccessToken} hint="Use a permanent system-user token." />
              <Field label="Template name" htmlFor="waAlertTemplate" error={errors.waAlertTemplate} hint="An approved template with one body variable {{1}} for the alert text.">
                <Input id="waAlertTemplate" value={v.waAlertTemplate} onChange={text("waAlertTemplate")} />
              </Field>
              <Field label="Template language" htmlFor="waTemplateLang" error={errors.waTemplateLang}>
                <Input id="waTemplateLang" value={v.waTemplateLang} onChange={text("waTemplateLang")} />
              </Field>
            </>
          )}
          {v.whatsappProvider !== "NONE" && (
            <Checkbox className="sm:col-span-2" label="Send approval alerts on WhatsApp" checked={v.whatsappAlerts} onChange={(e) => set("whatsappAlerts")(e.target.checked)} />
          )}
        </CardBody>
      </Card>

      {usesWebhook && (
        <Card>
          <CardHeader title="Your gateway" description="We send each message to this address as JSON" />
          <CardBody className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Gateway address (https)" htmlFor="webhookUrl" required error={errors.webhookUrl} className="sm:col-span-2">
              <Input id="webhookUrl" value={v.webhookUrl} onChange={text("webhookUrl")} placeholder="https://sms.yourcompany.in/send" />
            </Field>
            <SecretField name="webhookSecret" label="Signing secret" has={s.hasWebhookSecret} value={v.webhookSecret} onChange={set("webhookSecret")} clear={v.clearWebhookSecret} onClear={set("clearWebhookSecret")} error={errors.webhookSecret} hint="Optional. We sign each body with HMAC-SHA256 in the X-PeopleNexa-Signature header." />
            <p className="text-xs text-fg-muted sm:col-span-2">
              Body: {"{ channel: \"sms\" | \"whatsapp\", purpose: \"otp\" | \"alert\", to: \"91XXXXXXXXXX\", text, code?, sentAt }"}. Answer with any 2xx status to confirm it was sent.
            </p>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="Phone app push" description="Every bell alert also pops up on the phone app" action={<Ready on={v.pushEnabled && s.status.pushPhones > 0} yes={`${s.status.pushPhones} phone${s.status.pushPhones === 1 ? "" : "s"}`} no="No phones yet" />} />
        <CardBody>
          <Checkbox label="Send push alerts to the phone app" checked={v.pushEnabled} onChange={(e) => set("pushEnabled")(e.target.checked)} />
          <p className="text-xs text-fg-muted">Phones appear here once the phone app registers for alerts after sign-in. Alerts between 9 PM and 8 AM wait until morning, except urgent ones.</p>
        </CardBody>
      </Card>

      <div className="flex justify-end">
        <Button onClick={save} disabled={pending}>
          {pending ? "Saving…" : "Save settings"}
        </Button>
      </div>

      <TestCard settings={s} />

      <Card>
        <CardHeader title="Recent messages" description={`Last 7 days: ${s.last7.sent} sent, ${s.last7.failed} failed, ${s.last7.queued} waiting`} />
        {s.log.length === 0 ? (
          <CardBody>
            <p className="text-sm text-fg-muted">Nothing has been sent yet.</p>
          </CardBody>
        ) : (
          <ul className="divide-y divide-border">
            {s.log.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm lg:px-5">
                <span className="w-24 shrink-0 text-xs text-fg-muted">{istShort(x.at)}</span>
                <span className="w-20 shrink-0 text-xs font-medium">{CHANNEL_LABEL[x.channel]}</span>
                <span className="min-w-0 flex-1 truncate">{x.title}</span>
                {x.sentTo && <span className="text-xs text-fg-muted">{x.sentTo}</span>}
                <StatusPill tone={STATUS[x.status]?.tone ?? "neutral"}>{STATUS[x.status]?.label ?? x.status}</StatusPill>
                {x.error && x.status !== "SENT" && <span className="w-full text-xs text-danger">{x.error}</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function TestCard({ settings: s }: { settings: MessagingView }) {
  const router = useRouter();
  const [mobile, setMobile] = React.useState("");
  const [channel, setChannel] = React.useState(s.status.otp ? "SMS_OTP" : s.smsProvider !== "NONE" ? "SMS_ALERT" : "WHATSAPP");
  const [error, setError] = React.useState<string[] | undefined>();
  const [pending, start] = React.useTransition();
  if (s.smsProvider === "NONE" && s.whatsappProvider === "NONE") return null;
  const send = () =>
    start(async () => {
      const r = await sendTestMessageAction({ channel, mobile });
      if (r.ok) {
        setError(undefined);
        toast.success(r.message ?? "Sent.");
        router.refresh();
      } else {
        setError(r.fieldErrors?.mobile);
        toast.error(r.error);
      }
    });
  return (
    <Card>
      <CardHeader title="Send a test" description="Saved settings only. This sends one real message, which your provider may charge for." />
      <CardBody className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <Field label="What to test" htmlFor="testChannel">
          <Select id="testChannel" value={channel} onChange={(e) => setChannel(e.target.value)}>
            {s.smsProvider !== "NONE" && <option value="SMS_OTP">SMS sign-in code</option>}
            {s.smsProvider !== "NONE" && <option value="SMS_ALERT">SMS alert</option>}
            {s.whatsappProvider !== "NONE" && <option value="WHATSAPP">WhatsApp alert</option>}
          </Select>
        </Field>
        <Field label="Mobile number" htmlFor="testMobile" error={error}>
          <Input id="testMobile" inputMode="numeric" value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="98765 43210" />
        </Field>
        <Button variant="secondary" onClick={send} disabled={pending || !mobile}>
          <Send /> {pending ? "Sending…" : "Send test"}
        </Button>
      </CardBody>
    </Card>
  );
}
