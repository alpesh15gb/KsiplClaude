"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Dialog as D } from "radix-ui";
import { KeyRound, Menu, Plus, X, Search, Bell, LogOut, UserCircle, Moon, Sun, PanelLeftClose, PanelLeftOpen, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { navFor, isSettingsPath, MOBILE_TABS, QUICK_ACTIONS } from "@/lib/nav";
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
    <span className={cn("inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] leading-5 font-semibold text-white tabular-nums", className)}>
      {n > 99 ? "99+" : n}
    </span>
  );
}

function SidebarNav({
  roles,
  pathname,
  onNavigate,
  badges,
  collapsed,
}: {
  roles: AppRole[];
  pathname: string;
  onNavigate?: () => void;
  badges?: Record<string, number>;
  collapsed?: boolean;
}) {
  const groups = navFor(roles);
  // Longest matching href wins so /team/attendance doesn't also light up /team.
  const all = groups.flatMap((g) => g.items.map((i) => i.href));
  const active = isSettingsPath(pathname) ? "/settings" : all.filter((h) => isActive(pathname, h)).sort((a, b) => b.length - a.length)[0];
  const [closed, setClosed] = React.useState<Record<string, boolean>>({});
  return (
    <nav aria-label="Main" className="flex flex-col gap-5">
      {groups.map((g) => {
        const isClosed = !collapsed && g.label && closed[g.key] && !g.items.some((i) => i.href === active);
        return (
          <div key={g.key} className="flex flex-col gap-0.5">
            {g.label &&
              (collapsed ? (
                <div className="mx-auto mb-1 h-px w-6 bg-border" aria-hidden />
              ) : (
                <button
                  type="button"
                  onClick={() => setClosed((c) => ({ ...c, [g.key]: !c[g.key] }))}
                  aria-expanded={!isClosed}
                  className="flex items-center justify-between px-3 pb-1.5 text-[11px] font-semibold tracking-wider text-muted uppercase hover:text-fg-muted"
                >
                  {g.label}
                  <ChevronDown className={cn("size-3.5 transition-transform", isClosed && "-rotate-90")} aria-hidden />
                </button>
              ))}
            {!isClosed &&
              g.items.map((item) => {
                const on = active === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    title={collapsed ? item.label : undefined}
                    aria-current={on ? "page" : undefined}
                    className={cn(
                      "relative flex h-10 items-center gap-3 rounded-[6px] px-3 text-[14px] text-fg-muted transition-colors hover:bg-subtle hover:text-fg",
                      collapsed && "justify-center px-0",
                      on && "bg-primary-soft font-semibold text-primary hover:bg-primary-soft hover:text-primary",
                    )}
                  >
                    <NavIcon name={item.icon} className="size-[18px] shrink-0" />
                    {collapsed ? (
                      badges?.[item.href] ? <span className="absolute top-1.5 right-2 size-2 rounded-full bg-primary" aria-hidden /> : null
                    ) : (
                      <>
                        <span className="flex-1 truncate">{item.label}</span>
                        <CountBadge n={badges?.[item.href]} />
                      </>
                    )}
                    {collapsed && <span className="sr-only">{item.label}</span>}
                    {badges?.[item.href] ? <span className="sr-only">, {badges[item.href]} waiting</span> : null}
                  </Link>
                );
              })}
          </div>
        );
      })}
    </nav>
  );
}

function CompanyMark({ name, compact }: { name: string; compact?: boolean }) {
  const abbr = name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <Link href="/" className={cn("flex min-w-0 items-center gap-2.5", compact && "justify-center")}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[6px] bg-primary text-[13px] font-bold text-white shadow-sm">{abbr}</span>
      {!compact && (
        <span className="min-w-0">
          <span className="block truncate text-[15px] leading-5 font-bold">{name}</span>
          <span className="block text-[11px] leading-4 text-fg-muted">PeopleNexa</span>
        </span>
      )}
    </Link>
  );
}

