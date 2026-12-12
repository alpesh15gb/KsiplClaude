import * as React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-[12px] border border-border bg-surface", className)} {...props} />;
}

/** Card header: title + optional "›" link (ui-guide §12.4). */
export function CardHeader({
  title,
  href,
  action,
  description,
  className,
}: {
  title: string;
  href?: string;
  action?: React.ReactNode;
  description?: string;
  className?: string;
}) {
  const inner = (
    <>
      <div className="min-w-0">
        <h3 className="text-[16px] leading-6 font-semibold lg:text-[15px]">{title}</h3>
        {description && <p className="text-xs text-fg-muted">{description}</p>}
      </div>
      {action}
      {href && !action && <ChevronRight className="size-5 text-fg-muted" aria-hidden />}
    </>
  );
  const cls = cn("flex items-center justify-between gap-3 px-4 pt-4", className);
  return href ? (
    <Link href={href} className={cn(cls, "hover:text-primary")}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

export function CardBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4", className)} {...props} />;
}
