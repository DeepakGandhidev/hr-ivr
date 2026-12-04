"use client";

import { useState } from "react";
import Link from "next/link";
import AuthShell from "@/components/AuthShell";
import { NavIcon } from "@/components/NavIcons";
import { useCopy } from "@/lib/copy-client";

/**
 * "Forgot password?" (/forgot-password). The reset link comes from Pratibha's
 * mailbox and opens /reset-password signed in. The confirmation reads the
 * same whether or not the address has an account, so this screen cannot be
 * used to find out who does.
 */
export default function ForgotPasswordForm() {
  const t = useCopy();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || t("copy.auth.forgot.error_failed"));
        return;
      }
      setSentTo(email);
    } catch {
      setError(t("copy.auth.forgot.error_failed"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell>
      <header className="au-head">
        <h1>{t("copy.auth.forgot.title")}</h1>
        <p>{t("copy.auth.forgot.subtitle")}</p>
      </header>

      {sentTo ? (
        <div className="au-note is-ok" role="status">
          <NavIcon name="check" size={15} />
          <span>{t("copy.auth.forgot.sent", { email: sentTo })}</span>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="au-form">
          {error && (
            <div className="au-note is-bad" role="alert">
              <NavIcon name="alert" size={15} />
              <span>{error}</span>
            </div>
          )}

          <div className="au-field">
            <label htmlFor="email">{t("copy.auth.forgot.email_label")}</label>
            <div className="au-input-wrap">
              <NavIcon name="email" size={16} />
              <input
                id="email"
                className="au-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                autoComplete="email"
                required
              />
            </div>
          </div>

          <button type="submit" className="au-btn" disabled={loading}>
            {loading ? (
              <>
                <span className="au-spin" aria-hidden="true" />
                {t("copy.auth.forgot.submitting")}
              </>
            ) : (
              <>
                <NavIcon name="send" size={15} />
                {t("copy.auth.forgot.submit")}
              </>
            )}
          </button>
        </form>
      )}

      <p className="au-alt">
        <Link href="/login" className="au-back">
          <NavIcon name="arrowUp" size={14} className="au-arrow-back" />
          {t("copy.auth.forgot.back_link")}
        </Link>
      </p>
    </AuthShell>
  );
}