function ProfileMenu({ userName, role, designation, photoUrl }: { userName: string; role: AppRole; designation: string | null; photoUrl: string | null }) {
  return (
    <Dropdown>
      <DropdownTrigger className="flex items-center gap-2.5 rounded-full p-0.5 focus-visible:ring-2 focus-visible:ring-primary/40 lg:rounded-[6px] lg:py-1 lg:pr-2 lg:pl-1" aria-label="Profile menu">
        <Avatar name={userName} src={photoUrl} size={36} />
        <span className="hidden min-w-0 text-left lg:block">
          <span className="block max-w-36 truncate text-[13px] leading-4 font-semibold">{userName}</span>
          <span className="block max-w-36 truncate text-[11px] leading-4 text-fg-muted">{ROLE_LABEL[role]}</span>
        </span>
        <ChevronDown className="hidden size-4 text-fg-muted lg:block" aria-hidden />
      </DropdownTrigger>
      <DropdownContent className="w-64">
        <div className="flex items-center gap-3 px-3 py-2.5">
          <Avatar name={userName} src={photoUrl} size={40} />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{userName}</div>
            <div className="truncate text-xs text-fg-muted">{designation ?? ROLE_LABEL[role]}</div>
          </div>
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
        <DropdownSeparator />
        <DropdownItem onSelect={() => logoutAction()} className="text-danger">
          <LogOut /> Sign out
        </DropdownItem>
      </DropdownContent>
    </Dropdown>
  );
}

