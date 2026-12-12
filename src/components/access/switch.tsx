"use client";

import { Switch as S } from "radix-ui";
import { cn } from "@/lib/utils";

/** On/off switch with its label and hint, 44px tap target. */
export function LabeledSwitch({
  id,
  label,
  hint,
  checked,
  onCheckedChange,
  disabled,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex min-h-11 items-start justify-between gap-4">
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="text-sm font-medium">{label}</span>
        {hint && (
          <span className="mt-0.5 block text-xs text-fg-muted">{hint}</span>
        )}
      </label>
      <S.Root
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        className={cn(
          "relative mt-0.5 inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full bg-border transition-colors disabled:opacity-50 data-[state=checked]:bg-primary",
        )}
      >
        <S.Thumb className="block size-6 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[22px]" />
      </S.Root>
    </div>
  );
}
