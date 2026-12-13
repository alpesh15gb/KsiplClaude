"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, House } from "lucide-react";
import { NAV_GROUPS, SETTINGS_ITEMS, SECTION_LABEL } from "@/lib/nav";

const ALL = [
  ...NAV_GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, section: g.key === "main" || g.key === "Workforce" ? null : SECTION_LABEL[g.key] }))),
  ...SETTINGS_ITEMS.map((i) => ({ ...i, section: "Settings" })),
];

/** Home › Section › Page, worked out from the URL and the menu. */
export function Breadcrumbs({ title }: { title: string }) {
  const pathname = usePathname() ?? "/";
  if (pathname === "/") return null;
  const match = ALL.filter((i) => i.href !== "/" && (pathname === i.href || pathname.startsWith(i.href + "/"))).sort(
    (a, b) => b.href.length - a.href.length,
  )[0];
  const crumbs: { label: string; href?: string }[] = [];
  if (match?.section) crumbs.push({ label: match.section, href: match.section === "Settings" ? "/settings" : undefined });
  if (match && match.label !== title && match.href !== pathname) crumbs.push({ label: match.label, href: match.href });
  return (
    <nav aria-label="Breadcrumb" className="mb-1 hidden items-center gap-1 text-[13px] text-fg-muted sm:flex">
      <Link href="/" className="hover:text-primary" aria-label="Home">
        <House className="size-3.5" aria-hidden />
      </Link>
      {crumbs.map((c) => (
        <span key={c.label} className="flex items-center gap-1">
          <ChevronRight className="size-3.5 text-muted" aria-hidden />
          {c.href ? (
            <Link href={c.href} className="hover:text-primary">
              {c.label}
            </Link>
          ) : (
            <span>{c.label}</span>
          )}
        </span>
      ))}
      <ChevronRight className="size-3.5 text-muted" aria-hidden />
      <span className="truncate text-fg">{title}</span>
    </nav>
  );
}
