import { describe, expect, it } from "vitest";
import { buildForest, getManagerChain, getReportingTree, wouldCreateCycle, type Edge } from "@/lib/hierarchy";

// md
// ├── hr
// └── qs
//     ├── sup
//     │   ├── e1
//     │   └── e2
//     │       └── e3
//     └── e4
const edges: Edge[] = [
  { id: "md", managerId: null },
  { id: "hr", managerId: "md" },
  { id: "qs", managerId: "md" },
  { id: "sup", managerId: "qs" },
  { id: "e1", managerId: "sup" },
  { id: "e2", managerId: "sup" },
  { id: "e3", managerId: "e2" },
  { id: "e4", managerId: "qs" },
];

describe("getReportingTree", () => {
  it("returns everyone below, at any depth, excluding the root", () => {
    expect(getReportingTree(edges, "md")).toEqual(new Set(["hr", "qs", "sup", "e1", "e2", "e3", "e4"]));
    expect(getReportingTree(edges, "qs")).toEqual(new Set(["sup", "e1", "e2", "e3", "e4"]));
    expect(getReportingTree(edges, "sup")).toEqual(new Set(["e1", "e2", "e3"]));
  });
  it("is empty for a leaf or an unknown id", () => {
    expect(getReportingTree(edges, "e3").size).toBe(0);
    expect(getReportingTree(edges, "nobody").size).toBe(0);
  });
  it("terminates on bad data containing a cycle", () => {
    const loop: Edge[] = [
      { id: "a", managerId: "b" },
      { id: "b", managerId: "a" },
      { id: "c", managerId: "b" },
    ];
    expect(getReportingTree(loop, "a")).toEqual(new Set(["b", "c"]));
  });
});

describe("getManagerChain", () => {
  it("lists managers nearest first", () => {
    expect(getManagerChain(edges, "e3")).toEqual(["e2", "sup", "qs", "md"]);
    expect(getManagerChain(edges, "hr")).toEqual(["md"]);
    expect(getManagerChain(edges, "md")).toEqual([]);
  });
  it("stops on a cycle", () => {
    const loop: Edge[] = [
      { id: "a", managerId: "b" },
      { id: "b", managerId: "c" },
      { id: "c", managerId: "a" },
    ];
    expect(getManagerChain(loop, "a")).toEqual(["b", "c"]);
  });
});

describe("wouldCreateCycle", () => {
  it("rejects being your own manager", () => {
    expect(wouldCreateCycle(edges, "sup", "sup")).toBe(true);
  });
  it("rejects reporting to a direct report", () => {
    expect(wouldCreateCycle(edges, "sup", "e1")).toBe(true);
  });
  it("rejects reporting to someone deep below", () => {
    expect(wouldCreateCycle(edges, "md", "e3")).toBe(true);
    expect(wouldCreateCycle(edges, "qs", "e3")).toBe(true);
  });
  it("allows valid moves", () => {
    expect(wouldCreateCycle(edges, "e3", "hr")).toBe(false); // sideways
    expect(wouldCreateCycle(edges, "sup", "md")).toBe(false); // up
    expect(wouldCreateCycle(edges, "e4", "e2")).toBe(false); // into another branch
    expect(wouldCreateCycle(edges, "hr", null)).toBe(false); // become a root
  });
});

describe("buildForest", () => {
  it("nests children under their managers", () => {
    const roots = buildForest(edges);
    expect(roots.map((r) => r.id)).toEqual(["md"]);
    const md = roots[0];
    expect(md.children.map((c) => c.id).sort()).toEqual(["hr", "qs"]);
    const qs = md.children.find((c) => c.id === "qs")!;
    const sup = qs.children.find((c) => c.id === "sup")!;
    expect(sup.children.map((c) => c.id).sort()).toEqual(["e1", "e2"]);
    expect(sup.children.find((c) => c.id === "e2")!.children.map((c) => c.id)).toEqual(["e3"]);
  });

  it("treats people whose manager isn't in the set as roots (orphans)", () => {
    const subset = edges.filter((e) => ["sup", "e1", "e2", "e3", "hr"].includes(e.id));
    const roots = buildForest(subset);
    expect(roots.map((r) => r.id).sort()).toEqual(["hr", "sup"]);
    expect(roots.find((r) => r.id === "sup")!.children).toHaveLength(2);
  });

  it("treats a self-managed row as a root and keeps extra fields", () => {
    const roots = buildForest([{ id: "x", managerId: "x", name: "Odd" }]);
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({ id: "x", name: "Odd", children: [] });
  });

  it("returns an empty forest for no items", () => {
    expect(buildForest([])).toEqual([]);
  });
});