// Small browser-only settings (theme, collapsed menu) read through
// useSyncExternalStore so the server render and first paint agree.
const PREF_EVENT = "hrms-pref";
function subscribePref(cb: () => void) {
  window.addEventListener(PREF_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(PREF_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}
function readPref(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
  window.dispatchEvent(new Event(PREF_EVENT));
}
function usePref(key: string) {
  return React.useSyncExternalStore(subscribePref, () => readPref(key), () => null);
}

function useTheme() {
  const dark = usePref("hrms-theme") === "dark";
  const toggle = () => {
    document.documentElement.classList.toggle("dark", !dark);
    writePref("hrms-theme", dark ? "light" : "dark");
  };
  return { dark, toggle };
}

function TopSearch() {
  const ref = React.useRef<HTMLInputElement>(null);
  const router = useRouter();
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "/") {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <form
      role="search"
      className="relative w-full max-w-sm"
      onSubmit={(e) => {
        e.preventDefault();
        const q = ref.current?.value.trim();
        router.push(q ? `/people?q=${encodeURIComponent(q)}` : "/people");
      }}
    >
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <input
        ref={ref}
        name="q"
        aria-label="Search people"
        placeholder="Search people by name, code or mobile"
        className="h-[38px] w-full rounded-[6px] border border-input bg-surface pr-16 pl-9 text-sm placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/15 focus:outline-none"
      />
      <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded-[4px] border border-border bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-fg-muted">
        CTRL + /
      </kbd>
    </form>
  );
}

function QuickActionSheet({ roles }: { roles: AppRole[] }) {
  const actions = QUICK_ACTIONS.filter((a) => !a.roles || a.roles.some((r) => roles.includes(r)));
  return (
    <D.Root>
      <D.Trigger
        aria-label="Quick actions"
        className="-mt-6 flex size-14 items-center justify-center rounded-full bg-primary text-white shadow-lg shadow-primary/30 ring-4 ring-surface"
      >
        <Plus className="size-7" />
      </D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-navy/50" />
        <D.Content className="pb-safe fixed inset-x-0 bottom-0 z-50 rounded-t-[16px] bg-surface p-4">
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-border" aria-hidden />
          <D.Title className="mb-3 text-base font-semibold">Quick actions</D.Title>
          <D.Description className="sr-only">Common requests</D.Description>
          <div className="grid grid-cols-3 gap-3">
            {actions.map((a) => (
              <D.Close asChild key={a.href + a.label}>
                <Link href={a.href} className="flex flex-col items-center gap-2 rounded-[10px] border border-border p-3 text-center text-xs font-medium hover:border-primary/40 hover:bg-primary-soft/40">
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
  const collapsed = usePref("hrms-sidebar") === "collapsed";
  const { dark, toggle } = useTheme();
  const tabs = MOBILE_TABS[primaryRole];
  // The bell opens the Approvals inbox, so only show it to people who can open that page.
  const showBell = navFor(roles).some((g) => g.items.some((i) => i.href === "/approvals"));

  const toggleCollapsed = () => writePref("hrms-sidebar", collapsed ? "open" : "collapsed");

  return (
    <div className={cn("min-h-dvh bg-app", collapsed ? "lg:pl-[76px]" : "lg:pl-[252px]")}>
      {/* Desktop sidebar */}
      <aside className={cn("fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-border bg-surface transition-[width] lg:flex", collapsed ? "w-[76px]" : "w-[252px]")}>
        <div className={cn("flex h-[68px] shrink-0 items-center border-b border-border", collapsed ? "justify-center px-2" : "px-5")}>
          <CompanyMark name={companyName} compact={collapsed} />
        </div>
        <div className={cn("flex-1 overflow-y-auto py-5", collapsed ? "px-3" : "px-4")}>
          <SidebarNav roles={roles} pathname={pathname} badges={badges} collapsed={collapsed} />
        </div>
      </aside>

      {/* Top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-surface px-3 lg:h-[68px] lg:gap-3 lg:px-6">
        <D.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
          <D.Trigger className="rounded-md p-2 text-fg-muted hover:bg-subtle lg:hidden" aria-label="Open menu">
            <Menu className="size-5" />
          </D.Trigger>
          <D.Portal>
            <D.Overlay className="fixed inset-0 z-50 bg-navy/50" />
            <D.Content className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-surface shadow-xl">
              <D.Title className="sr-only">Menu</D.Title>
              <D.Description className="sr-only">All sections</D.Description>
              <div className="flex h-14 items-center justify-between border-b border-border px-4">
                <CompanyMark name={companyName} />
                <D.Close className="rounded-md p-2 text-fg-muted" aria-label="Close menu">
                  <X className="size-5" />
                </D.Close>
              </div>
              <div className="flex-1 overflow-y-auto px-4 py-4">
                <SidebarNav roles={roles} pathname={pathname} badges={badges} onNavigate={() => setDrawerOpen(false)} />
              </div>
            </D.Content>
          </D.Portal>
        </D.Root>

        <button
          type="button"
          onClick={toggleCollapsed}
          className="hidden rounded-md p-2 text-fg-muted hover:bg-subtle hover:text-fg lg:inline-flex"
          aria-label={collapsed ? "Expand menu" : "Collapse menu"}
        >
          {collapsed ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}
        </button>

        <div className="min-w-0 flex-1 truncate text-[15px] font-bold lg:hidden">{companyName}</div>

        <div className="hidden flex-1 lg:block">
          <TopSearch />
        </div>

        <div className="ml-auto flex items-center gap-1 lg:gap-2">
          <button type="button" onClick={toggle} className="rounded-[6px] p-2 text-fg-muted hover:bg-subtle hover:text-fg" aria-label={dark ? "Use light mode" : "Use dark mode"}>
            {dark ? <Sun className="size-5" /> : <Moon className="size-5" />}
          </button>
          {showBell && (
          <Link
            href="/approvals"
            className="relative rounded-[6px] p-2 text-fg-muted hover:bg-subtle hover:text-fg"
            aria-label={badges?.["/approvals"] ? `Approvals, ${badges["/approvals"]} waiting` : "Approvals"}
          >
            <Bell className="size-5" />
            {badges?.["/approvals"] ? <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary ring-2 ring-surface" aria-hidden /> : null}
          </Link>
          )}
          <div className="mx-1 hidden h-7 w-px bg-border lg:block" aria-hidden />
          <ProfileMenu userName={userName} role={primaryRole} designation={designation} photoUrl={photoUrl} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] px-4 pt-4 pb-28 lg:px-6 lg:pt-6 lg:pb-10">{children}</main>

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
