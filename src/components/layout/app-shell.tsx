"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Dialog as D } from "radix-ui";
import { KeyRound, Menu, Plus, X, Search, Bell, LogOut, UserCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { navFor, MOBILE_TABS, QUICK_ACTIONS } from "@/lib/nav";
import { ROLE_LABEL, type AppRole } from "@/lib/rbac";
import { Avatar } from "@/components/ui/avatar";
import { Dropdown, DropdownTrigger, DropdownContent, DropdownItem, DropdownSeparator } from "@/components/ui/dropdown";
import { NavIcon } from "./icons";
import { logoutAction } from "@/app/(auth)/actions";

type ShellProps = {
  roles: AppRole[];
  primaryRole: AppRole;
  userName: string;
  designation: string | null;
  photoUrl: string | null;
  companyName: string;
  /** Counts shown beside nav items, by href (e.g. approvals waiting). */
  badges?: Record<string, number>;
  children: React.ReactNode;
};

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");
}

function CountBadge({ n, className }: { n?: number; className?: string }) {
  if (!n) return null;
  return (
    <span className={cn("inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] leading-5 font-semibold text-white tabular-nums dark:text-[#0b1a1b]", className)}>
      {n > 99 ? "99+" : n}
    </span>
  );
}

function SidebarNav({ roles, pathname, onNavigate, badges }: { roles: AppRole[]; pathname: string; onNavigate?: () => void; badges?: Record<string, number> }) {
  const groups = navFor(roles);
  // Longest matching href wins so /team/attendance doesn't also light up /team.
  const all = groups.flatMap((g) => g.items.map((i) => i.href));
  const active = all.filter((h) => isActive(pathname, h)).sort((a, b) => b.length - a.length)[0];
  return (
    <nav aria-label="Main" className="flex flex-col gap-4">
      {groups.map((g, gi) => (
        <div key={gi} className="flex flex-col gap-0.5">
          {g.label && <div className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-fg-muted uppercase">{g.label}</div>}
          {g.items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={active === item.href ? "page" : undefined}
              className={cn(
                "flex h-10 items-center gap-3 rounded-[8px] px-3 text-sm text-fg-muted hover:bg-subtle hover:text-fg",
                active === item.href && "bg-primary-soft font-medium text-primary hover:bg-primary-soft hover:text-primary",
              )}
            >
              <NavIcon name={item.icon} className="size-[18px]" />
              <span className="flex-1">{item.label}</span>
              <CountBadge n={badges?.[item.href]} />
              {badges?.[item.href] ? <span className="sr-only">waiting</span> : null}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

function CompanyMark({ name }: { name: string }) {
  const abbr = name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="flex min-w-0 items-center gap-2 px-1">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-primary text-xs font-bold text-white dark:text-[#0b1a1b]">
        {abbr}
      </div>
      <span className="truncate text-sm font-semibold">{name}</span>
    </div>
  );
}

function ProfileMenu({ userName, role, photoUrl }: { userName: string; role: AppRole; photoUrl: string | null }) {
  return (
    <Dropdown>
      <DropdownTrigger className="rounded-full focus-visible:ring-2 focus-visible:ring-primary/40" aria-label="Profile menu">
        <Avatar name={userName} src={photoUrl} size={36} />
      </DropdownTrigger>
      <DropdownContent className="w-60">
        <div className="px-3 py-2">
          <div className="truncate text-sm font-medium">{userName}</div>
          <div className="text-xs text-fg-muted">{ROLE_LABEL[role]}</div>
        </div>
        <DropdownSeparator />
        <DropdownItem asChild>
          <Link href="/me">
            <UserCircle /> My profile
          </Link>
        </DropdownItem>
        <DropdownItem asChild>
          <Link href="/account">
            <KeyRound /> Password and devices
          </Link>
        </DropdownItem>
        <DropdownItem onSelect={() => logoutAction()}>
          <LogOut /> Sign out
        </DropdownItem>
      </DropdownContent>
    </Dropdown>
  );
}

function QuickActionSheet({ roles }: { roles: AppRole[] }) {
  const actions = QUICK_ACTIONS.filter((a) => !a.roles || a.roles.some((r) => roles.includes(r)));
  return (
    <D.Root>
      <D.Trigger
        aria-label="Quick actions"
        className="-mt-5 flex size-14 items-center justify-center rounded-full bg-primary text-white shadow-lg ring-4 ring-app dark:text-[#0b1a1b]"
      >
        <Plus className="size-7" />
      </D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <D.Content className="pb-safe fixed inset-x-0 bottom-0 z-50 rounded-t-[16px] bg-surface p-4">
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-border" aria-hidden />
          <D.Title className="mb-3 text-base font-semibold">Quick actions</D.Title>
          <D.Description className="sr-only">Common requests</D.Description>
          <div className="grid grid-cols-3 gap-3">
            {actions.map((a) => (
              <D.Close asChild key={a.href + a.label}>
                <Link href={a.href} className="flex flex-col items-center gap-2 rounded-[12px] border border-border p-3 text-center text-xs font-medium hover:bg-subtle">
                  <span className="flex size-10 items-center justify-center rounded-full bg-primary-soft text-primary">
                    <NavIcon name={a.icon} className="size-5" />
                  </span>
                  {a.label}
                </Link>
              </D.Close>
            ))}
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function AppShell({ roles, primaryRole, userName, designation, photoUrl, companyName, badges, children }: ShellProps) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const tabs = MOBILE_TABS[primaryRole];

  return (
    <div className="min-h-dvh lg:pl-64">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-border bg-surface lg:flex">
        <div className="flex h-16 items-center border-b border-border px-3">
          <CompanyMark name={companyName} />
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-4">
          <SidebarNav roles={roles} pathname={pathname} badges={badges} />
        </div>
        <div className="border-t border-border px-4 py-3 text-xs text-fg-muted">
          {userName}
          <br />
          {designation ?? ROLE_LABEL[primaryRole]}
        </div>
      </aside>

      {/* Top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-surface/95 px-3 backdrop-blur lg:h-16 lg:px-6">
        <D.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
          <D.Trigger className="rounded-md p-2 text-fg-muted hover:bg-subtle lg:hidden" aria-label="Open menu">
            <Menu className="size-5" />
          </D.Trigger>
          <D.Portal>
            <D.Overlay className="fixed inset-0 z-50 bg-black/40" />
            <D.Content className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-surface shadow-xl">
              <D.Title className="sr-only">Menu</D.Title>
              <D.Description className="sr-only">All sections</D.Description>
              <div className="flex h-14 items-center justify-between border-b border-border px-3">
                <CompanyMark name={companyName} />
                <D.Close className="rounded-md p-2 text-fg-muted" aria-label="Close menu">
                  <X className="size-5" />
                </D.Close>
              </div>
              <div className="flex-1 overflow-y-auto px-3 py-4">
                <SidebarNav roles={roles} pathname={pathname} badges={badges} onNavigate={() => setDrawerOpen(false)} />
              </div>
            </D.Content>
          </D.Portal>
        </D.Root>

        <div className="min-w-0 flex-1 truncate text-sm font-semibold lg:hidden">{companyName}</div>

        <div className="hidden max-w-md flex-1 lg:block">
          <form action="/people" className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" />
            <input
              name="q"
              placeholder="Search people by name, code or mobile"
              className="h-10 w-full rounded-[8px] border border-border bg-app pr-3 pl-9 text-sm focus:border-primary focus:outline-none"
            />
          </form>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <button className="rounded-md p-2 text-fg-muted hover:bg-subtle" aria-label="Notifications (none yet)">
            <Bell className="size-5" />
          </button>
          <ProfileMenu userName={userName} role={primaryRole} photoUrl={photoUrl} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl px-4 pt-4 pb-28 lg:px-6 lg:pt-6 lg:pb-10">{children}</main>

      {/* Mobile bottom tabs */}
      <nav aria-label="Tabs" className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface lg:hidden">
        <ul className="grid h-16 grid-cols-5 items-center">
          {tabs.map((t, i) =>
            t === "plus" ? (
              <li key="plus" className="flex justify-center">
                <QuickActionSheet roles={roles} />
              </li>
            ) : (
              <li key={t.href + i}>
                <Link
                  href={t.href}
                  aria-current={isActive(pathname, t.href) ? "page" : undefined}
                  className={cn(
                    "flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium text-fg-muted",
                    isActive(pathname, t.href) && "text-primary",
                  )}
                >
                  <span className="relative">
                    <NavIcon name={t.icon} className="size-[22px]" />
                    <CountBadge n={badges?.[t.href]} className="absolute -top-1.5 -right-3 min-w-4 px-1 text-[10px] leading-4" />
                  </span>
                  {t.label}
                </Link>
              </li>
            ),
          )}
        </ul>
      </nav>
    </div>
  );
}
