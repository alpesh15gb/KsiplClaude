import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Previous / next links that keep the tab. */
export function Pager({ tab, param, page, pageCount }: { tab: string; param: string; page: number; pageCount: number }) {
  if (pageCount <= 1) return null;
  const href = (p: number) => `/devices?tab=${tab}&${param}=${p}`;
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3">
      {page > 1 ? (
        <Button asChild variant="secondary">
          <Link href={href(page - 1)}>
            <ChevronLeft /> Previous
          </Link>
        </Button>
      ) : (
        <span />
      )}
      <span className="tnum text-sm text-fg-muted">
        Page {page} of {pageCount}
      </span>
      {page < pageCount ? (
        <Button asChild variant="secondary">
          <Link href={href(page + 1)}>
            Next <ChevronRight />
          </Link>
        </Button>
      ) : (
        <span />
      )}
    </nav>
  );
}
