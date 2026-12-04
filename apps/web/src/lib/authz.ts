import { createClient } from "@/lib/supabase/server";
import { noteSessionOrigin } from "@/lib/session-origin";
import { adminPrisma, withTenant } from "@pratibha/prisma";
import { Action, AppError, can, ForbiddenError, logAuthzDenial, TenantMismatchError, UnauthorizedError, UserRole } from "@pratibha/shared";
import type { User, Tenant, Plan, TrialConfig, PrismaClient } from "@pratibha/prisma";
import { settingText } from "@pratibha/shared/settings-runtime";
import { currentTrial } from "@/lib/pricing";
import { endTrialIfDue, trialHasEnded } from "@/lib/trial";

/**
 * The workspace, with the exact plan version it is on (a price change
 * grandfathers, so this is not necessarily the newest version) and, while on
 * trial, the live trial allowances.
 */
export type TenantWithPlan = Tenant & { plan: Plan; trial: TrialConfig | null };

export interface RequestContext {
  user: User;
  tenant: TenantWithPlan;
}

/** Statuses in which nobody may use the workspace: suspended, or held for deletion. */
export const PAUSED_STATUSES = ["suspended", "deleted_pending", "deleted"] as const;

/** Copy string, verbatim: the notice members see while their workspace is paused. */
export const WORKSPACE_PAUSED_NOTICE = "This workspace is paused. Write to start@pratibha.tech to resolve it.";

/** The same notice, naming the support address set in the admin panel (Brand, Contact). */
export function workspacePausedNotice(): string {
  return `This workspace is paused. Write to ${settingText("brand.support_email", "start@pratibha.tech")} to resolve it.`;
}

export class WorkspacePausedError extends AppError {
  constructor() {
    super("WORKSPACE_PAUSED", workspacePausedNotice(), 423);
  }
}

export async function getSessionUser() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

export async function requireAuth(): Promise<{ authUserId: string; email: string }> {
  const authUser = await getSessionUser();
  if (!authUser) {
    throw new UnauthorizedError();
  }
  return { authUserId: authUser.id, email: authUser.email! };
}

/** Refused until the first month is paid; the activation screen is the way in. */
export class PaymentRequiredError extends AppError {
  constructor() {
    super("PAYMENT_REQUIRED", "Activate your workspace by paying for the first month.", 402);
  }
}

/** What an unpaid workspace may still do: see and pay for its subscription. */
const UNPAID_ACTIONS: readonly Action[] = [Action.billingRead, Action.billingManage];

export async function loadTenantContext(
  tenantSlug: string,
  opts: { allowUnpaid?: boolean } = {}
): Promise<RequestContext> {
  const { authUserId } = await requireAuth();

  // Session bootstrap: which tenant does this slug name, and does the signed-in
  // user belong to it? Neither question can be answered from inside a tenant
  // context, so these two reads deliberately use the unfiltered client. The
  // tenant match is enforced immediately below, and every subsequent query runs
  // through withTenant() under RLS.
  const found = await adminPrisma.tenant.findUnique({ where: { slug: tenantSlug }, include: { plan: true } });
  if (!found) {
    throw new ForbiddenError("Unknown tenant");
  }

  const user = await adminPrisma.user.findUnique({
    where: { authProviderId: authUserId },
  });

  if (!user || user.tenantId !== found.id || user.removedAt) {
    throw new TenantMismatchError();
  }

  // Suspension pauses sign ins: every request from a member stops here, after
  // the membership check so the notice is only ever shown to members.
  // A free plan that has just run out ends here, on the request that notices.
  if (trialHasEnded(found)) found.status = (await endTrialIfDue(found)) as typeof found.status;

  if ((PAUSED_STATUSES as readonly string[]).includes(found.status)) {
    throw new WorkspacePausedError();
  }
  if (found.status === "pending_payment" && !opts.allowUnpaid) {
    throw new PaymentRequiredError();
  }

  // P01/P16: the first browser request of a new session records where it
  // came from. Background work; never awaited.
  noteSessionOrigin(user.id);

  const trial = found.status === "trial" ? await currentTrial() : null;
  return { user, tenant: { ...found, trial } };
}

export function requireAction(ctx: RequestContext, action: Action): RequestContext {
  const role = ctx.user.role as unknown as UserRole;
  if (!can(role, action)) {
    throw new ForbiddenError(`Action ${action} not permitted for role ${ctx.user.role}`);
  }
  return ctx;
}

export type TenantTransactionClient = Parameters<Parameters<typeof withTenant>[1]>[0];

export async function withTenantAuth<T>(
  tenantSlug: string,
  action: Action,
  cb: (ctx: RequestContext, tx: TenantTransactionClient) => Promise<T>
): Promise<T> {
  const ctx = await loadTenantContext(tenantSlug, { allowUnpaid: UNPAID_ACTIONS.includes(action) });
  const role = ctx.user.role as unknown as UserRole;

  // The role check happens BEFORE the work transaction opens. Logging a denial
  // inside that transaction and then throwing rolled the log entry back with
  // it, so §8's "violation log: every 403 from authz" recorded nothing for the
  // endpoints that use this wrapper.
  if (!can(role, action)) {
    await recordAuthzDenial(ctx, action);
    throw new ForbiddenError(`Action ${action} not permitted for role ${ctx.user.role}`);
  }

  return withTenant(ctx.tenant.id, (tx) => cb(ctx, tx));
}

/**
 * Writes the violation entry on its own connection so it survives the 403. It
 * must never mask the denial, so a logging failure is reported and swallowed.
 */
async function recordAuthzDenial(ctx: RequestContext, action: Action): Promise<void> {
  try {
    await logAuthzDenial(
      adminPrisma as unknown as PrismaClient,
      ctx.tenant.id,
      ctx.user.id,
      action,
      'tenant',
      ctx.tenant.id,
      `Action ${action} not permitted for role ${ctx.user.role}`
    );
  } catch (error) {
    console.error('Failed to write authz denial audit entry', error);
  }
}

/**
 * Authorize once, then run several short transactions against the same tenant.
 *
 * withTenant() opens a Prisma interactive transaction, which defaults to a
 * 5-second timeout. A model call routinely takes longer than that, so anything
 * that screens a CV or drafts a JD inside withTenantAuth() aborts with
 * "Transaction already closed" and the work is lost. The model call also has no
 * business holding a database connection open while it waits.
 *
 * This gives a route the same authz guarantees (session, tenant match, role,
 * denial logging) while letting it read inputs, leave the transaction to call
 * the model, and open a second short transaction for the writes.
 */
export async function authorizeTenant(
  tenantSlug: string,
  action: Action
): Promise<{ ctx: RequestContext; tx: <T>(cb: (tx: TenantTransactionClient) => Promise<T>) => Promise<T> }> {
  const ctx = await loadTenantContext(tenantSlug, { allowUnpaid: UNPAID_ACTIONS.includes(action) });
  const role = ctx.user.role as unknown as UserRole;

  if (!can(role, action)) {
    await recordAuthzDenial(ctx, action);
    throw new ForbiddenError(`Action ${action} not permitted for role ${ctx.user.role}`);
  }

  return {
    ctx,
    tx: <T,>(cb: (tx: TenantTransactionClient) => Promise<T>) => withTenant(ctx.tenant.id, cb),
  };
}
