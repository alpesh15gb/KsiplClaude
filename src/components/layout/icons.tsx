import {
  Home, User, ListChecks, Kanban, CalendarCheck, Inbox, Users, Fingerprint, Plane, Clock, IndianRupee,
  Laptop, BarChart3, Network, ListTodo, Building2, MapPin, Layers, BadgeCheck, GitFork, Database, Cpu,
  Shield, Plus, ScrollText, Settings, HardHat, FileText, Receipt, MessageSquare, type LucideIcon,
} from "lucide-react";

export const ICONS: Record<string, LucideIcon> = {
  home: Home, user: User, "list-checks": ListChecks, kanban: Kanban, "calendar-check": CalendarCheck,
  inbox: Inbox, users: Users, fingerprint: Fingerprint, plane: Plane, clock: Clock,
  "indian-rupee": IndianRupee, laptop: Laptop, "hard-hat": HardHat, "file-text": FileText, receipt: Receipt, "bar-chart": BarChart3, network: Network,
  "list-todo": ListTodo, building: Building2, "map-pin": MapPin, layers: Layers, badge: BadgeCheck,
  "git-fork": GitFork, database: Database, cpu: Cpu, shield: Shield, plus: Plus, scroll: ScrollText, settings: Settings,
  "message-square": MessageSquare,
};

export function NavIcon({ name, className }: { name: string; className?: string }) {
  const I = ICONS[name] ?? Home;
  return <I className={className} aria-hidden />;
}
