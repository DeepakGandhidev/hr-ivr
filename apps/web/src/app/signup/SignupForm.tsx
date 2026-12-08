"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import AuthShell from "@/components/AuthShell";
import { NavIcon } from "@/components/NavIcons";
import { track } from "@/lib/gtm";
import { useCopy, useRichCopy } from "@/lib/copy-client";

/** Mirrors the slug rules the API enforces, so the field cannot produce one it rejects. */
function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export default function SignupForm({ passwordMinLength, freeDays = 15 }: { passwordMinLength: number; freeDays?: number }) {
  const router = useRouter();
  const t = useCopy();
  const rich = useRichCopy();
  const [companyName, setCompanyName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Set once the workspace exists but its owner still has to confirm the address.
  const [confirmation, setConfirmation] = useState<"sent" | "failed" | null>(null);
  const [resend, setResend] = useState<"idle" | "busy" | "done">("idle");

  // The slug follows the company name until someone edits it themselves —
  // asking a new user to invent a URL slug from nothing is a needless step.
  const effectiveSlug = slugTouched ? slug : slugify(companyName);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (password.length < passwordMinLength) {
      setError(t("copy.auth.signup.error_password_short", { min: passwordMinLength }));
      return;
    }
    if (!effectiveSlug) {
      setError(t("copy.auth.signup.error_workspace_name"));
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: companyName,
          slug: effectiveSlug,
          ownerEmail,
          password,
          ownerName: ownerEmail.split("@")[0],
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || t("copy.auth.signup.error_failed"));
        return;
      }

      // GTM: the workspace exists (on the free plan) whether or not the email
      // confirmation is still to come.
      track("sign_up", { method: "free_trial" });

      // The address still has to be confirmed: the emailed link signs them in
      // and lands on the workspace, so there is nowhere to send them yet.
      if (data.confirmation === "sent" || data.confirmation === "failed") {
        setConfirmation(data.confirmation);
        return;
      }

      // Land on the overview, which carries the setup checklist for a brand-new
      // workspace, rather than dropping the user straight into a settings form.
      const tenantSlug = data.tenant?.slug ?? effectiveSlug;
      router.push(`/${tenantSlug}`);
    } finally {
      setLoading(false);
    }
  }

  async function resendLink() {
    setResend("busy");
    try {
      await fetch("/api/auth/resend-confirmation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: ownerEmail }),
      });
    } finally {
      setResend("done");
    }
  }

  if (confirmation) {
    return (
      <AuthShell>
        <header className="au-head au-head-done">
          <span className="au-done-ico" aria-hidden="true">
            <NavIcon name="email" size={26} />
          </span>
          <h1>{t("copy.auth.signup.check_title")}</h1>
        </header>

        <div className="au-form">
          {confirmation === "sent" ? (
            <div className="au-note is-ok">
              <NavIcon name="check" size={15} />
              <span>{t("copy.auth.signup.check_body", { email: ownerEmail })}</span>
            </div>
          ) : (
            <div className="au-note is-bad">
              <NavIcon name="alert" size={15} />
              <span>{t("copy.auth.signup.check_failed", { email: ownerEmail })}</span>
            </div>
          )}
          {resend === "done" && (
            <div className="au-note is-info" role="status">
              <NavIcon name="send" size={15} />
              <span>{t("copy.auth.signup.resent")}</span>
            </div>
          )}
          <button type="button" className="au-btn au-btn-line" onClick={resendLink} disabled={resend === "busy"}>
            {resend === "busy" ? (
              <>
                <span className="au-spin" aria-hidden="true" />
                {t("copy.auth.signup.resending")}
              </>
            ) : (
              <>
                <NavIcon name="rotate" size={15} />
                {t("copy.auth.signup.resend")}
              </>
            )}
          </button>
        </div>

        <p className="au-alt">
          {t("copy.auth.signup.have_account")} <Link href="/login">{t("copy.auth.signup.login_link")}</Link>
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <header className="au-head">
        <h1>{t("copy.auth.signup.title")}</h1>
        <p>{t("copy.auth.signup.subtitle")}</p>
      </header>

      <div className="au-note is-info">
        <NavIcon name="check" size={15} />
        <span>{rich("copy.auth.signup.free_plan", { days: freeDays })}</span>
      </div>

      <form onSubmit={handleSubmit} className="au-form">
        {error && (
          <div className="au-note is-bad" role="alert">
            <NavIcon name="alert" size={15} />
            <span>{error}</span>
          </div>
        )}

        <div className="au-field">
          <label htmlFor="company">{t("copy.auth.signup.company_label")}</label>
          <div className="au-input-wrap">
            <NavIcon name="building" size={16} />
            <input
              id="company"
              className="au-input"
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Acme Technologies"
              required
            />
          </div>
        </div>

        <div className="au-field">
          <label htmlFor="slug">{t("copy.auth.signup.slug_label")}</label>
          <div className="au-input-wrap au-affix">
            <span className="au-prefix">/</span>
            <input
              id="slug"
              className="au-input"
              type="text"
              value={effectiveSlug}
              onChange={(e) => { setSlugTouched(true); setSlug(slugify(e.target.value)); }}
              placeholder="acme"
              aria-describedby="slug-help"
              required
            />
          </div>
          <p className="au-help" id="slug-help">{t("copy.auth.signup.slug_help")}</p>
        </div>

        <div className="au-field">
          <label htmlFor="email">{t("copy.auth.signup.email_label")}</label>
          <div className="au-input-wrap">
            <NavIcon name="email" size={16} />
            <input
              id="email"
              className="au-input"
              type="email"
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
              placeholder="you@company.com"
              autoComplete="email"
              required
            />
          </div>
        </div>

        <div className="au-field">
          <label htmlFor="password">{t("copy.auth.signup.password_label")}</label>
          <div className="au-input-wrap">
            <NavIcon name="lock" size={16} />
            <input
              id="password"
              className="au-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              minLength={passwordMinLength}
              aria-describedby="password-help"
              required
            />
          </div>
          <p className="au-help" id="password-help">{t("copy.auth.signup.password_help", { min: passwordMinLength })}</p>
        </div>

        <button type="submit" className="au-btn" disabled={loading}>
          {loading ? (
            <>
              <span className="au-spin" aria-hidden="true" />
              {t("copy.auth.signup.submitting")}
            </>
          ) : (
            <>
              {t("copy.auth.signup.submit")}
              <NavIcon name="arrowUp" size={16} className="au-arrow" />
            </>
          )}
        </button>
      </form>

      <p className="au-alt">
        {t("copy.auth.signup.have_account")} <Link href="/login">{t("copy.auth.signup.login_link")}</Link>
      </p>
    </AuthShell>
  );
}
