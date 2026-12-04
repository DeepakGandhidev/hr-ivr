import { adminPrisma } from "@pratibha/prisma";
import { writeAuditLog } from "@pratibha/shared";

/**
 * The free plan's end.
 *
 * Every signup starts on the free plan (the published trial: 15 days, half of
 * Starter's allowances). When it runs out the workspace goes to
 * pending_payment, where the only screen is "choose a plan and pay"; paying
 * makes it active again.
 *
 * A workspace that set up AutoPay during the free plan is left alone: the
 * renewal job charges its first month against the mandate at the trial's end,
 * and a refused debit takes the past_due path like any renewal. Locking it
 * while that debit is in flight would ask them to pay twice.
 */

interface TrialTenant {
  id: string;
  status: string;
  trialEndsAt: Date | null;
  isDemo?: boolean;
}

export function trialHasEnded(t: TrialTenant, now: Date = new Date()): boolean {
  return t.status === "trial" && !t.isDemo && !!t.trialEndsAt && t.trialEndsAt <= now;
}

async function paysByAutopay(tenantId: string): Promise<boolean> {
  const mandate = await adminPrisma.paymentMethod.findFirst({
    where: { provider: "cashfree", mandateStatus: "active", subscription: { tenantId } },
    select: { id: true },
  });
  return Boolean(mandate);
}

/**
 * End this workspace's free plan if it is due. Returns the status it now has.
 * Called on every portal request that loads the workspace, so the change is
 * exact to the minute, and hourly for workspaces nobody is signed in to.
 */
export async function endTrialIfDue(t: TrialTenant, now: Date = new Date()): Promise<string> {
  if (!trialHasEnded(t, now)) return t.status;
  if (await paysByAutopay(t.id)) return t.status;

  const moved = await adminPrisma.tenant.updateMany({
    where: { id: t.id, status: "trial" },
    data: { status: "pending_payment", previousStatus: "trial", statusChangedBy: "system", statusChangedAt: now },
  });
  if (moved.count) {
    await writeAuditLog(adminPrisma as never, {
      tenantId: t.id,
      actor: "system",
      action: "tenant.trial_ended",
      entity: "tenant",
      entityId: t.id,
      before: { status: "trial", trialEndsAt: t.trialEndsAt?.toISOString() },
      after: { status: "pending_payment" },
    }).catch((err) => console.error("[trial] audit entry failed", err));
  }
  return "pending_payment";
}

/** Hourly: every free plan that has run out, signed in or not. */
export async function endDueTrials(now: Date = new Date()): Promise<number> {
  const due = await adminPrisma.tenant.findMany({
    where: { status: "trial", isDemo: false, trialEndsAt: { lte: now } },
    select: { id: true, status: true, trialEndsAt: true, isDemo: true },
    take: 200,
  });
  let ended = 0;
  for (const t of due) {
    if ((await endTrialIfDue(t, now)) === "pending_payment") ended++;
  }
  return ended;
}
