import { setting } from "@pratibha/shared/settings-runtime";
import { runRenewals } from "@/lib/autopay";
import { endDueTrials } from "@/lib/trial";

/**
 * Hourly: end free plans that have run out (always), then raise AutoPay
 * renewals coming due and retry failed ones, unless switched off in the
 * admin panel.
 */
export function startRenewals() {
  if (process.env.RENEWALS_DISABLED === "true") return;
  const run = () => {
    void endDueTrials().catch((err) => console.error("[trial] ending free plans failed", err));
    if (!setting<boolean>("features.renewals_enabled")) return;
    void runRenewals().catch((err) => console.error("[autopay] renewal run failed", err));
  };
  setTimeout(run, 60_000);
  setInterval(run, 3_600_000);
}
