"use client";

import { useCallback, useEffect, useState } from "react";
import { NavIcon, type NavIconName } from "@/components/NavIcons";
import Link from "next/link";
import { formatInr } from "@pratibha/shared";
import { openPaymentCheckout, openSubscriptionCheckout } from "@/lib/cashfree-checkout";
import { useCopy, useRichCopy } from "@/lib/copy-client";

interface Plan {
  id: string;
  key?: string;
  name: string;
  priceInr: number;
  /** Display only: shown struck through. The sale price is the only one ever charged. */
  slashedPriceInr?: number | null;
  limits: { roles: number | null; interviews: number; interviewMinutes: number; screenings: number };
}

interface Payload {
  subscription: {
    id: string;
    planId: string;
    status: string;
    periodEnd: string;
    topUpMinutes: number;
    cancelRequestedAt: string | null;
    billingContactEmail: string | null;
    billingContactPrefs: Record<string, boolean> | null;
  };
  plan: Plan | null;
  plans: Plan[];
  minutes: {
    used: number;
    limit: number | null;
    remaining: number | null;
    level: null | "warning" | "exhausted";
    planMinutes: number | null;
    topUpMinutes: number;
    approximateInterviewsRemaining: number | null;
  };
  screeningsUsed?: number;
  entitlements?: { limits: Record<string, number | null> };
  overageMinutes: number;
  daysRemaining: number;
  methods: Array<{ id: string; provider: string; brand: string | null; last4: string | null; mandateStatus: string; isDefault: boolean }>;
  invoices: Array<{ id: string; number: string; status: string; issuedAt: string; totalPaise: number }>;
  billingDetails: { legalName: string | null; billingAddress: string | null; billingState: string | null; gstin: string | null } | null;
  topUpPacks: Array<{ id: string; kind: "minutes" | "screenings"; quantity: number; minutes: number; pricePaise: number }>;
  gateway: { name: string; canCharge: boolean; mode: "sandbox" | "production" | null };
  canManage: boolean;
  /** Days a cancelled workspace's data is kept (admin setting). */
  retentionDays?: number;
  billingPhone: string | null;
  checkoutStatus: "paid" | "pending" | "failed" | null;
  /** The 15-day free plan, while the workspace is on it. */
  freePlan: { days: number; minutes: number; screenings: number; jobs: number; endsAt: string | null } | null;
  /** The free plan's allowances, for workspaces no longer on it. */
  freePlanOffer: { days: number; minutes: number; screenings: number; jobs: number };
  /** The plan is above the UPI/card AutoPay limit: AutoPay means the bank account. */
  autopayBankOnly: boolean;
}

/**
 * Subscriptions.
 *
 * The meter leads, and nothing is allowed above it. A surprise overage is the
 * fastest way to lose a customer, so how many minutes are left and when they
 * reset is the first thing on the page — the plan name, which people already
 * know, comes after.
 */
