// Runs once before all test files: applies migrations to the TEST database.
import { execSync } from "node:child_process";
import path from "node:path";
import { testEnv } from "./helpers/env";

export default function setup() {
  const root = path.resolve(__dirname, "..");
  const env = testEnv(root);
  execSync("npx prisma migrate deploy", {
    cwd: root,
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: env.TEST_DATABASE_URL },
  });
}
