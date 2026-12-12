// Helpers for the lazily loaded reporting tree. A node whose children list is
// shorter than its directCount still has children to fetch from the server.
import type { OrgNode } from "@/lib/services/hierarchy-core";

export const childrenLoaded = (n: OrgNode) => n.children.length >= n.directCount;

/** Fresh data wins, but keeps deeper levels already loaded on the client. */
export function mergeNode(old: OrgNode, fresh: OrgNode): OrgNode {
  if (!childrenLoaded(fresh) && childrenLoaded(old)) return { ...fresh, children: old.children };
  const oldKids = new Map(old.children.map((c) => [c.id, c]));
  return {
    ...fresh,
    children: fresh.children.map((c) => {
      const o = oldKids.get(c.id);
      return o ? mergeNode(o, c) : c;
    }),
  };
}

/** Replaces the node with `fresh.id` wherever it is (or adds it as a root). */
export function mergeIntoForest(forest: OrgNode[], fresh: OrgNode): OrgNode[] {
  let found = false;
  const walk = (n: OrgNode): OrgNode => {
    if (n.id === fresh.id) {
      found = true;
      return mergeNode(n, fresh);
    }
    if (n.children.length === 0) return n;
    let changed = false;
    const kids = n.children.map((c) => {
      const m = walk(c);
      if (m !== c) changed = true;
      return m;
    });
    return changed ? { ...n, children: kids } : n;
  };
  const next = forest.map(walk);
  return found ? next : [...next, fresh];
}
