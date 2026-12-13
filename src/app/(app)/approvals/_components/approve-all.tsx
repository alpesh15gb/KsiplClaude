"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { approveManyAction } from "../actions";

/** "Approve all" for the requests on screen that can be approved together. */
export function ApproveAllButton({ ids, names, heldBack }: { ids: string[]; names: string[]; heldBack: number }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  if (ids.length < 2) return null;

  const go = () =>
    start(async () => {
      try {
        const r = await approveManyAction({ requestIds: ids });
        if (!r.ok) {
          toast.error(r.error);
          return;
        }
        const { approved, failed } = r.data;
        if (failed.length) toast.error(`Approved ${approved}. ${failed.length} couldn't be approved: ${failed[0].error}`);
        else toast.success(`Approved ${approved} ${approved === 1 ? "request" : "requests"}.`);
        setOpen(false);
        router.refresh();
      } catch {
        toast.error("Couldn't save. Check your connection and try again.");
      }
    });

  const shown = names.slice(0, 4).join(", ") + (names.length > 4 ? ` and ${names.length - 4} more` : "");
  return (
    <>
      <Button variant="dark" onClick={() => setOpen(true)}>
        <CheckCheck /> Approve all {ids.length}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          title={`Approve ${ids.length} requests?`}
          description={`From ${shown}. Each person is told straight away.`}
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button disabled={pending} onClick={go}>
                <CheckCheck /> {pending ? "Approving…" : `Approve ${ids.length}`}
              </Button>
            </div>
          }
        >
          <p className="text-sm text-fg-muted">
            Only the requests on this page are approved.
            {heldBack > 0 && ` ${heldBack} ${heldBack === 1 ? "request needs" : "requests need"} a look one by one (payroll, or a punch from outside an allowed place), so ${heldBack === 1 ? "it stays" : "they stay"} waiting.`}
          </p>
        </SheetContent>
      </Sheet>
    </>
  );
}
