import { runRenewals } from "@/lib/autopay";

/** Hourly: raise AutoPay renewals coming due and retry failed ones. */
export function startRenewals() {
  if (process.env.RENEWALS_DISABLED === "true") return;
  const run = () => void runRenewals().catch((err) => console.error("[autopay] renewal run failed", err));
  setTimeout(run, 60_000);
  setInterval(run, 3_600_000);
}
