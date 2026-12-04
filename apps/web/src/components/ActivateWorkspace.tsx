"use client";

import { useEffect, useState } from "react";
import { formatInr } from "@pratibha/shared";
import { openPaymentCheckout, openSubscriptionCheckout } from "@/lib/cashfree-checkout";
import { useCopy } from "@/lib/copy-client";

interface PublicPlan {
  key: "starter" | "growth" | "scale";
  name: string;
  priceInr: number;
  slashedPriceInr: number | null;
  minutes: number;
  screenings: number;
  jobLimit: number | null;
}

/**
 * The only screen an unpaid workspace opens: choose a plan, pay the first month
 * and approve AutoPay in one Cashfree checkout. Prices come from the public
 * pricing feed, the same one the website reads, so the two cannot disagree.
 *
 * A plan whose month is above the UPI AutoPay limit pays its first month on
 * Cashfree's one-time checkout instead, and lands on the Subscription page to
 * set up bank-account AutoPay for renewals.
 */
export function ActivateWorkspace({
  tenant,
  name,
  isOwner,
  gstRatePercent = 18,
  autopayLimitPaise = 1_500_000,
  trialEnded = false,
}: {
  tenant: string;
  name: string;
  isOwner: boolean;
  gstRatePercent?: number;
  autopayLimitPaise?: number;
  /** Here because the free plan ran out, rather than straight from signup. */
  trialEnded?: boolean;
}) {
  const t = useCopy();
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [plan, setPlan] = useState<PublicPlan["key"]>("starter");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/public/pricing")
      .then((r) => r.json())
      .then((body) => setPlans(body.plans ?? []))
      .catch(() => setError(t("copy.portal.activate.error_plans")));
  }, [t]);

  // Back from Cashfree: confirm the payment, then let them in. An AutoPay
  // signup returns with ?autopay=, a big plan's one-time checkout with
  // ?order_id=; that one goes on to the Subscription page to set up AutoPay.
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const ref = search.get("autopay");
    const orderId = search.get("order_id");
    if (!ref && !orderId) return;
    setChecking(true);
    let tries = 0;
    const check = async () => {
      tries++;
      const query = ref ? `ref=${encodeURIComponent(ref)}` : `order=${encodeURIComponent(orderId!)}`;
      const res = await fetch(`/api/${tenant}/subscription/activate?${query}`);
      const body = await res.json().catch(() => ({}));
      if (body.status && body.status !== "pending_payment") {
        window.location.replace(orderId ? `/${tenant}/settings/subscription?setup_autopay=1` : `/${tenant}`);
        return;
      }
      if (body.lastAttempt === "failed" && ref) {
        setChecking(false);
        setError(t("copy.portal.activate.error_payment_failed"));
        window.history.replaceState(null, "", window.location.pathname);
        return;
      }
      if (body.orderStatus === "failed") {
        setChecking(false);
        setError(t("copy.portal.activate.error_payment_failed"));
        window.history.replaceState(null, "", window.location.pathname);
        return;
      }
      if (tries < 10) setTimeout(check, 3000);
      else {
        setChecking(false);
        setError(t("copy.portal.activate.error_bank_pending"));
      }
    };
    void check();
  }, [tenant, t]);

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/${tenant}/subscription/activate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan, phone }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.message || t("copy.portal.activate.error_start"));
        return;
      }
      if (body.redirectUrl) {
        window.location.href = body.redirectUrl;
        return;
      }
      if (body.checkout?.paymentSessionId) {
        const failed = await openPaymentCheckout(body.checkout.paymentSessionId, body.checkout.mode);
        if (failed) setError(failed);
        return;
      }
      const failed = await openSubscriptionCheckout(body.sessionId, body.mode);
      if (failed) setError(failed);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const chosen = plans.find((p) => p.key === plan);
  const totalPaise = chosen ? Math.round(chosen.priceInr * (100 + gstRatePercent)) : 0;
  const twoStep = totalPaise > autopayLimitPaise;

  return (
    <main className="auth-wrap">
      <div className="auth-card" style={{ maxWidth: 560 }}>
        <h1 style={{ fontSize: 21 }}>{trialEnded ? t("copy.portal.activate.trial_ended_title") : t("copy.portal.activate.title", { company: name })}</h1>
        {checking ? (
          <p className="muted">{t("copy.portal.activate.checking")}</p>
        ) : !isOwner ? (
          <p className="muted">
            {t("copy.portal.activate.not_owner")}
          </p>
        ) : (
          <>
            <p className="muted" style={{ marginBottom: 18 }}>
              {trialEnded ? t("copy.portal.activate.trial_ended_intro") : t("copy.portal.activate.intro")}
            </p>
            <form onSubmit={pay} className="stack">
              {error && <div className="notice notice-error">{error}</div>}
              <div className="stack" style={{ gap: 8 }}>
                {plans.map((p) => (
                  <label
                    key={p.key}
                    className="card"
                    style={{
                      display: "flex",
                      gap: 12,
                      alignItems: "center",
                      padding: 14,
                      cursor: "pointer",
                      borderColor: plan === p.key ? "var(--accent)" : undefined,
                    }}
                  >
                    <input type="radio" name="plan" value={p.key} checked={plan === p.key} onChange={() => setPlan(p.key)} />
                    <span style={{ flex: 1 }}>
                      <strong>{p.name}</strong>
                      <span className="subtle" style={{ display: "block", fontSize: 13 }}>
                        {p.minutes} interview minutes · {p.screenings} CV screenings · {p.jobLimit === null ? "unlimited" : p.jobLimit} open{" "}
                        {p.jobLimit === 1 ? "job" : "jobs"}
                      </span>
                    </span>
                    <span style={{ textAlign: "right" }}>
                      {p.slashedPriceInr ? (
                        <s className="subtle" style={{ display: "block", fontSize: 12 }}>{formatInr(p.slashedPriceInr * 100)}</s>
                      ) : null}
                      <strong>{formatInr(p.priceInr * 100)}</strong>
                      <span className="subtle" style={{ fontSize: 12 }}>/mo</span>
                    </span>
                  </label>
                ))}
              </div>
              <div>
                <label htmlFor="activate-phone">{t("copy.portal.activate.phone_label")}</label>
                <input
                  id="activate-phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  placeholder="98765 43210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
                <p className="subtle" style={{ marginTop: 5 }}>{t("copy.portal.activate.phone_help")}</p>
              </div>
              {twoStep && <p className="notice">{t("copy.portal.activate.two_step", { limit: formatInr(autopayLimitPaise) })}</p>}
              <button type="submit" className="primary" disabled={busy || !chosen} style={{ width: "100%" }}>
                {busy
                  ? t("copy.portal.activate.submitting")
                  : chosen
                    ? t("copy.portal.activate.submit_amount", { amount: formatInr(totalPaise) })
                    : t("copy.portal.activate.submit")}
              </button>
              <p className="subtle" style={{ margin: 0, fontSize: 12, textAlign: "center" }}>
                {t(twoStep ? "copy.portal.activate.footer_two_step" : "copy.portal.activate.footer", { gst: gstRatePercent })}
              </p>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
