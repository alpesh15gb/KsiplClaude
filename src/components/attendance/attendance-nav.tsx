"use client";
// Section tabs across the attendance pages (links, so each tab is its own URL and server page).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export type AttendanceNavItem = { href: string; label: string; badge?: number };

export function AttendanceNav({ items }: { items: AttendanceNavItem[] }) {
  const path = usePathname();
  if (items.length < 2) return null;
  const active = (href: string) => (href === "/attendance" ? path === "/attendance" : path === href || path.startsWith(`${href}/`));
  return (
    <nav aria-label="Attendance sections" className="-mx-4 mb-5 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={active(i.href) ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex h-11 shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 text-sm font-medium text-fg-muted hover:text-fg",
            active(i.href) && "border-primary text-primary",
          )}
        >
          {i.label}
          {i.badge ? <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold leading-5 text-white tabular-nums">{i.badge}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
