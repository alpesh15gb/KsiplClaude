import { forbidden } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { BackLink } from "@/components/org/back-link";
import { getMessagingSettings } from "@/lib/services/messaging";
import { MessagingForm } from "./_components/messaging-form";

export const metadata = { title: "Messages & alerts" };

export default async function MessagingPage() {
  const ctx = await requirePermission("settings.manage");
  const res = await getMessagingSettings(ctx);
  if (!res.ok) forbidden();
  const s = res.data;
  const on = [s.status.otp && "SMS sign-in codes", s.status.sms && "SMS alerts", s.status.whatsapp && "WhatsApp alerts", s.pushEnabled && s.status.pushPhones > 0 && "phone push"].filter(Boolean);
  return (
    <>
      <PageHeader
        back={<BackLink href="/settings" label="Settings" />}
        title="Messages & alerts"
        description={on.length ? `Working now: ${on.join(", ")}.` : "Nothing is set up yet. Alerts only show in the app's bell until you connect a provider."}
      />
      <MessagingForm settings={s} />
    </>
  );
}
