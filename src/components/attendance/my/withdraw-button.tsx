"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import { withdrawRegularisationAction } from "@/app/(app)/attendance/actions";

/** Withdraw a pending fix, after a confirmation that names it. */
export function WithdrawButton({ id, what, onDone }: { id: string; what: string; onDone?: () => void }) {
  const [open, setOpen] = React.useState(false);
  const router = useRouter();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant="ghost" size="sm" className="text-danger hover:bg-danger-soft hover:text-danger">
          <Undo2 /> Withdraw
        </Button>
      }
      title="Withdraw this request?"
      description={<>Your request ({what}) will be withdrawn and your approver won&apos;t see it any more. The day stays as it is now.</>}
      confirmLabel="Withdraw request"
      danger
      onConfirm={async () => {
        try {
          const r = await withdrawRegularisationAction({ id });
          if (r.ok) {
            toast.success(r.message ?? "Withdrawn.");
            setOpen(false);
            onDone?.();
            router.refresh();
          } else toast.error(r.error);
        } catch {
          toast.error("Couldn't withdraw. Check your connection and try again.");
        }
      }}
    />
  );
}
