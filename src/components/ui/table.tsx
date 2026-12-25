import * as React from "react";
import { cn } from "@/lib/utils";

// Data table for web: grey header row, hairline rows, hover tint. On phones, pages should render a
// card list instead (see <ResponsiveList> pattern in employee/master pages).
// `stack`: on phones each row becomes a small card, one "label  value" line per cell (labels come from
// TD's `label`); the first cell is the row's title. Use it for lists people read on a phone.
export function Table({ className, stack, ...props }: React.TableHTMLAttributes<HTMLTableElement> & { stack?: boolean }) {
  return (
    <div className={cn("w-full overflow-x-auto", stack && "table-stack")}>
      <table className={cn("w-full border-collapse text-sm", className)} {...props} />
    </div>
  );
}
export function THead(props: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className="sticky top-0 z-[1] bg-subtle" {...props} />;
}
export function TBody(props: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody {...props} />;
}
export function TR({ className, ...props }: React.HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("border-b border-border last:border-0 hover:bg-primary-soft/30", className)} {...props} />;
}
export function TH({ className, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return <th className={cn("h-11 px-4 text-left text-[13px] font-semibold whitespace-nowrap text-fg", className)} {...props} />;
}
export function TD({ className, label, ...props }: React.TdHTMLAttributes<HTMLTableCellElement> & { label?: string }) {
  return <td data-label={label} className={cn("h-14 px-4 align-middle text-[13.5px]", className)} {...props} />;
}
