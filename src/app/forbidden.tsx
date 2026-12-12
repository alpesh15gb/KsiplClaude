import Link from "next/link";
import { ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function Forbidden() {
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 p-6 text-center">
      <ShieldOff className="size-10 text-muted" strokeWidth={1.5} />
      <h1 className="text-lg font-semibold">You don&apos;t have access to this page</h1>
      <p className="max-w-sm text-sm text-fg-muted">Your role doesn&apos;t include it. If you need it for your work, ask HR/Admin.</p>
      <Button asChild variant="secondary">
        <Link href="/">Go to Home</Link>
      </Button>
    </div>
  );
}
