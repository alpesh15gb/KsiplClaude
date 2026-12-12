import Link from "next/link";
import { ChevronLeft } from "lucide-react";

export function BackLink({ href = "/organization", label = "Organization" }: { href?: string; label?: string }) {
  return (
    <Link href={href} className="mb-1 inline-flex min-h-8 items-center gap-1 text-sm text-fg-muted hover:text-primary">
      <ChevronLeft className="size-4" aria-hidden /> {label}
    </Link>
  );
}
