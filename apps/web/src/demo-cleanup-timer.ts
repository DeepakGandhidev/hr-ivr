import { runDemoCleanup } from "@/lib/demo";

/** Hourly: homepage demos older than a day are closed and their workspaces erased. */
export function startDemoCleanup() {
  const run = () => void runDemoCleanup().catch((err) => console.error("[demo] cleanup failed", err));
  setTimeout(run, 90_000);
  setInterval(run, 3_600_000);
}
