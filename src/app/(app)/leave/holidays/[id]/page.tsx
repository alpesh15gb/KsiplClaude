import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { PageHeader } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import { getCalendar } from "@/lib/services/leave/holidays";
import { CalendarEditor } from "./calendar-editor";

export const metadata = { title: "Holiday calendar" };

export default async function CalendarPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireRoute("/leave/settings");
  const res = await getCalendar(ctx, { calendarId: id });
  if (!res.ok) notFound();
  const c = res.data;
  const branches = await prisma.branch.findMany({ where: { tenantId: ctx.tenant.id }, select: { id: true, name: true, stateCode: true }, orderBy: { name: "asc" } });
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <PageHeader
        back={<Link href={`/leave/holidays?view=calendars&year=${c.year}`} className="mb-2 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> State calendars</Link>}
        title={c.name}
        description={`${c.stateName} · ${c.year} · ${c.holidays.length} holidays`}
        actions={<StatusPill tone={c.status === "PUBLISHED" ? "success" : "neutral"}>{c.status === "PUBLISHED" ? "Published" : "Draft"}</StatusPill>}
      />
      <CalendarEditor cal={c} branches={branches} />
    </div>
  );
}
