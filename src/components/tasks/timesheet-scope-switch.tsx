// Self / Team switch on the timesheet screens, for people who fill their own
// timesheet and also look after a team (supervisors, managers, HR). Their own
// sheet is approved by the level above them, never by themselves.
import { Segmented } from "@/components/ui/segmented";

export function TimesheetScopeSwitch({ value, week }: { value: "self" | "team"; week?: string }) {
  const q = week ? `?week=${week}` : "";
  return (
    <Segmented
      label="Whose timesheet"
      value={value}
      items={[
        { key: "self", label: "Self", href: `/timesheets${q}` },
        { key: "team", label: "Team", href: `/timesheets/team${q}` },
      ]}
    />
  );
}
