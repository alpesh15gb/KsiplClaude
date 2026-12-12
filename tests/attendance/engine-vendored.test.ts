// The engine is vendored as compiled JS (src/lib/attendance/engine-pkg, see VENDORED.md). These checks catch a
// stale or partial copy: every name the app imports from it must exist, and when the package source is next to
// the app (the monorepo checkout) its exported names must match the copy.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const PKG = path.join(ROOT, "src/lib/attendance/engine-pkg");
const SOURCE = process.env.ATTENDANCE_ENGINE_SRC ?? "/mnt/project-files/hrms/packages/attendance-engine/src/index.ts";

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (p !== PKG) walk(p, out);
    } else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/** { file, values, types } for every `import { ... } from ".../engine-pkg/index.js"` in src/. */
function engineImports() {
  const res: { file: string; values: string[]; types: string[] }[] = [];
  const re = /import\s+(type\s+)?\{([^}]*)\}\s*from\s*["'][^"']*engine-pkg\/index\.js["']/g;
  for (const file of walk(path.join(ROOT, "src"))) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(re)) {
      const allType = !!m[1];
      const values: string[] = [];
      const types: string[] = [];
      for (const raw of m[2].split(",").map((s) => s.trim()).filter(Boolean)) {
        const isType = allType || raw.startsWith("type ");
        const name = raw.replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim();
        (isType ? types : values).push(name);
      }
      res.push({ file: path.relative(ROOT, file), values, types });
    }
  }
  return res;
}

/** Names exported by any declaration file of the vendored copy (types and values). */
function declaredNames(): Set<string> {
  const names = new Set<string>();
  const files: string[] = [];
  const visit = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) visit(p);
      else if (e.name.endsWith(".d.ts")) files.push(p);
    }
  };
  visit(PKG);
  const re = /export\s+(?:declare\s+)?(?:const|function|type|interface|class|enum|let|var)\s+([A-Za-z0-9_$]+)/g;
  for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(re)) names.add(m[1]);
  return names;
}

describe("vendored attendance engine", () => {
  const imports = engineImports();

  it("is imported by the compute worker and the wiring", () => {
    const files = imports.map((i) => i.file);
    expect(files).toContain("src/lib/services/attendance/compute.ts");
    expect(files).toContain("src/lib/attendance/engine.ts");
  });

  it("exports every runtime function the app imports", async () => {
    const mod = (await import("@/lib/attendance/engine-pkg/index.js")) as Record<string, unknown>;
    const missing = imports.flatMap((i) => i.values.filter((n) => !(n in mod)).map((n) => `${i.file}: ${n}`));
    expect(missing).toEqual([]);
    // The ones compute.ts and engine.ts call are functions (or the default policy object).
    for (const n of ["computeEmployeeRange", "assemblePunches", "addDays", "dateToWall", "createEbioWebhookHandler", "createRelayIngestHandler", "createMemoryNonceStore"]) {
      expect(typeof mod[n], n).toBe("function");
    }
    expect(typeof mod.DEFAULT_POLICY_RECORD).toBe("object");
  });

  it("declares every type the app imports", () => {
    const declared = declaredNames();
    const missing = imports.flatMap((i) => i.types.filter((n) => !declared.has(n)).map((n) => `${i.file}: ${n}`));
    expect(missing).toEqual([]);
  });

  it.skipIf(!existsSync(SOURCE))("matches the exported names of the package source", async () => {
    const vendored = Object.keys(await import("@/lib/attendance/engine-pkg/index.js")).sort();
    const source = Object.keys(await import(/* @vite-ignore */ SOURCE)).sort();
    expect(vendored.filter((n) => !source.includes(n)), "in the copy but no longer in the package").toEqual([]);
    expect(source.filter((n) => !vendored.includes(n)), "new in the package: refresh the copy (VENDORED.md)").toEqual([]);
  });
});
