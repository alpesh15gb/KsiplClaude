"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { markAllReadAction } from "@/app/(app)/tasks/updates/actions";

export function MarkAllRead() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  return (
    <Button
      variant="secondary"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await markAllReadAction();
          if (r.ok) router.refresh();
          else toast.error(r.error ?? "Couldn't update. Try again.");
        })
      }
    >
      {pending ? "Marking…" : "Mark all as read"}
    </Button>
  );
}
