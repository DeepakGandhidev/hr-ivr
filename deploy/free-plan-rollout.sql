-- The 15-day free plan (Dec 2026): run once, after the code that enforces the
-- trial's end is deployed. One transaction: all of it or none of it.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f deploy/free-plan-rollout.sql
--
-- 1. Publishes the free plan: 15 days, half of Starter (75 interview minutes,
--    50 CV screenings, 1 open job). The newest published trial is the live one;
--    the admin panel's Plans and pricing can change it later as usual.
-- 2. Gives every workspace on a trial, or waiting on a first payment, a fresh
--    15 days from now. Until this release a trial's end was never enforced, and
--    signups since payments went live had to pay before getting in; neither
--    group should be locked out the moment enforcement starts.
-- 3. Lines their billing up with it: the subscription's period is the free
--    period, and the unpaid first-month invoice made at signup is voided (with
--    its checkout), since nobody owes it now.
-- Homepage demo workspaces are left alone; they have their own one-day cleanup.

BEGIN;

INSERT INTO trial_config (id, minutes, days, screenings, job_limit, status, published_by, published_at, created_at)
VALUES ('free-plan-2026-12', 75, 15, 50, 1, 'published', 'system:free-plan', now(), now());

CREATE TEMP TABLE free_plan_moved ON COMMIT DROP AS
  SELECT id, status AS was FROM tenants
  WHERE NOT is_demo AND status IN ('trial', 'pending_payment');

UPDATE tenants t
SET status = 'trial',
    previous_status = m.was,
    trial_ends_at = now() + interval '15 days',
    status_changed_by = 'system:free-plan',
    status_changed_at = now()
FROM free_plan_moved m
WHERE t.id = m.id;

UPDATE invoices
SET status = 'void'
WHERE status = 'issued'
  AND id IN (SELECT renewal_invoice_id FROM subscriptions
             WHERE renewal_invoice_id IS NOT NULL AND tenant_id IN (SELECT id FROM free_plan_moved));

UPDATE checkout_orders
SET status = 'failed'
WHERE status = 'pending' AND purpose = 'activation'
  AND tenant_id IN (SELECT id FROM free_plan_moved);

UPDATE subscriptions
SET status = 'trialing',
    period_start = now(),
    period_end = now() + interval '15 days',
    renewal_invoice_id = NULL
WHERE tenant_id IN (SELECT id FROM free_plan_moved);

-- What changed, for the deploy log.
SELECT t.slug, m.was AS was, t.status AS now, t.trial_ends_at::date AS free_until
FROM tenants t JOIN free_plan_moved m ON m.id = t.id
ORDER BY t.created_at;

COMMIT;
