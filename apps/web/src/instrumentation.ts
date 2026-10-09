/** Starts the screening queue runner and AutoPay renewals, on the Node server only. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScreeningQueue } = await import("./screening-queue-timer");
    startScreeningQueue();
    const { startRenewals } = await import("./renewal-timer");
    startRenewals();
  }
}
