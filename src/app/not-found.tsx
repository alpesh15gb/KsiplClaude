import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-semibold">We couldn&apos;t find that page</h1>
      <p className="text-sm text-fg-muted">It may have been moved, or the link is wrong.</p>
      <Button asChild variant="secondary">
        <Link href="/">Go to Home</Link>
      </Button>
    </div>
  );
}
