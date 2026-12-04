"use client";

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import Time from "@/components/Time";
import { NavIcon } from "@/components/NavIcons";
import { useCopy } from "@/lib/copy-client";

type Provider = "gmail" | "outlook" | "imap" | "forward_alias";

interface EmailConnection {
  id: string;
  provider: Provider;
  address: string;
  status: string;
  paused?: boolean;
  folder?: string | null;
  imapHost?: string | null;
  imapPort?: number | null;
  defaultJobId?: string | null;
  autoRoute?: boolean;
  lastPollAt?: string | null;
  errorDetail?: string | null;
  hasCredential?: boolean;
  forwardAddress?: string | null;
  forwardVerifyCode?: string | null;
  forwardVerifyUrl?: string | null;
  forwardVerifyAt?: string | null;
}

interface Job {
  id: string;
  title: string;
  status?: string;
}

interface Options {
  gmailOAuth: boolean;
  outlookOAuth: boolean;
  inboundDomain: string;
}

interface TestResult {
  ok: boolean;
  messages?: number;
  folders?: string[];
  error?: string;
  hint?: string | null;
}

const PROVIDER_LABEL: Record<Provider, string> = {
  gmail: "Gmail",
  outlook: "Outlook",
  imap: "Webmail",
  forward_alias: "Forwarding",
};

/**
 * IMAP servers for the hosts recruiters most often use. "Auto" is the cPanel /
 * Plesk convention of mail.<domain>, which covers most company webmail.
 */
const IMAP_PRESETS: { id: string; label: string; host: string | null }[] = [
  { id: "auto", label: "My company's webmail (cPanel, Plesk…)", host: null },
  { id: "gmail", label: "Gmail with an App Password", host: "imap.gmail.com" },
  { id: "zoho-in", label: "Zoho Mail (India)", host: "imap.zoho.in" },
  { id: "zoho", label: "Zoho Mail (global)", host: "imap.zoho.com" },
  { id: "hostinger", label: "Hostinger", host: "imap.hostinger.com" },
  { id: "godaddy", label: "GoDaddy", host: "imap.secureserver.net" },
  { id: "yahoo", label: "Yahoo Mail", host: "imap.mail.yahoo.com" },
  { id: "other", label: "Other (enter the server)", host: "" },
];

/** APG tabs keyboard: Left/Right wrap, Home/End jump; activation is the tab's own onClick. */
function tabKeys(e: KeyboardEvent<HTMLElement>) {
  if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
  const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  if (tabs.length === 0) return;
  const i = Math.max(0, tabs.indexOf((e.target as HTMLElement).closest('[role="tab"]') as HTMLButtonElement));
  const n = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
  e.preventDefault();
  tabs[n].focus();
  tabs[n].click();
}

type Tone = "ok" | "warn" | "bad" | "mute";

/** One reading of a mailbox's state, shared by the rows and the header. */
function statusOf(conn: EmailConnection): { tone: Tone; text: string; paused: boolean } {
  const isForward = conn.provider === "forward_alias";
  const paused = conn.paused ?? conn.status === "revoked";
  const waiting = isForward && !conn.lastPollAt && !paused && conn.status !== "error";
  if (paused) return { tone: "mute", text: "Paused", paused };
  if (conn.status === "error") return { tone: "bad", text: "Error", paused };
  if (waiting) return { tone: "warn", text: "Waiting for mail", paused };
  return { tone: "ok", text: "Active", paused };
}

function GoogleIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.8Z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z" />
    </svg>
  );
}

function MicrosoftIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path fill="#F25022" d="M2 2h9.5v9.5H2z" />
      <path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
      <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" />
      <path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
    </svg>
  );
}

function ForwardIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M14 5l6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20 11H10a6 6 0 0 0-6 6v1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ChevronIcon({ open }: { open?: boolean }) {
  return (
    <svg className={`em-chev${open ? " is-open" : ""}`} width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Spinner() {
  return (
    <svg className="em-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4Z" />
    </svg>
  );
}

function ProviderIcon({ provider, size = 18 }: { provider: Provider; size?: number }) {
  if (provider === "gmail") return <GoogleIcon size={size} />;
  if (provider === "outlook") return <MicrosoftIcon size={size} />;
  if (provider === "forward_alias") return <ForwardIcon size={size} />;
  return <NavIcon name="email" size={size} />;
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="em-btn em-btn-line em-btn-sm"
      disabled={!value}
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      <NavIcon name={copied ? "check" : "copy"} size={13} />
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export default function EmailSettingsPage({ params }: { params: { tenant: string } }) {
  const t = useCopy();
  const { tenant } = params;

  const [connections, setConnections] = useState<EmailConnection[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [options, setOptions] = useState<Options | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // --- step 1: where applications go (shared by every method) ---------------
  const [jobId, setJobId] = useState("");
  const [autoRoute, setAutoRoute] = useState(false);

  // --- step 2: how the mail reaches Pratibha ---------------------------------
  const [method, setMethod] = useState<Provider>("gmail");

  // IMAP form
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  // Matches the default method, so the Gmail tab starts with Gmail's server.
  const [preset, setPreset] = useState("gmail");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [host, setHost] = useState("");
  const [port, setPort] = useState(993);
  const [username, setUsername] = useState("");
  const [folder, setFolder] = useState("INBOX");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);

  // Forwarding form
  const [forwardFrom, setForwardFrom] = useState("");

  const load = useCallback(() => {
    fetch(`/api/${tenant}/email-connections`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        setConnections(data.connections ?? []);
        setJobs(data.jobs ?? []);
        setOptions(data.options ?? null);
      })
      .catch(() => setError("Failed to load email settings"));
  }, [tenant]);

  useEffect(load, [load]);

  // The Google/Microsoft sign-in comes back here with ?connected= or ?error=.
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const connected = search.get("connected");
    const failed = search.get("error");
    if (connected) setMessage(`Connected ${connected}. New mail will be picked up automatically.`);
    if (failed) setError(failed);
    if (connected || failed) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  // A forwarding address waiting on Gmail's confirmation mail is checked again
  // every few seconds, so the code appears without a manual refresh.
  const awaitingMail = connections.some((c) => c.provider === "forward_alias" && !c.lastPollAt && !c.forwardVerifyCode);
  useEffect(() => {
    if (!awaitingMail) return;
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [awaitingMail, load]);

  // cPanel, Plesk and most hosts serve IMAP at mail.<domain>, so the server is
  // derived from the address and the user never has to know it.
  // A preset names the server outright; "other" leaves it to the user.
  const presetHost = IMAP_PRESETS.find((p) => p.id === preset)?.host;
  const guessedHost = useMemo(() => {
    if (presetHost != null) return presetHost;
    const domain = address.split("@")[1];
    return domain ? `mail.${domain}` : "";
  }, [address, presetHost]);
  const manualHost = showAdvanced || preset === "other";
  const effectiveHost = manualHost && host ? host : guessedHost;

  const jobChosen = Boolean(jobId);

  function startOAuth(provider: "gmail" | "outlook", loginHint?: string, forJob?: { jobId: string; autoRoute: boolean }) {
    const target = forJob ?? { jobId, autoRoute };
    const query = new URLSearchParams({ jobId: target.jobId, autoRoute: String(target.autoRoute) });
    if (loginHint) query.set("loginHint", loginHint);
    window.location.href = `/api/${tenant}/email-connections/oauth/${provider}?${query.toString()}`;
  }

  function imapPayload() {
    return {
      address,
      imapHost: effectiveHost,
      imapPort: Number(port),
      imapSecure: Number(port) !== 143,
      imapUsername: username || address,
      imapPassword: password,
      folder,
    };
  }

  async function runTest() {
    setTesting(true);
    setTest(null);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/${tenant}/email-connections/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(imapPayload()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.message || "Could not test the mailbox");
      else setTest(data.result);
    } finally {
      setTesting(false);
    }
  }

  async function create(body: Record<string, unknown>, okMessage: string): Promise<boolean> {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/${tenant}/email-connections`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, defaultJobId: jobId, autoRoute }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Could not connect the mailbox");
        return false;
      }
      setMessage(okMessage);
      load();
      return true;
    } finally {
      setSaving(false);
    }
  }

  async function saveImap() {
    const ok = await create(
      { provider: "imap", ...imapPayload() },
      `Connected ${address}. New mail will be picked up automatically.`
    );
    if (ok) {
      setPassword("");
      setTest(null);
    }
  }

  async function createForward() {
    const ok = await create(
      { provider: "forward_alias", address: forwardFrom },
      "Forwarding address created. Follow the steps below it to switch forwarding on."
    );
    if (ok) setForwardFrom("");
  }

  async function patch(id: string, body: Record<string, unknown>, okMessage: string) {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/${tenant}/email-connections/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.message || "Update failed");
      return;
    }
    setMessage(okMessage);
    load();
  }

  async function remove(conn: EmailConnection) {
    const what = conn.provider === "forward_alias" ? `the forwarding address for ${conn.address}` : conn.address;
    if (!window.confirm(`Disconnect ${what}? Candidates already imported are kept.`)) return;
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/${tenant}/email-connections/${conn.id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.message || "Could not disconnect the mailbox");
      return;
    }
    setMessage(`Disconnected ${conn.address}.`);
    load();
  }

  const methods: { id: Provider; title: string; desc: string }[] = [
    { id: "gmail", title: "Gmail", desc: "Gmail or Google Workspace" },
    { id: "outlook", title: "Outlook", desc: "Outlook.com or Microsoft 365" },
    { id: "imap", title: "Webmail", desc: "cPanel, Zoho, Hostinger, any IMAP" },
    { id: "forward_alias", title: "Forwarding", desc: "No password: forward mail to us" },
  ];

  const attention = connections.filter((c) => statusOf(c).tone === "bad").length;

  const imapForm = (
    <>
      <div className="em-grid2">
        <div className="em-field">
          <label htmlFor="address">Email address</label>
          <input
            id="address"
            type="email"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={preset === "gmail" ? "you@gmail.com" : "you@yourcompany.com"}
            className="em-input"
          />
        </div>
        <div className="em-field">
          <label htmlFor="password">{preset === "gmail" ? "App Password" : "Mailbox password"}</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            placeholder={preset === "gmail" ? "16-letter App Password" : "the password you use for webmail"}
            className="em-input"
          />
          {preset === "gmail" && (
            <p className="em-hint">
              Needs 2-Step Verification. Create one at{" "}
              <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">
                myaccount.google.com/apppasswords
              </a>
              , and make sure IMAP is on in Gmail settings.
            </p>
          )}
        </div>
      </div>

      {method === "imap" && (
        <div className="em-field">
          <label htmlFor="preset">Mail host</label>
          <span className="em-select">
            <select
              id="preset"
              value={preset}
              onChange={(e) => {
                setPreset(e.target.value);
                setHost("");
                setShowAdvanced(false);
              }}
            >
              {IMAP_PRESETS.filter((p) => p.id !== "gmail").map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <ChevronIcon />
          </span>
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          if (!showAdvanced && !host) setHost(guessedHost);
          setShowAdvanced((v) => !v);
        }}
        className="em-link-btn"
        aria-expanded={showAdvanced}
      >
        <NavIcon name="sliders" size={14} />
        {showAdvanced ? "Hide" : "Show"} advanced settings
        <ChevronIcon open={showAdvanced} />
      </button>

      {manualHost ? (
        <div className="em-adv">
          <div className="em-grid2">
            <div className="em-field">
              <label htmlFor="host">IMAP server</label>
              <input id="host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="mail.yourcompany.com" className="em-input" />
              <p className="em-hint">Detected from your address. Change it only if your host is different.</p>
            </div>
            <div className="em-field">
              <label htmlFor="port">Port</label>
              <span className="em-select">
                <select id="port" value={port} onChange={(e) => setPort(Number(e.target.value))}>
                  <option value={993}>993 — SSL/TLS (recommended)</option>
                  <option value={143}>143 — STARTTLS</option>
                </select>
                <ChevronIcon />
              </span>
            </div>
            <div className="em-field">
              <label htmlFor="user">Username</label>
              <input
                id="user"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={address || "defaults to the full email address"}
                className="em-input"
              />
            </div>
            <div className="em-field">
              <label htmlFor="folder">Folder</label>
              <input id="folder" value={folder} onChange={(e) => setFolder(e.target.value)} className="em-input" />
            </div>
          </div>
        </div>
      ) : (
        <p className="em-hint">
          Server, port and folder are detected automatically{effectiveHost ? ` (${effectiveHost}:${port})` : ""}.
        </p>
      )}

      <div className="em-actions em-actions-main">
        <button type="button" onClick={runTest} disabled={testing || !address || !password || !effectiveHost} className="em-btn em-btn-line">
          {testing && <Spinner />}
          {testing ? "Testing…" : "Test connection"}
        </button>
        <button
          type="button"
          onClick={saveImap}
          disabled={saving || !address || !password || !effectiveHost || !jobChosen}
          className="em-btn em-btn-amber"
        >
          {saving && <Spinner />}
          {saving ? "Connecting…" : "Connect mailbox"}
        </button>
      </div>

      {test && (
        <div className={`em-test ${test.ok ? "is-ok" : "is-bad"}`} role="status">
          {test.ok ? (
            <>
              <b>
                <NavIcon name="check" size={14} />
                Signed in successfully.
              </b>
              <span>
                {test.messages} {test.messages === 1 ? "message" : "messages"} in {folder}.
              </span>
              {test.folders && test.folders.length > 0 && <small>Folders: {test.folders.slice(0, 12).join(", ")}</small>}
            </>
          ) : (
            <>
              <b>
                <NavIcon name="alert" size={14} />
                Could not sign in.
              </b>
              <span>{test.error}</span>
              {test.hint && <small>{test.hint}</small>}
            </>
          )}
        </div>
      )}

      <p className="em-hint em-foot-hint">
        <NavIcon name="lock" size={13} />
        The password is encrypted before it is stored and is never shown again. On first connect, mail from the last 7
        days is imported.
      </p>
    </>
  );

  return (
    <div className="em">
      <div className="em-head">
        <span className="em-head-ico" aria-hidden>
          <NavIcon name="email" size={20} />
        </span>
        <div className="em-head-text">
          <h1>{t("copy.portal.settings.email.title")}</h1>
          <p>{t("copy.portal.settings.email.intro")}</p>
        </div>
      </div>

      {error && (
        <div className="em-notice is-error" role="alert">
          <NavIcon name="alert" size={16} />
          {error}
        </div>
      )}
      {message && (
        <div className="em-notice is-ok" role="status">
          <NavIcon name="check" size={16} />
          {message}
        </div>
      )}

      <section className="em-card" aria-labelledby="em-connect-h">
        <header className="em-card-head">
          <span className="em-card-ico" aria-hidden>
            <NavIcon name="plus" size={18} />
          </span>
          <div>
            <h2 id="em-connect-h">Connect a mailbox</h2>
            <p>You can connect as many mailboxes as you like.</p>
          </div>
        </header>

        <div className="em-step">
          <div className="em-step-head">
            <span className="em-step-n" aria-hidden>1</span>
            <h3 id="em-step1-h">Which job do these applications belong to?</h3>
          </div>
          <div
            className="em-choices"
            role="radiogroup"
            aria-labelledby="em-step1-h"
            onKeyDown={(e) => {
              if (e.altKey || e.ctrlKey || e.metaKey) return;
              if (!["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"].includes(e.key)) return;
              e.preventDefault();
              const next = !autoRoute;
              setAutoRoute(next);
              e.currentTarget.querySelector<HTMLButtonElement>(`[data-auto="${next}"]`)?.focus();
            }}
          >
            {[
              { auto: true, title: "All jobs", desc: "One mailbox for every open role. Each application is matched to a job from its subject line.", icon: "listChecks" as const },
              { auto: false, title: "One job only", desc: "File everything from this mailbox into a single job.", icon: "jobs" as const },
            ].map((opt) => {
              const selected = autoRoute === opt.auto;
              return (
                <button key={opt.title} type="button" role="radio" aria-checked={selected} tabIndex={selected ? 0 : -1} data-auto={String(opt.auto)} onClick={() => setAutoRoute(opt.auto)} className="em-choice">
                  <span className="em-choice-ico" aria-hidden>
                    <NavIcon name={opt.icon} size={17} />
                  </span>
                  <span className="em-choice-text">
                    <b>{opt.title}</b>
                    <span>{opt.desc}</span>
                  </span>
                  <span className="em-radio" aria-hidden />
                </button>
              );
            })}
          </div>
          <div className="em-field em-field-job">
            <label htmlFor="job" className="sr-only">{autoRoute ? "Fallback job" : "File candidates into"}</label>
            <span className="em-select">
              <select id="job" value={jobId} onChange={(e) => setJobId(e.target.value)}>
                <option value="">{autoRoute ? "Fallback job (for mail that matches no role)…" : "File candidates into…"}</option>
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title}
                  </option>
                ))}
              </select>
              <ChevronIcon />
            </span>
            {autoRoute && (
              <p className="em-hint">
                Applications that do not clearly name a role land in the fallback job instead of being dropped, so nothing is lost.
              </p>
            )}
          </div>
        </div>

        <div className="em-step">
          <div className="em-step-head">
            <span className="em-step-n" aria-hidden>2</span>
            <h3>How should Pratibha get the mail?</h3>
          </div>
          <div className="em-methods" role="tablist" aria-label="Method" onKeyDown={tabKeys}>
            {methods.map((m) => {
              const selected = method === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  id={`em-tab-${m.id}`}
                  aria-selected={selected}
                  aria-controls="em-method-panel"
                  tabIndex={selected ? 0 : -1}
                  className="em-method"
                  onClick={() => {
                    setMethod(m.id);
                    setTest(null);
                    setPreset(m.id === "gmail" ? "gmail" : "auto");
                    setHost("");
                    setShowAdvanced(false);
                  }}
                >
                  <span className="em-method-ico" aria-hidden>
                    <ProviderIcon provider={m.id} size={22} />
                  </span>
                  <span className="em-method-text">
                    <b>{m.title}</b>
                    <span>{m.desc}</span>
                  </span>
                  <span className="em-method-check" aria-hidden>
                    <NavIcon name="check" size={12} />
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="em-details" role="tabpanel" id="em-method-panel" aria-labelledby={`em-tab-${method}`}>
          {!jobChosen && (
            <p className="em-note">
              <NavIcon name="alert" size={15} />
              <span>
                {jobs.length === 0 ? (
                  <>
                    You have no jobs yet, and every mailbox needs one to file applications into.{" "}
                    <Link href={`/${tenant}/jobs/new`}>Create a job</Link> first, then come back here.
                  </>
                ) : (
                  <>
                    Choose a job in step 1 above (<em>File candidates into…</em>) — the buttons below stay off until you do.
                  </>
                )}
              </span>
            </p>
          )}

          {method === "gmail" && (
            <>
              {options?.gmailOAuth ? (
                <>
                  <div className="em-actions">
                    <button type="button" disabled={!jobChosen} onClick={() => startOAuth("gmail")} className="em-btn em-btn-brand">
                      <GoogleIcon size={18} />
                      Sign in with Google
                    </button>
                  </div>
                  <p className="em-hint">The safest way: no password is shared, and you can withdraw access any time from your Google account.</p>
                  <div className="em-divider">or use an App Password</div>
                </>
              ) : (
                <p className="em-note is-info">
                  <NavIcon name="alert" size={15} />
                  <span>Google sign-in is not switched on for this workspace yet. Use a Gmail App Password below, or forwarding.</span>
                </p>
              )}
              {imapForm}
            </>
          )}

          {method === "outlook" &&
            (options?.outlookOAuth ? (
              <>
                <div className="em-actions">
                  <button type="button" disabled={!jobChosen} onClick={() => startOAuth("outlook")} className="em-btn em-btn-brand">
                    <MicrosoftIcon size={18} />
                    Sign in with Microsoft
                  </button>
                </div>
                <p className="em-hint">
                  Works with Outlook.com, Hotmail, Live and Microsoft 365 work accounts. For Microsoft 365, IMAP must be allowed for
                  the mailbox (it is by default).
                </p>
              </>
            ) : (
              <p className="em-note is-info">
                <NavIcon name="alert" size={15} />
                <span>
                  Microsoft sign-in is not switched on for this workspace yet, and Outlook no longer accepts mailbox passwords. Use{" "}
                  <strong>Forwarding</strong> for now — it works with every Outlook account.
                </span>
              </p>
            ))}

          {method === "imap" && imapForm}

          {method === "forward_alias" && (
            <>
              <p className="em-lead">
                Pratibha gives you a private address. Set your mailbox to forward to it — Gmail, Outlook, cPanel and most webmail
                can — and every application is fetched straight from there. No password is shared.
              </p>
              <div className="em-field">
                <label htmlFor="forward-from">Which mailbox will forward?</label>
                <div className="em-inline">
                  <input
                    id="forward-from"
                    type="email"
                    value={forwardFrom}
                    onChange={(e) => setForwardFrom(e.target.value)}
                    placeholder="careers@yourcompany.com"
                    className="em-input"
                  />
                  <button type="button" onClick={createForward} disabled={saving || !forwardFrom || !jobChosen} className="em-btn em-btn-amber">
                    {saving && <Spinner />}
                    Create forwarding address
                  </button>
                </div>
                {!jobChosen && forwardFrom && <p className="em-hint is-warn">Pick a job in step 1 to turn this button on.</p>}
                <p className="em-hint">
                  You will get an address like <code>{tenant}.xxxxxxxxxx@{options?.inboundDomain ?? "in.pratibha.tech"}</code> and
                  step-by-step instructions for your mail provider.
                </p>
              </div>
            </>
          )}
        </div>
      </section>

      <section className="em-boxes" aria-labelledby="em-boxes-h">
        <div className="em-boxes-head">
          <h2 id="em-boxes-h">Connected mailboxes</h2>
          {connections.length > 0 && (
            <span className="em-boxes-meta">
              <span className="em-count">{connections.length}</span>
              {attention > 0 && (
                <span className="em-count is-bad">
                  <i aria-hidden />
                  {attention} {attention === 1 ? "needs" : "need"} attention
                </span>
              )}
            </span>
          )}
        </div>
        {connections.length === 0 ? (
          <div className="em-empty">
            <span className="em-empty-ico" aria-hidden>
              <NavIcon name="email" size={20} />
            </span>
            <p>Nothing connected yet.</p>
          </div>
        ) : (
          <ul className="em-list" role="list">
            {connections.map((conn) => (
              <ConnectionRow
                key={conn.id}
                conn={conn}
                jobs={jobs}
                onPatch={patch}
                onRemove={remove}
                onReconnect={(c) =>
                  startOAuth(c.provider as "gmail" | "outlook", c.address, {
                    jobId: c.defaultJobId ?? "",
                    autoRoute: Boolean(c.autoRoute),
                  })
                }
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ForwardingSetup({ conn }: { conn: EmailConnection }) {
  const [guide, setGuide] = useState<"gmail" | "outlook" | "cpanel">(
    /@(gmail|googlemail)\.com$/i.test(conn.address) ? "gmail" : /@(outlook|hotmail|live|msn)\./i.test(conn.address) ? "outlook" : "gmail"
  );
  const alias = conn.forwardAddress ?? "";

  const steps: Record<typeof guide, ReactNode[]> = {
    gmail: [
      <>In Gmail, open <strong>Settings → See all settings → Forwarding and POP/IMAP</strong>.</>,
      <>Click <strong>Add a forwarding address</strong>, paste the address above, then <strong>Next → Proceed</strong>.</>,
      <>Gmail sends a confirmation code to Pratibha. It appears on this card within a minute — enter it in Gmail and click <strong>Verify</strong>.</>,
      <>Choose <strong>Forward a copy of incoming mail to</strong> this address, keep Gmail&apos;s copy in the inbox, and <strong>Save changes</strong>.</>,
      <>Only want applications? Instead of forwarding everything, create a filter (e.g. <em>Has attachment</em>) with the action <strong>Forward it to</strong> this address.</>,
    ],
    outlook: [
      <>In Outlook on the web, open <strong>Settings → Mail → Forwarding</strong>.</>,
      <>Turn on <strong>Enable forwarding</strong>, paste the address above, tick <strong>Keep a copy of forwarded messages</strong>, and <strong>Save</strong>.</>,
      <>Using a rule instead? Pick the action <strong>Redirect to</strong> rather than &quot;Forward to&quot;, so the applicant stays the sender.</>,
      <>Microsoft 365 work accounts: if forwarded mail never arrives, your admin must allow automatic external forwarding (Microsoft Defender → Anti-spam → Outbound policy).</>,
    ],
    cpanel: [
      <>In cPanel, open <strong>Email → Forwarders → Add Forwarder</strong>.</>,
      <>Enter your mailbox ({conn.address}) as the address to forward, choose <strong>Forward to email address</strong>, paste the address above, and click <strong>Add Forwarder</strong>.</>,
      <>Using Roundcube webmail instead? <strong>Settings → Filters</strong>, add a filter with the action <strong>Redirect message to</strong> this address.</>,
    ],
  };

  return (
    <div className="em-fwd">
      <div className="em-field">
        <label>Forward {conn.address} to</label>
        <div className="em-fwd-alias">
          <code className={alias ? undefined : "is-empty"}>{alias || "Not generated yet"}</code>
          <CopyButton value={alias} />
        </div>
        <p className="em-hint">Keep this address private: anything sent to it is filed as an application.</p>
      </div>

      {(conn.forwardVerifyCode || conn.forwardVerifyUrl) && (
        <div className="em-test is-ok">
          <b>
            <NavIcon name="check" size={14} />
            Gmail sent a confirmation{conn.forwardVerifyAt ? <> (<Time value={conn.forwardVerifyAt} format="ago" />)</> : null}.
          </b>
          {conn.forwardVerifyCode && (
            <span className="em-fwd-code">
              Code: <code>{conn.forwardVerifyCode}</code>
              <CopyButton value={conn.forwardVerifyCode} />
            </span>
          )}
          {conn.forwardVerifyUrl && (
            <span>
              Or{" "}
              <a href={conn.forwardVerifyUrl} target="_blank" rel="noreferrer">
                confirm forwarding in Gmail
              </a>{" "}
              while signed in to {conn.address}.
            </span>
          )}
        </div>
      )}

      <div className="em-tabs" role="tablist" aria-label="Your mail provider" onKeyDown={tabKeys}>
        {(["gmail", "outlook", "cpanel"] as const).map((g) => (
          <button
            key={g}
            type="button"
            role="tab"
            id={`em-guide-${conn.id}-${g}`}
            aria-selected={guide === g}
            aria-controls={`em-guide-panel-${conn.id}`}
            tabIndex={guide === g ? 0 : -1}
            onClick={() => setGuide(g)}
          >
            {g === "gmail" ? "Gmail" : g === "outlook" ? "Outlook / Microsoft 365" : "cPanel / webmail"}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`em-guide-panel-${conn.id}`} aria-labelledby={`em-guide-${conn.id}-${guide}`}>
        <ol className="em-steps" role="list">
          {steps[guide].map((step, i) => (
            <li key={i}>
              <span className="em-steps-n" aria-hidden>{i + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function ConnectionRow({
  conn,
  jobs,
  onPatch,
  onRemove,
  onReconnect,
}: {
  conn: EmailConnection;
  jobs: Job[];
  onPatch: (id: string, body: Record<string, unknown>, okMessage: string) => Promise<void>;
  onRemove: (conn: EmailConnection) => Promise<void>;
  onReconnect: (conn: EmailConnection) => void;
}) {
  const [newPassword, setNewPassword] = useState("");
  const isForward = conn.provider === "forward_alias";
  const isOAuth = conn.provider === "gmail" || conn.provider === "outlook";
  // A new forwarding address opens with its setup steps showing.
  const [open, setOpen] = useState(isForward && !conn.lastPollAt);

  const status = statusOf(conn);
  const { paused } = status;

  const how =
    conn.provider === "gmail"
      ? "Google sign-in"
      : conn.provider === "outlook"
        ? "Microsoft sign-in"
        : isForward
          ? "forwarding"
          : `${conn.imapHost}:${conn.imapPort} · ${conn.folder}`;

  return (
    <li className={`em-box em-box-${status.tone}`} data-open={open ? "true" : undefined}>
      <div className="em-box-main">
        <span className={`em-mark ${conn.provider}`} aria-hidden>
          <ProviderIcon provider={conn.provider} size={22} />
        </span>
        <div className="em-box-text">
          <div className="em-box-title">
            <b>{conn.address}</b>
            <span className="em-prov">{PROVIDER_LABEL[conn.provider] ?? conn.provider}</span>
            <span className={`em-pill ${status.tone}`}>
              <i aria-hidden />
              {status.text}
            </span>
          </div>
          <span className="em-meta">
            {how} · {conn.autoRoute ? "all jobs" : "one job"}
            {conn.lastPollAt && (
              <>
                {" "}
                · {isForward ? "last mail" : "last checked"} <Time value={conn.lastPollAt} />
              </>
            )}
          </span>
          {conn.errorDetail && (
            <span className="em-err">
              <NavIcon name="alert" size={13} />
              {conn.errorDetail}
            </span>
          )}
        </div>
        <div className="em-box-side">
          {isOAuth && conn.status === "error" && !open && (
            <button type="button" className="em-btn em-btn-amber em-btn-sm" onClick={() => onReconnect(conn)}>
              Sign in again
            </button>
          )}
          <button type="button" className="em-btn em-btn-line em-btn-sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Close" : "Manage"}
            <ChevronIcon open={open} />
          </button>
        </div>
      </div>

      {open && (
        <div className="em-box-panel">
          {isForward && <ForwardingSetup conn={conn} />}

          <div className="em-grid2">
            <div className="em-field">
              <label htmlFor={`route-${conn.id}`}>Routing</label>
              <span className="em-select">
                <select
                  id={`route-${conn.id}`}
                  defaultValue={conn.autoRoute ? "auto" : "fixed"}
                  onChange={(e) =>
                    onPatch(
                      conn.id,
                      { autoRoute: e.target.value === "auto" },
                      e.target.value === "auto" ? "Now matching applications to all open jobs." : "Now filing everything into one job."
                    )
                  }
                >
                  <option value="auto">All jobs — match each application to a role</option>
                  <option value="fixed">One job only</option>
                </select>
                <ChevronIcon />
              </span>
            </div>

            <div className="em-field">
              <label htmlFor={`job-${conn.id}`}>{conn.autoRoute ? "Fallback job" : "File candidates into"}</label>
              <span className="em-select">
                <select
                  id={`job-${conn.id}`}
                  defaultValue={conn.defaultJobId ?? ""}
                  onChange={(e) => onPatch(conn.id, { defaultJobId: e.target.value }, "Destination job updated.")}
                >
                  <option value="">Select a job…</option>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title}
                    </option>
                  ))}
                </select>
                <ChevronIcon />
              </span>
            </div>
          </div>

          {conn.provider === "imap" && (
            <div className="em-field em-field-half">
              <label htmlFor={`pw-${conn.id}`}>Change password</label>
              <input
                id={`pw-${conn.id}`}
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="enter a new mailbox password"
                className="em-input"
              />
            </div>
          )}

          <div className="em-actions">
            {conn.provider === "imap" && (
              <button
                type="button"
                onClick={async () => {
                  await onPatch(conn.id, { imapPassword: newPassword }, "Password updated and verified.");
                  setNewPassword("");
                }}
                disabled={!newPassword}
                className="em-btn em-btn-amber"
              >
                Save password
              </button>
            )}

            {isOAuth && (
              <button type="button" onClick={() => onReconnect(conn)} className="em-btn em-btn-amber">
                Sign in again
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onPatch(
                  conn.id,
                  { status: paused ? "connected" : "revoked" },
                  paused ? "Mailbox resumed." : "Mailbox paused — no new mail will be read."
                )
              }
              className="em-btn em-btn-line"
            >
              {paused ? "Resume" : "Pause"}
            </button>

            <button type="button" onClick={() => onRemove(conn)} className="em-btn em-btn-danger">
              Disconnect
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
