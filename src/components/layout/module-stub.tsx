import { Hammer } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";

/** Placeholder for modules designed in sibling threads (docs/spec.md). */
export function ModuleStub({ title, description, planned }: { title: string; description: string; planned: string[] }) {
  return (
    <div>
      <PageHeader title={title} description={description} actions={<StatusPill tone="accent">Coming next</StatusPill>} />
      <Card className="p-6">
        <div className="flex items-start gap-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
            <Hammer className="size-5" />
          </span>
          <div>
            <h2 className="font-semibold">This module is being designed</h2>
            <p className="mt-1 text-sm text-fg-muted">The foundation (people, roles, hierarchy) is ready for it. Planned screens:</p>
            <ul className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              {planned.map((p) => (
                <li key={p} className="flex items-start gap-2">
                  <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />
                  {p}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>
    </div>
  );
}
