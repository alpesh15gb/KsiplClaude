import path from "node:path";
import { defineConfig } from "vitest/config";
import { testEnv } from "./tests/helpers/env";

const root = __dirname;
const env = testEnv(root);
// The config process itself (and anything it spawns) also uses the test DB.
Object.assign(process.env, env);

export default defineConfig({
  resolve: {
    // `@/` -> src/ from tsconfig.json. Vite 8 does this natively (it replaces the
    // vite-tsconfig-paths plugin, which now only prints a deprecation notice).
    tsconfigPaths: true,
    alias: {
      // Next-only guard; harmless in unit tests.
      "server-only": path.join(root, "tests/helpers/empty.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    env,
    // DB tests share one database, so run files one after another.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
