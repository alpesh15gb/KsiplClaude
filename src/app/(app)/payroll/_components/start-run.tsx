"use client";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { ActionButton } from "@/components/payroll/client";
import { createRunAction } from "../actions";

export function StartRunButton({ month, label }: { month: string; label: string }) {
  const router = useRouter();
  return (
    <ActionButton
      label={label}
      pendingLabel="Starting…"
      icon={<Plus aria-hidden />}
      action={() => createRunAction({ month })}
      onDone={(r) => {
        if (r.ok) router.push(`/payroll/runs/${(r.data as { id: string }).id}`);
      }}
    />
  );
}
