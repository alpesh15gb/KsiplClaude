import Link from "next/link";
import { Check, ChevronRight } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import type { PersonLite } from "@/lib/services/home";

/** Avatar + name + designation, tappable into the profile. */
export function PersonLink({ person, meta, sub }: { person: PersonLite; meta?: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <Link href={`/people/${person.id}`} className="flex min-h-14 items-center gap-3 rounded-[8px] px-4 py-2 hover:bg-subtle">
      <Avatar name={person.name} src={person.photoUrl} size={36} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{person.name}</div>
        <div className="truncate text-xs text-fg-muted">{sub ?? ([person.designation, person.department].filter(Boolean).join(" · ") || "—")}</div>
      </div>
      {meta && <div className="shrink-0 text-xs text-fg-muted">{meta}</div>}
    </Link>
  );
}

/**
 * A number that links to the pre-filtered list (ui-guide §5.4). Zero shows a
 * quiet tick instead of "0".
 */
export function CountLink({
  label,
  value,
  href,
  tone = "warning",
  zeroText = "All set",
}: {
  label: string;
  value: number;
  href: string;
  tone?: "warning" | "danger" | "primary";
  zeroText?: string;
}) {
  const toneCls = tone === "danger" ? "text-danger" : tone === "primary" ? "text-primary" : "text-warning";
  return (
    <Link href={href} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-subtle">
      <div className="min-w-0 flex-1 text-sm">{label}</div>
      {value === 0 ? (
        <span className="inline-flex items-center gap-1 text-xs text-success">
          <Check className="size-4" aria-hidden /> {zeroText}
        </span>
      ) : (
        <span className={cn("tnum text-lg font-semibold", toneCls)}>{value}</span>
      )}
      <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
    </Link>
  );
}

/** One-line explanation + optional action (ui-guide §10), sized for a card. */
export function CardEmpty({ icon: Icon, text, action }: { icon?: LucideIcon; text: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
      {Icon && <Icon className="size-8 text-muted" strokeWidth={1.5} aria-hidden />}
      <p className="max-w-xs text-sm text-fg-muted">{text}</p>
      {action}
    </div>
  );
}

export function Divided({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("divide-y divide-border pb-2", className)}>{children}</div>;
}
