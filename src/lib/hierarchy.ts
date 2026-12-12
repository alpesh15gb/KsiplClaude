// Reporting hierarchy helpers. Pure functions over a list of {id, managerId}
// edges so they can be unit tested; DB loaders live in hierarchy-server.ts.

export type Edge = { id: string; managerId: string | null };

/** All employees below `rootId` (direct + indirect), excluding root. */
export function getReportingTree(edges: Edge[], rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const e of edges) {
    if (!e.managerId) continue;
    const arr = children.get(e.managerId) ?? [];
    arr.push(e.id);
    children.set(e.managerId, arr);
  }
  const out = new Set<string>();
  const stack = [...(children.get(rootId) ?? [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id) || id === rootId) continue;
    out.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return out;
}

/** Chain of managers above `id`, nearest first. Stops on a cycle. */
export function getManagerChain(edges: Edge[], id: string): string[] {
  const managerOf = new Map(edges.map((e) => [e.id, e.managerId]));
  const chain: string[] = [];
  const seen = new Set<string>([id]);
  let cur = managerOf.get(id) ?? null;
  while (cur && !seen.has(cur)) {
    chain.push(cur);
    seen.add(cur);
    cur = managerOf.get(cur) ?? null;
  }
  return chain;
}

/**
 * Would setting `employeeId`'s manager to `newManagerId` create a loop?
 * True when the new manager is the employee themself or sits below them.
 */
export function wouldCreateCycle(edges: Edge[], employeeId: string, newManagerId: string | null): boolean {
  if (!newManagerId) return false;
  if (newManagerId === employeeId) return true;
  return getReportingTree(edges, employeeId).has(newManagerId);
}

export type TreeNode<T> = T & { children: TreeNode<T>[] };

/** Build a forest (roots = no manager, or manager not in the set). */
export function buildForest<T extends Edge>(items: T[]): TreeNode<T>[] {
  const byId = new Map<string, TreeNode<T>>();
  for (const it of items) byId.set(it.id, { ...it, children: [] });
  const roots: TreeNode<T>[] = [];
  for (const node of byId.values()) {
    const parent = node.managerId ? byId.get(node.managerId) : undefined;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}
