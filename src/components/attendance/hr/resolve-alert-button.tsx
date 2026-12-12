"use client";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { resolveAlertAction } from "@/app/(app)/attendance/alerts/actions";
import { NoteDialog } from "./note-dialog";

export function ResolveAlertButton({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  return (
    <NoteDialog
      trigger={<Button variant="secondary" size="sm"><Check aria-hidden /> Mark as handled</Button>}
      title="Mark this alert as handled?"
      description={<>“{title}” moves out of the open list. Add a note so others know what you did.</>}
      label="Note (optional)"
      placeholder="For example: spoke to the employee, phone's location app removed"
      confirmLabel="Mark as handled"
      maxLength={300}
      onConfirm={async (note) => {
        try {
          const r = await resolveAlertAction(id, note);
          if (!r.ok) return r.error;
          toast.success(r.message ?? "Alert cleared.");
          router.refresh();
          return null;
        } catch {
          return "Couldn't reach the server. Check your connection and try again.";
        }
      }}
    />
  );
}
