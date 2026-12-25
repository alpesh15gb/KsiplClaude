import * as React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-[10px] border border-border bg-surface shadow-card", className)} {...props} />;
}

/**
 * Card header row: title on the left, an action (filter, link, button) on the right,
 * with a hairline under it. `href` adds a "View all" link.
 */
export function CardHeader({
  title,
  href,
  action,
  description,
  icon,
  divided = true,
  className,
}: {
  title: string;
  href?: string;
  action?: React.ReactNode;
  description?: string;
  icon?: React.ReactNode;
  /** Draw the hairline under the header (default on). */
  divided?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 lg:px-5", divided && "border-b border-border", className)}>
      <div className="flex min-w-0 flex-1 basis-48 items-center gap-2.5">
        {icon}
        <div className="min-w-0">
          <h3 className="text-[16px] leading-6 font-semibold lg:truncate lg:text-[15px]">{title}</h3>
          {description && <p className="mt-0.5 text-xs leading-[18px] text-fg-muted">{description}</p>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {action}
        {href && (
          <Link href={href} className="inline-flex items-center gap-0.5 text-[13px] font-medium text-fg-muted hover:text-primary">
            View all <ChevronRight className="size-4" aria-hidden />
          </Link>
        )}
      </div>
    </div>
  );
}

export function CardBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4 lg:p-5", className)} {...props} />;
}

export function CardFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex items-center gap-2 border-t border-border px-4 py-3 lg:px-5", className)} {...props} />;
}
