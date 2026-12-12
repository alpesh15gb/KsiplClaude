// The built-in scheduler: started from instrumentation.ts when the server boots.
// Once a minute it calls this server's own /api/integrations/jobs/tick with a
// per-process key, so the jobs run inside the app with nothing to set up. The
// tick itself takes a database lock, so several servers can all run this safely.
import { internalJobsKey } from "./keys";

const G = globalThis as typeof globalThis & { __hrmsSchedulerStarted?: boolean };
const EVERY_MS = 60_000;
const FIRST_AFTER_MS = 20_000;

export function startInternalScheduler() {
  if (G.__hrmsSchedulerStarted) return;
  G.__hrmsSchedulerStarted = true;
  const key = internalJobsKey();
  const base = (process.env.JOBS_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/$/, "");
  const url = `${base}/api/integrations/jobs/tick`;
  let running = false;
  let failures = 0;

  const tick = async () => {
    if (running) return; // the previous tick is still going (for example a long nightly close)
    running = true;
    try {
      const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${key}` }, cache: "no-store" });
      if (res.status !== 200 && res.status !== 409) throw new Error(`tick answered ${res.status}`);
      if (failures) console.info("[jobs] scheduler is working again");
      failures = 0;
    } catch (e) {
      failures++;
      // Log the first failure and then every 30th, so a down database doesn't flood the log.
      if (failures === 1 || failures % 30 === 0) console.error(`[jobs] scheduled tick failed (${failures}x): ${e instanceof Error ? e.message : e}`);
    } finally {
      running = false;
    }
  };

  setTimeout(() => {
    void tick();
    setInterval(() => void tick(), EVERY_MS).unref?.();
  }, FIRST_AFTER_MS).unref?.();
  console.info(`[jobs] built-in scheduler on: every minute via ${url}`);
}
