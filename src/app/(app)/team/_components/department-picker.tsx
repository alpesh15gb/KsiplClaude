"use client";

import { useRouter } from "next/navigation";
import { Select } from "@/components/ui/input";

/** MD/HR: whose team to see. Changing it reloads the list from the server. */
export function TeamViewPicker({
  value,
  departments,
  hasDirect,
  basePath = "/team",
}: {
  value: string;
  departments: { id: string; name: string }[];
  hasDirect: boolean;
  basePath?: string;
}) {
  const router = useRouter();
  return (
    <Select
      aria-label="Whose team to show"
      value={value}
      onChange={(e) => {
        const v = e.target.value;
        router.push(v === "direct" ? `${basePath}?scope=direct` : v === "all" ? `${basePath}?scope=all` : `${basePath}?scope=all&dept=${encodeURIComponent(v)}`);
      }}
      className="sm:w-72"
    >
      {hasDirect && <option value="direct">My direct reports</option>}
      <option value="all">Everyone in the company</option>
      <optgroup label="One department">
        {departments.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </optgroup>
    </Select>
  );
}
