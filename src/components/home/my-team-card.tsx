"use client";

import * as React from "react";
import Link from "next/link";
import { Users } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import type { PersonLite } from "@/lib/services/home";
import { CardEmpty, Divided, PersonLink } from "./parts";

const SHOW = 8;

/** Home "My team": direct reports, with a switch to everyone below for supervisors who have managers under them. */
export function MyTeamSwitchCard({
  team,
}: {
  team: { headcount: number; reports: PersonLite[]; canSwitch: boolean; allCount: number; allReports: PersonLite[] };
}) {
  const [scope, setScope] = React.useState<"direct" | "all">("direct");
  const all = scope === "all" && team.canSwitch;
  const people = all ? team.allReports : team.reports;
  const count = all ? team.allCount : team.headcount;
  const href = all ? "/team?scope=all" : "/team";

  return (
    <Card>
      <CardHeader
        title="My team"
        description={
          all
            ? `${count} ${count === 1 ? "person" : "people"} below you`
            : `${team.headcount} ${team.headcount === 1 ? "person reports" : "people report"} to you`
        }
        href={href}
      />
      {team.canSwitch && (
        <div className="px-4 pt-3">
          <Segmented
            label="Whose team to show"
            value={scope}
            className="w-full sm:w-auto"
            items={[
              { key: "direct", label: "Direct reports", onSelect: () => setScope("direct") },
              { key: "all", label: "Everyone below me", onSelect: () => setScope("all") },
            ]}
          />
        </div>
      )}
      {people.length === 0 ? (
        <CardEmpty icon={Users} text="Nobody reports to you right now." />
      ) : (
        <Divided className="pt-2">
          {people.slice(0, SHOW).map((p) => (
            <PersonLink key={p.id} person={p} />
          ))}
          {count > SHOW && (
            <Link href={href} className="flex min-h-11 items-center px-4 text-sm font-medium text-primary hover:underline">
              View all {count}
            </Link>
          )}
        </Divided>
      )}
    </Card>
  );
}
