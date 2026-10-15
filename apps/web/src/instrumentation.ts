/**
 * On the Node server only: load platform settings first (so everything after
 * starts with the admin panel's values), then the screening queue runner and
 * AutoPay renewals.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startPlatformSettings } = await import("./lib/settings-runtime");
    await startPlatformSettings();
    const { startScreeningQueue } = await import("./screening-queue-timer");
    startScreeningQueue();
    const { startRenewals } = await import("./renewal-timer");
    startRenewals();
    const { startSaarthiKeepAlive } = await import("./saarthi-keepalive");
    startSaarthiKeepAlive();
  }
}
