import Link from "next/link";
import { UserRound, Mail } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { NavIcon } from "@/components/layout/icons";
import type { QuickAction } from "@/lib/nav";
import type { HomeData } from "@/lib/services/home";
import { CardEmpty, PersonLink } from "./parts";

export function GreetingStrip({ greeting, name, date, roleLabel }: { greeting: string; name: string; date: string; roleLabel: string }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h1 className="text-[18px] leading-6 font-semibold lg:text-[22px] lg:leading-7">
          {greeting}, {name}
        </h1>
        <p className="mt-0.5 text-sm text-fg-muted">{date}</p>
      </div>
      <StatusPill tone="primary">{roleLabel}</StatusPill>
    </div>
  );
}

export function QuickActionsRow({ actions }: { actions: QuickAction[] }) {
  if (actions.length === 0) return null;
  return (
    <nav aria-label="Quick actions" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex gap-2 sm:flex-wrap">
        {actions.map((a) => (
          <li key={a.href + a.label}>
            <Link
              href={a.href}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-medium whitespace-nowrap hover:border-primary hover:text-primary"
            >
              <NavIcon name={a.icon} className="size-4 text-primary" />
              {a.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function ManagerCard({ my }: { my: NonNullable<HomeData["my"]> }) {
  return (
    <Card>
      <CardHeader title="My manager" />
      {my.manager ? (
        <div className="pt-2 pb-2">
          <PersonLink person={my.manager} />
          {my.manager.workEmail && (
            <a href={`mailto:${my.manager.workEmail}`} className="mx-4 mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-primary hover:underline">
              <Mail className="size-4" aria-hidden /> {my.manager.workEmail}
            </a>
          )}
          {my.dottedManager && (
            <>
              <p className="px-4 pt-2 text-xs font-medium text-fg-muted">Dotted-line manager</p>
              <PersonLink person={my.dottedManager} />
            </>
          )}
        </div>
      ) : (
        <CardEmpty icon={UserRound} text="You're at the top of the reporting line, so there's no manager to show." />
      )}
    </Card>
  );
}
