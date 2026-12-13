import { Card } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { ROLE_DESCRIPTION } from "@/lib/rbac";
import { roleSummaries } from "@/lib/services/access-shared";

/** "Who can see what": every role's permissions in plain words, grouped by module. Read-only. */
export function RolesExplainer() {
  const roles = roleSummaries();
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-fg-muted">
        A person&apos;s access is everything their roles allow, added together,
        plus any extra access below. Nobody loses their own self-service because
        of another role.
      </p>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {roles.map((r) => (
          <Card key={r.role} className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[16px] font-semibold">{r.label}</h3>
              {r.derived && <StatusPill tone="neutral">Automatic</StatusPill>}
            </div>
            <p className="mt-1 text-sm text-fg-muted">
              {ROLE_DESCRIPTION[r.role]}
            </p>
            <dl className="mt-3 flex flex-col gap-3">
              {r.modules.map((m) => (
                <div key={m.module}>
                  <dt className="text-xs font-semibold tracking-wide text-fg-muted uppercase">
                    {m.module}
                  </dt>
                  <dd>
                    <ul className="mt-1 space-y-1 text-sm">
                      {m.items.map((i) => (
                        <li key={i} className="flex gap-2">
                          <span
                            className="mt-2 size-1.5 shrink-0 rounded-full bg-primary"
                            aria-hidden
                          />
                          {i}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
              ))}
            </dl>
            {r.notes.length > 0 && (
              <ul className="mt-3 space-y-1 border-t border-border pt-3 text-xs text-fg-muted">
                {r.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}
