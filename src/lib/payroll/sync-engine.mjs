// Copies packages/payroll-engine/src into src/lib/payroll/engine/ (the app vendors the engine
// so no npm dependency is needed; Turbopack only compiles files inside the app root).
//
//   node src/lib/payroll/sync-engine.mjs [path/to/packages/payroll-engine]
//
// The app's tsconfig targets ES2017, where BigInt literals (0n) are not allowed, so the copy
// rewrites them as BigInt(0). Nothing else changes. Never edit files under engine/ by hand:
// change the package, run its tests, then run this script.
import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(process.argv[2] ?? path.join(here, "../../../../packages/payroll-engine"));
const src = path.join(pkg, "src");
const dest = path.join(here, "engine");

rmSync(dest, { recursive: true, force: true });
cpSync(src, dest, { recursive: true });

let files = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".ts")) {
      const before = readFileSync(p, "utf8");
      const after = before.replace(/\b(\d[\d_]*)n\b/g, (_m, d) => `BigInt(${d.replace(/_/g, "")})`);
      const header = "// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.\n";
      writeFileSync(p, header + after);
      files++;
    }
  }
}
walk(dest);
console.log(`Copied ${files} engine files from ${src} to ${dest}`);