export default function SubscriptionPage({ params }: { params: { tenant: string } }) {
  const t = useCopy();
  const rich = useRichCopy();
  const { tenant } = params;

  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [coupon, setCoupon] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState("too_expensive");
  const [cancelComment, setCancelComment] = useState("");
  const [autopayPhone, setAutopayPhone] = useState("");
  const [tab, setTab] = useState<Tab>("plan");

  // Tab from the hash on load, and kept there as it changes.
  useEffect(() => {
    const fromHash = window.location.hash.replace("#", "") as Tab;
    if ((TABS as readonly string[]).includes(fromHash)) setTab(fromHash);
  }, []);
  function switchTab(next: Tab) {
    setTab(next);
    window.history.replaceState(null, "", `#${next}`);
    document.getElementById("bl-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const load = useCallback(async () => {
    // Back from Cashfree's checkout: pass the reference on once so the server
    // checks the mandate's status, then drop it from the address bar.
    // Back from a one-time checkout too: the server settles it if paid.
    const search = new URLSearchParams(window.location.search);
    const returned = search.get("autopay");
    const orderId = search.get("order_id");
    const query = returned ? `?autopay=${encodeURIComponent(returned)}` : orderId ? `?order_id=${encodeURIComponent(orderId)}` : "";
    const res = await fetch(`/api/${tenant}/subscription${query}`);
    if (query) window.history.replaceState(null, "", window.location.pathname);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.message || "Could not load your subscription");
      return;
    }
    // A retry that succeeds clears whatever the failed attempt said.
    setError(null);
    setData(body);
    setAutopayPhone((p) => p || body.billingPhone || "");
    if (body.checkoutStatus === "paid") setMessage("Payment received. Your purchase is applied and the invoice is marked paid.");
    else if (body.checkoutStatus === "pending") setMessage("Payment is being confirmed by your bank. This page will show it once it lands; refresh in a minute.");
    else if (body.checkoutStatus === "failed") setError("The payment did not go through, so nothing was charged. Try again.");
    setContactEmail(body.subscription?.billingContactEmail ?? "");
  }, [tenant]);

  useEffect(() => {
    load();
  }, [load]);

  // Arriving from a big plan's first payment (?setup_autopay=1): the month is
  // paid, AutoPay for renewals is the step left, so go straight to it.
  useEffect(() => {
    if (!data || !new URLSearchParams(window.location.search).has("setup_autopay")) return;
    setMessage(t("copy.portal.subscription.autopay_after_first_payment"));
    // Payment details live on the Payment tab in this layout: open it and bring the tabs into view.
    setTab("payment");
    window.history.replaceState(null, "", `${window.location.pathname}#payment`);
    document.getElementById("bl-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [data, t]);

  /**
   * A purchase: with Cashfree connected the server answers with a checkout to
   * open, and the purchase applies when the payment lands. Without it, the
   * old behaviour (recorded now, settled by the team) stands.
   */
  async function buy(url: string, payload: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, ...(autopayPhone.trim() ? { phone: autopayPhone.trim() } : {}) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.message || "That did not work");
        return;
      }
      if (body.checkout?.paymentSessionId) {
        const failed = await openPaymentCheckout(body.checkout.paymentSessionId, body.checkout.mode);
        if (failed) setError(failed);
        return;
      }
      setMessage(body.note ?? body.message ?? "Saved.");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function act(url: string, init: RequestInit, note?: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(url, init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.message || "That did not work");
        return null;
      }
      setMessage(note ?? body.note ?? body.message ?? "Saved.");
      await load();
      return body;
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <div className="bl">
        {error ? (
          <div className="notice notice-error" role="alert">
            {error}
          </div>
        ) : (
          <div className="bl-skeleton" aria-busy="true">
            <div className="bl-skeleton-hero" />
            <div className="bl-skeleton-row">
              <div />
              <div />
              <div />
            </div>
          </div>
        )}
      </div>
    );
  }

  async function setUpAutopay() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/${tenant}/subscription/mandate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: autopayPhone }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.message || "Could not start AutoPay");
        return;
      }
      if (body.redirectUrl) {
        window.location.href = body.redirectUrl;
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

  const { minutes, subscription } = data;
  const hasActiveMandate = data.methods.some((m) => m.mandateStatus === "active");
  // A trial buys a plan rather than switching between them.
  const onTrial = subscription.status === "trialing";
  const needsPhone = data.gateway.name === "cashfree" && data.canManage && !data.billingPhone;
  // A paying workspace with nothing to renew against: say so at the top, and
  // take them straight to it when they arrive from a big plan's first payment.
  const awaitingMandate = data.methods.some((m) => m.mandateStatus === "pending");
  const remindAutopay =
    data.gateway.name === "cashfree" && data.canManage && !hasActiveMandate && !onTrial && !subscription.cancelRequestedAt;
  const pct = minutes.limit ? Math.min(100, (minutes.used / minutes.limit) * 100) : 0;

  const status = STATUS_LABEL[subscription.status] ?? { label: subscription.status, tone: "info" as const };
  const screeningLimit = data.entitlements?.limits.screenings ?? data.plan?.limits.screenings ?? null;
  const screeningsUsed = data.screeningsUsed ?? 0;
  const screeningPct = screeningLimit ? Math.min(100, (screeningsUsed / screeningLimit) * 100) : 0;
  const currentPlanKey = data.plan?.key ?? subscription.planId;
  // On the free plan, Free is the current plan and no paid plan is.
  const free = data.freePlan;
  const freeDaysLeft = free
    ? free.endsAt
      ? Math.max(0, Math.ceil((new Date(free.endsAt).getTime() - Date.now()) / 86_400_000))
      : free.days
    : 0;
  const freeLeftText = `${freeDaysLeft} ${freeDaysLeft === 1 ? "day" : "days"}`;
  const methods = data.methods.filter((m) => m.mandateStatus !== "revoked");
  const activeMethod = methods.find((m) => m.mandateStatus === "active") ?? null;
  const billingComplete = !!(data.billingDetails?.legalName && data.billingDetails?.billingAddress && data.billingDetails?.billingState);
  // Ring geometry: radius 54 on a 128 box, stroke 12.
  const R = 54;
  const C = 2 * Math.PI * R;
  const ringOffset = C * (1 - (minutes.limit ? Math.max(0, 1 - minutes.used / minutes.limit) : 1));

  return (
    <div className="bl">
      <div className="page-head bl-head">
        <div>
          <h1>{t("copy.portal.subscription.title")}</h1>
        </div>
        <div className="bl-head-status">
          <span className={`bl-status bl-status-${status.tone}`}>
            <i /> {status.label}
          </span>
          {!data.canManage && (
            <span className="bl-head-note" title={t("copy.portal.subscription.owner_only")}>
              <NavIcon name="lock" size={12} /> View only
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="notice notice-error bl-notice" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="notice notice-success bl-notice" role="status">
          {message}
        </div>
      )}
      {remindAutopay && !awaitingMandate && (
        <div className="notice bl-notice">
          {rich("copy.portal.subscription.autopay_reminder")}{" "}
          {/* Payment lives on its own tab here, so the link opens that tab. */}
          <a
            href="#payment"
            onClick={(e) => {
              e.preventDefault();
              switchTab("payment");
            }}
          >
            {t("copy.portal.subscription.autopay_button")} →
          </a>
        </div>
      )}

      {/* ---- usage hero ---------------------------------------------------- */}
      <section className="bl-hero" aria-label="Usage this period">
        <div className="bl-hero-usage">
          {minutes.limit === null ? (
            <div className="bl-hero-unlimited">
              <span className="bl-ring-icon">
                <NavIcon name="zap" size={28} />
              </span>
              <div>
                <h2>Unlimited minutes</h2>
                <p>{t("copy.portal.subscription.no_limit")}</p>
              </div>
            </div>
          ) : (
            <>
              <div className={`bl-ring${minutes.level ? ` ${minutes.level}` : ""}`} role="img" aria-label={`${minutes.remaining} of ${minutes.limit} interview minutes left`}>
                <svg viewBox="0 0 128 128" width="128" height="128">
                  <circle className="bl-ring-track" cx="64" cy="64" r={R} />
                  <circle className="bl-ring-fill" cx="64" cy="64" r={R} strokeDasharray={C} strokeDashoffset={ringOffset} />
                </svg>
                <div className="bl-ring-label">
                  <b>{Math.round(100 - pct)}%</b>
                  <small>left</small>
                </div>
              </div>
              <div className="bl-hero-figure">
                <span className="bl-eyebrow">Interview minutes</span>
                <div className="bl-big">
                  <strong>{minutes.remaining?.toLocaleString("en-IN")}</strong>
                  <span>of {minutes.limit.toLocaleString("en-IN")} left</span>
                </div>
                <div className="bl-hero-meta">
                  <span>
                    <NavIcon name="callWindows" size={13} /> {minutes.used.toLocaleString("en-IN")} used
                  </span>
                  <span>
                    <NavIcon name="rotate" size={13} /> Resets in {data.daysRemaining} {data.daysRemaining === 1 ? "day" : "days"}
                  </span>
                  {/* Customers think in interviews and are billed in minutes.
                      Always "roughly": it is an estimate, and saying so is what
                      stops it being quoted back at us. */}
                  {minutes.approximateInterviewsRemaining !== null && (
                    <span>
                      <NavIcon name="interview" size={13} /> Roughly {minutes.approximateInterviewsRemaining} interviews
                    </span>
                  )}
                  {minutes.topUpMinutes > 0 && (
                    <span>
                      <NavIcon name="plus" size={13} /> Includes {minutes.topUpMinutes} topped up
                    </span>
                  )}
                </div>
              </div>
            </>
          )}

          {screeningLimit !== null && (
            <div className="bl-screenings">
              <div className="bl-screenings-row">
                <span className="bl-eyebrow">CV screenings</span>
                <b>
                  {screeningsUsed.toLocaleString("en-IN")} <span>/ {screeningLimit.toLocaleString("en-IN")}</span>
                </b>
              </div>
              <div className="bl-bar">
                <div style={{ width: `${screeningPct}%` }} />
              </div>
            </div>
          )}

          {data.overageMinutes > 0 && (
            <div className="bl-hero-alert bad">
              <NavIcon name="alert" size={15} /> {t("copy.portal.subscription.overage", { minutes: data.overageMinutes })}
            </div>
          )}
          {minutes.level === "warning" && (
            <div className="bl-hero-alert warn">
              <NavIcon name="alert" size={15} /> {t("copy.portal.subscription.usage_warning", { percent: Math.round(pct) })}
            </div>
          )}
        </div>

        <aside className="bl-hero-plan">
          <span className="bl-eyebrow">Current plan</span>
          <div className="bl-hero-plan-name">
            <h2>{free ? t("copy.portal.subscription.free_plan_name") : data.plan?.name ?? "No plan"}</h2>
            {free ? <span className="bl-chip">{freeLeftText} left</span> : onTrial && <span className="bl-chip">Trial</span>}
          </div>
          {free ? (
            <div className="bl-hero-price">
              {inr(0)}
              <span>{t("copy.portal.subscription.free_plan_period", { days: free.days })}</span>
            </div>
          ) : data.plan && (
            <div className="bl-hero-price">
              {inr(data.plan.priceInr)}
              <span>/month</span>
            </div>
          )}
          <ul className="bl-hero-plan-list">
            <li>
              <NavIcon name="calendar" size={14} /> {subscription.cancelRequestedAt ? "Ends" : free ? "Free until" : "Renews"} {date(free?.endsAt ?? subscription.periodEnd)}
            </li>
            <li>
              <NavIcon name="subscription" size={14} />
              {activeMethod ? `AutoPay on${activeMethod.last4 ? ` · •••• ${activeMethod.last4}` : ""}` : data.gateway.canCharge ? "AutoPay not set up" : "Billed by the Pratibha team"}
            </li>
            <li>
              <NavIcon name="building" size={14} /> {billingComplete ? "Billing details complete" : "Billing details incomplete"}
            </li>
          </ul>
          <div className="bl-hero-plan-actions">
            <button type="button" className="bl-btn-light" onClick={() => switchTab("plan")}>
              <NavIcon name="arrowUp" size={14} /> Change plan
            </button>
            <button type="button" className="bl-btn-ghost" onClick={() => switchTab("topups")}>
              <NavIcon name="plus" size={14} /> Buy minutes
            </button>
          </div>
        </aside>
      </section>

      {subscription.cancelRequestedAt && (
        <div className="bl-banner bad" role="alert">
          <NavIcon name="alert" size={16} />
          <span>
            {rich("copy.portal.subscription.cancel_scheduled", { date: new Date(subscription.periodEnd).toLocaleDateString("en-IN"), days: data.retentionDays ?? 30 })}
          </span>
          {data.canManage && (
            <button className="sm" disabled={busy} onClick={() => act(`/api/${tenant}/subscription/cancel`, { method: "DELETE" }, "Cancellation reversed.")}>
              {t("copy.portal.subscription.keep_button")}
            </button>
          )}
        </div>
      )}

      {needsPhone && (
        // Cashfree needs a mobile number for every payment; asked once, kept.
        <section className="card bl-card bl-card-phone">
          <div className="bl-card-head">
            <span className="bl-icon">
              <NavIcon name="smartphone" size={17} />
            </span>
            <div>
              <h3>{t("copy.portal.subscription.phone_label")}</h3>
              <p>{t("copy.portal.subscription.phone_help")}</p>
            </div>
          </div>
          <input id="pay-phone" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" value={autopayPhone} onChange={(e) => setAutopayPhone(e.target.value)} aria-label={t("copy.portal.subscription.phone_label")} className="bl-phone-input" />
        </section>
      )}

      {/* ---- tabs ----------------------------------------------------------- */}
      <div className="bl-tabs" id="bl-tabs" role="tablist" aria-label="Subscription sections">
        {TABS.map((id) => (
          <button key={id} type="button" role="tab" id={`bl-tab-${id}`} aria-selected={tab === id} aria-controls={`bl-panel-${id}`} onClick={() => switchTab(id)}>
            <NavIcon name={TAB_META[id].icon} size={15} />
            {TAB_META[id].label}
            {id === "invoices" && data.invoices.length > 0 && <span className="bl-count">{data.invoices.length}</span>}
          </button>
        ))}
      </div>

      <div className="bl-panel" key={tab} role="tabpanel" id={`bl-panel-${tab}`} aria-labelledby={`bl-tab-${tab}`}>
      {tab === "plan" && (
      <section className="bl-section" id="plans" aria-labelledby="bl-plans-h">
        <h2 id="bl-plans-h" className="visually-hidden">{t("copy.portal.subscription.plan_heading")}</h2>
        <div className="bl-plans">
          {!free && data.freePlanOffer && (
            <article className="bl-plan" aria-disabled="true" style={{ opacity: 0.6 }}>
              <header className="bl-plan-head">
                <h3>{t("copy.portal.subscription.free_plan_name")}</h3>
                <div className="bl-plan-price">
                  <strong>{inr(0)}</strong>
                  <span>{t("copy.portal.subscription.free_plan_period", { days: data.freePlanOffer.days })}</span>
                </div>
              </header>
              <ul className="bl-plan-limits">
                <li>
                  <NavIcon name="callWindows" size={15} />
                  <b>{data.freePlanOffer.minutes.toLocaleString("en-IN")}</b> interview minutes
                </li>
                <li>
                  <NavIcon name="templates" size={15} />
                  <b>{data.freePlanOffer.screenings.toLocaleString("en-IN")}</b> CV screenings
                </li>
                <li>
                  <NavIcon name="jobs" size={15} />
                  <b>{data.freePlanOffer.jobs}</b> {data.freePlanOffer.jobs === 1 ? "role" : "roles"}
                </li>
              </ul>
              <p className="subtle" style={{ fontSize: 12.5, margin: "0 0 8px" }}>
                {t("copy.portal.subscription.free_plan_paid_note", { days: data.freePlanOffer.days })}
              </p>
              <footer className="bl-plan-foot">
                <span className="bl-plan-current">{t("copy.portal.subscription.free_plan_unavailable")}</span>
              </footer>
            </article>
          )}
          {free && (
            <article className="bl-plan current" aria-current="true">
              <span className="bl-plan-ribbon">{t("copy.portal.subscription.current_plan")}</span>
              <header className="bl-plan-head">
                <h3>{t("copy.portal.subscription.free_plan_name")}</h3>
                <div className="bl-plan-price">
                  <strong>{inr(0)}</strong>
                  <span>{t("copy.portal.subscription.free_plan_period", { days: free.days })}</span>
                </div>
              </header>
              <ul className="bl-plan-limits">
                <li>
                  <NavIcon name="callWindows" size={15} />
                  <b>{free.minutes.toLocaleString("en-IN")}</b> interview minutes
                </li>
                <li>
                  <NavIcon name="templates" size={15} />
                  <b>{free.screenings.toLocaleString("en-IN")}</b> CV screenings
                </li>
                <li>
                  <NavIcon name="jobs" size={15} />
                  <b>{free.jobs}</b> {free.jobs === 1 ? "role" : "roles"}
                </li>
              </ul>
              <p className="subtle" style={{ fontSize: 12.5, margin: "0 0 8px" }}>{t("copy.portal.subscription.free_plan_note")}</p>
              <footer className="bl-plan-foot">
                <span className="bl-plan-current">
                  <NavIcon name="check" size={14} /> {t("copy.portal.subscription.free_plan_left", { days: freeLeftText })}
                </span>
              </footer>
            </article>
          )}
          {data.plans.map((plan) => {
            // Plans on sale are keyed by plan; the workspace may be on an older,
            // grandfathered version of the same one.
            const current = !free && plan.id === currentPlanKey;
            const direction = onTrial ? "buy" : current ? "current" : data.plan && plan.priceInr > data.plan.priceInr ? "upgrade" : "downgrade";
            return (
              <article key={plan.id} className={`bl-plan${current ? " current" : ""}`} aria-current={current ? "true" : undefined}>
                {current && <span className="bl-plan-ribbon">{t("copy.portal.subscription.current_plan")}</span>}
                <header className="bl-plan-head">
                  <h3>{plan.name}</h3>
                  <div className="bl-plan-price">
                    {plan.slashedPriceInr ? <s>{inr(plan.slashedPriceInr)}</s> : null}
                    <strong>{inr(plan.priceInr)}</strong>
                    <span>/mo</span>
                  </div>
                </header>
                <ul className="bl-plan-limits">
                  <li>
                    <NavIcon name="callWindows" size={15} />
                    <b>{plan.limits.interviewMinutes.toLocaleString("en-IN")}</b> interview minutes
                  </li>
                  <li>
                    <NavIcon name="templates" size={15} />
                    <b>{plan.limits.screenings.toLocaleString("en-IN")}</b> CV screenings
                  </li>
                  <li>
                    <NavIcon name="jobs" size={15} />
                    <b>{plan.limits.roles === null ? "Unlimited" : plan.limits.roles}</b> {plan.limits.roles === 1 ? "role" : "roles"}
                  </li>
                </ul>
                <footer className="bl-plan-foot">
                  {direction === "current" ? (
                    <span className="bl-plan-current">
                      <NavIcon name="check" size={14} /> {t("copy.portal.subscription.current_plan")}
                    </span>
                  ) : (
                    <button className={direction === "downgrade" ? "" : "primary"} disabled={!data.canManage || busy} title={data.canManage ? undefined : t("copy.portal.subscription.owner_only")} onClick={() => buy(`/api/${tenant}/subscription/plan`, { planId: plan.id })}>
                      {direction === "buy" ? "Buy" : direction === "upgrade" ? "Upgrade" : "Downgrade"}
                    </button>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      </section>
      )}

      {/* ---- payment + billing ---------------------------------------------- */}
      {tab === "payment" && (
      <div className="bl-grid">
        <section id="payment-method" className="card bl-card" aria-labelledby="bl-pay-h">
          <div className="bl-card-head">
            <span className="bl-icon">
              <NavIcon name="subscription" size={17} />
            </span>
            <div>
              <h3 id="bl-pay-h">{t("copy.portal.subscription.payment_heading")}</h3>
              <p>
                {data.gateway.canCharge
                  ? t(data.autopayBankOnly ? "copy.portal.subscription.autopay_help_bank" : "copy.portal.subscription.autopay_help")
                  : t("copy.portal.subscription.no_gateway")}
              </p>
            </div>
          </div>
          {data.gateway.canCharge && (
            <>
              {methods.length === 0 ? (
                <div className="bl-empty">{t("copy.portal.subscription.no_method")}</div>
              ) : (
                <ul className="bl-methods">
                  {methods.map((m) => (
                    <li key={m.id} className={m.mandateStatus === "active" ? "active" : ""}>
                      <span className="bl-method-card">
                        <NavIcon name="subscription" size={16} />
                      </span>
                      <span className="bl-method-text">
                        <b>
                          {m.brand ?? "AutoPay"}
                          {m.last4 ? ` •••• ${m.last4}` : ""}
                        </b>
                        <small>{m.provider}</small>
                      </span>
                      <span className={`badge ${m.mandateStatus === "active" ? "badge-success" : m.mandateStatus === "failed" ? "badge-danger" : "badge-warning"}`}>
                        {m.mandateStatus === "active" ? "AutoPay on" : m.mandateStatus === "pending" ? "awaiting approval" : `mandate ${m.mandateStatus}`}
                      </span>
                      {data.canManage && m.mandateStatus !== "failed" && (
                        <button type="button" className="sm ghost" disabled={busy} onClick={() => act(`/api/${tenant}/subscription/mandate`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ methodId: m.id }) })}>
                          Turn off
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {data.canManage && !hasActiveMandate && (
                <form
                  className="bl-inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void setUpAutopay();
                  }}
                >
                  <div className="bl-input-icon">
                    <NavIcon name="smartphone" size={15} />
                    <input type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="Mobile number for AutoPay" value={autopayPhone} onChange={(e) => setAutopayPhone(e.target.value)} />
                  </div>
                  <button type="submit" className="primary" disabled={busy || !autopayPhone.trim()}>
                    {t("copy.portal.subscription.autopay_button")}
                  </button>
                </form>
              )}
            </>
          )}
        </section>

        <div className="bl-stack">
          <section className="card bl-card" aria-labelledby="bl-bill-h">
            <div className="bl-card-head">
              <span className="bl-icon">
                <NavIcon name="building" size={17} />
              </span>
              <div>
                <h3 id="bl-bill-h">{t("copy.portal.subscription.billing_heading")}</h3>
                <p>
                  {t("copy.portal.subscription.billing_help_before")} <Link href={`/${tenant}/settings/company`}>{t("copy.portal.subscription.billing_help_link")}</Link>
                  {t("copy.portal.subscription.billing_help_after")}
                </p>
              </div>
            </div>
            <dl className="bl-details">
              <div>
                <dt>Legal name</dt>
                <dd className={data.billingDetails?.legalName ? "" : "is-empty"}>{data.billingDetails?.legalName ?? "not set"}</dd>
              </div>
              <div>
                <dt>GSTIN</dt>
                <dd className={data.billingDetails?.gstin ? "mono" : "is-empty"}>{data.billingDetails?.gstin ?? "not set"}</dd>
              </div>
              <div>
                <dt>State</dt>
                <dd className={data.billingDetails?.billingState ? "" : "is-empty"}>{data.billingDetails?.billingState ?? "not set"}</dd>
              </div>
              <div>
                <dt>Address</dt>
                <dd className={data.billingDetails?.billingAddress ? "" : "is-empty"}>{data.billingDetails?.billingAddress ?? "not set"}</dd>
              </div>
            </dl>
          </section>

          <section className="card bl-card" aria-labelledby="bl-contact-h">
            <div className="bl-card-head">
              <span className="bl-icon">
                <NavIcon name="email" size={17} />
              </span>
              <div>
                <h3 id="bl-contact-h">{t("copy.portal.subscription.contact_heading")}</h3>
                <p>{t("copy.portal.subscription.contact_help")}</p>
              </div>
            </div>
            <div className="bl-inline-form">
              <div className="bl-input-icon">
                <NavIcon name="email" size={15} />
                <input type="email" value={contactEmail} placeholder="finance@yourcompany.com" onChange={(e) => setContactEmail(e.target.value)} disabled={!data.canManage} aria-label={t("copy.portal.subscription.contact_heading")} />
              </div>
              <button disabled={!data.canManage || busy} onClick={() => act(`/api/${tenant}/subscription/billing-contact`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: contactEmail || null }) }, "Billing contact saved.")}>
                Save
              </button>
            </div>
          </section>
        </div>
      </div>
      )}

      {/* ---- top-ups + coupon ------------------------------------------------ */}
      {tab === "topups" && (
      <section className="bl-section" id="topups" aria-labelledby="bl-topup-h">
        <h2 id="bl-topup-h" className="visually-hidden">{t("copy.portal.subscription.topup_heading")}</h2>
        <div className="bl-topup-grid">
          {data.topUpPacks.map((pack) => (
            <button key={pack.id} type="button" className="bl-pack" disabled={!data.canManage || busy} title={data.canManage ? undefined : t("copy.portal.subscription.owner_only")} onClick={() => buy(`/api/${tenant}/subscription/top-up`, { packId: pack.id })}>
              <span className="bl-pack-icon">
                <NavIcon name={pack.kind === "minutes" ? "callWindows" : "templates"} size={16} />
              </span>
              <span className="bl-pack-qty">
                <strong>{pack.quantity.toLocaleString("en-IN")}</strong> {pack.kind === "minutes" ? "minutes" : "CV screenings"}
              </span>
              <span className="bl-pack-price">{formatInr(pack.pricePaise)}</span>
            </button>
          ))}
          <form
            className="bl-coupon"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await act(`/api/${tenant}/subscription/coupon`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: coupon }) });
              if (ok) setCoupon("");
            }}
          >
            <span className="bl-pack-icon">
              <NavIcon name="tag" size={16} />
            </span>
            <label htmlFor="bl-coupon">{t("copy.portal.subscription.coupon_heading")}</label>
            <div className="bl-coupon-row">
              <input id="bl-coupon" value={coupon} placeholder="CODE" onChange={(e) => setCoupon(e.target.value.toUpperCase())} disabled={!data.canManage} />
              <button type="submit" className="sm" disabled={!data.canManage || busy || !coupon.trim()}>
                Redeem
              </button>
            </div>
          </form>
        </div>
      </section>
      )}

      {/* ---- invoices ------------------------------------------------------- */}
      {tab === "invoices" && (
      <section className="card bl-card" aria-labelledby="bl-inv-h">
        <div className="bl-card-head">
          <span className="bl-icon">
            <NavIcon name="receipt" size={17} />
          </span>
          <div>
            <h3 id="bl-inv-h">{t("copy.portal.subscription.invoices_heading")}</h3>
          </div>
        </div>
        {data.invoices.length === 0 ? (
          <div className="bl-empty">{t("copy.portal.subscription.invoices_empty")}</div>
        ) : (
          <div className="table-wrap">
            <table className="bl-invoices">
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Date</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="mono">{inv.number}</td>
                    <td>{date(inv.issuedAt)}</td>
                    <td className="num">{formatInr(inv.totalPaise)}</td>
                    <td>
                      <span className={`badge ${INVOICE_TONE[inv.status] ?? "badge-neutral"}`}>{inv.status}</span>
                    </td>
                    <td className="bl-invoice-open">
                      <Link href={`/${tenant}/settings/subscription/invoices/${inv.id}`}>View</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}
      </div>

      {/* ---- cancel --------------------------------------------------------- */}
      {data.canManage && !subscription.cancelRequestedAt && (
        <section className="bl-danger" aria-labelledby="bl-cancel-h">
          {!cancelling ? (
            <div className="bl-danger-row">
              <h3 id="bl-cancel-h">{t("copy.portal.subscription.cancel_heading")}</h3>
              <button className="sm bl-btn-danger-outline" onClick={() => setCancelling(true)}>
                {t("copy.portal.subscription.cancel_button")}
              </button>
            </div>
          ) : (
            <div className="bl-danger-form">
              <h3 id="bl-cancel-h">{t("copy.portal.subscription.cancel_heading")}</h3>
              {/* Stated before the button, not after: the consequences are the
                  decision, and finding them out afterwards is too late. */}
              <div className="notice notice-error">
                {rich("copy.portal.subscription.cancel_warning", { date: new Date(subscription.periodEnd).toLocaleDateString("en-IN"), days: data.retentionDays ?? 30 })}
              </div>
              <div className="bl-fields-2">
                <label>
                  <span>{t("copy.portal.subscription.cancel_reason_label")}</span>
                  <select value={cancelReason} onChange={(e) => setCancelReason(e.target.value)}>
                    <option value="too_expensive">{t("copy.portal.subscription.cancel_reason.too_expensive")}</option>
                    <option value="not_enough_hiring">{t("copy.portal.subscription.cancel_reason.not_enough_hiring")}</option>
                    <option value="missing_features">{t("copy.portal.subscription.cancel_reason.missing_features")}</option>
                    <option value="quality">{t("copy.portal.subscription.cancel_reason.quality")}</option>
                    <option value="switched">{t("copy.portal.subscription.cancel_reason.switched")}</option>
                    <option value="other">{t("copy.portal.subscription.cancel_reason.other")}</option>
                  </select>
                </label>
                <label>
                  <span>{t("copy.portal.subscription.cancel_comment_label")}</span>
                  <textarea rows={3} value={cancelComment} onChange={(e) => setCancelComment(e.target.value)} />
                </label>
              </div>
              <div className="bl-danger-actions">
                <button className="sm" onClick={() => setCancelling(false)}>
                  {t("copy.portal.subscription.cancel_keep")}
                </button>
                <button className="sm danger" disabled={busy} onClick={() => act(`/api/${tenant}/subscription/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: cancelReason, comment: cancelComment || undefined }) }, t("copy.portal.subscription.cancel_done"))}>
                  {t("copy.portal.subscription.cancel_confirm")}
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

type Tab = "plan" | "payment" | "topups" | "invoices";
const TABS: readonly Tab[] = ["plan", "payment", "topups", "invoices"];
const TAB_META: Record<Tab, { label: string; icon: NavIconName }> = {
  plan: { label: "Plan", icon: "zap" },
  payment: { label: "Payment", icon: "subscription" },
  topups: { label: "Top-ups", icon: "plus" },
  invoices: { label: "Invoices", icon: "receipt" },
};
const STATUS_LABEL: Record<string, { label: string; tone: "ok" | "warn" | "bad" | "info" }> = {
  active: { label: "Active", tone: "ok" },
  trialing: { label: "Trial", tone: "info" },
  past_due: { label: "Payment due", tone: "warn" },
  pending_payment: { label: "Awaiting payment", tone: "warn" },
  suspended: { label: "Suspended", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "bad" },
};
const INVOICE_TONE: Record<string, string> = { paid: "badge-success", pending: "badge-warning", failed: "badge-danger", void: "badge-neutral" };
const inr = (rupees: number) => `₹${rupees.toLocaleString("en-IN")}`;
const date = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
