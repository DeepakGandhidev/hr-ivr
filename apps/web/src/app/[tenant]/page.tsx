"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useCopy, type CopyFn } from "@/lib/copy-client";
import { NavIcon, type NavIconName } from "@/components/NavIcons";

/**
 * The overview, rebuilt to the client's reference design.
 *
 * The organising idea of that design is that Pratibha does the work and the
 * human makes decisions — so "Needs you" is the first thing on the page and
 * the funnel highlights the one stage that waits on a person. Everything here
 * is real data; where the schema cannot answer a question the design asks
 * (which reports have been *read*, for instance) the label says what the
 * number actually is rather than implying we know more than we do.
 */

interface Job {
  id: string;
  title: string;
  status: string;
  createdAt?: string;
  _count: { candidates: number };
}

interface Mailbox {
  id: string;
  address: string;
  status: string;
  autoRoute: boolean;
  lastPollAt: string | null;
  errorDetail: string | null;
}

interface Candidate {
  id: string;
  name: string | null;
  email: string | null;
  phoneE164: string | null;
  jobId: string;
  routedBy: string | null;
  parseFailed: boolean;
  createdAt: string;
}

interface LiveCall {
  id: string;
  startedAt: string;
  language: string | null;
  candidate: { id: string; name: string | null; job: { title: string } };
}

interface Report {
  id: string;
  overallScore: number;
  recommendation: string;
  generatedAt: string;
  interviewCall: { candidate: { id: string; name: string | null; job: { title: string } } };
}

interface Blocked {
  id: string;
  name: string | null;
  jobId: string;
  job: { title: string };
}

interface ActivityEvent {
  at: string;
  kind: string;
  title: string;
  detail: string;
}

interface Overview {
  jobs: Job[];
  mailboxes: Mailbox[];
  recentCandidates: Candidate[];
  liveCall: LiveCall | null;
  recentReports: Report[];
  blockedCandidates: Blocked[];
  funnel: {
    applications: number;
    screened: number;
    shortlisted: number;
    approved: number;
    interviewed: number;
    recommended: number;
  };
  usage: {
    period: string;
    interviewMinutesUsed: number;
    interviewMinuteLimit: number | null;
    interviewsUsed: number;
    interviewLimit: number | null;
    screeningsUsed: number;
    screeningLimit: number | null;
  };
  activity: ActivityEvent[];
  stats: {
    openJobs: number;
    totalJobs: number;
    candidates: number;
    unscreened: number;
    shortlisted: number;
    awaitingApproval: number;
    interviewsCompleted: number;
  };
}

function greeting(t: CopyFn, d = new Date()) {
  const h = d.getHours();
  if (h < 12) return t("copy.portal.overview.greeting_morning");
  if (h < 17) return t("copy.portal.overview.greeting_afternoon");
  return t("copy.portal.overview.greeting_evening");
}

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

/** Elapsed time on a live call, as mm:ss. */
function elapsed(fromIso: string, now: number) {
  const secs = Math.max(0, Math.floor((now - new Date(fromIso).getTime()) / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

/** "DM" for Divya Menon, "D" for a single name, "?" when there is none. */
function initials(name: string | null | undefined) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return (first + last).toUpperCase();
}

const LANGUAGES: Record<string, string> = { en: "English", hi: "Hindi", hinglish: "Hinglish" };

type NeedTone = "hot" | "ok" | "calm";

interface NeedCard {
  key: string;
  icon: NavIconName;
  tone: NeedTone;
  k: string | number;
  title: string;
  detail: string;
  action: { href: string; label: string; primary?: boolean } | null;
}

export default function OverviewPage({ params }: { params: { tenant: string } }) {
  const { tenant } = params;
  const t = useCopy();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const res = await fetch(`/api/${tenant}/overview`);
      const body = await res.json().catch(() => ({}));
      if (cancelled) return;
      if (!res.ok) {
        setError(body.message || t("copy.portal.overview.load_error"));
        return;
      }
      setData(body);
    }
    load();
    // A call in progress is the one thing on this page that changes by the
    // second, so the page re-reads while one is live rather than showing a
    // frozen timer that looks broken.
    const poll = setInterval(load, 20000);
    return () => {
      cancelled = true;
      clearInterval(poll);
    };
  }, [tenant, t]);

  useEffect(() => {
    if (!data?.liveCall) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [data?.liveCall]);

  if (error) return <div className="notice notice-error">{error}</div>;
  if (!data) return <div className="card empty"><p className="muted">{t("copy.portal.overview.loading")}</p></div>;

  const { funnel, stats } = data;
  const openJobs = data.jobs.filter((j) => j.status === "open");
  const healthyMailboxes = data.mailboxes.filter((m) => m.status === "connected");
  const brokenMailboxes = data.mailboxes.filter((m) => m.status !== "connected");
  const pendingReports = data.recentReports.length;

  // Widths are relative to the widest stage, not to a fixed scale: with 187
  // applications and 5 recommendations, a linear scale renders the last four
  // bars as invisible slivers.
  const widest = Math.max(funnel.applications, 1);
  const pct = (n: number) => `${Math.max(n > 0 ? 2 : 0, (n / widest) * 100)}%`;

  const stages: Array<{ k: number; t: string; gate?: boolean }> = [
    { k: funnel.applications, t: t("copy.portal.overview.stage_applications") },
    { k: funnel.screened, t: t("copy.portal.overview.stage_screened") },
    { k: funnel.shortlisted, t: t("copy.portal.overview.stage_shortlisted") },
    { k: funnel.approved, t: t("copy.portal.overview.stage_approved"), gate: true },
    { k: funnel.interviewed, t: t("copy.portal.overview.stage_interviewed") },
    { k: funnel.recommended, t: t("copy.portal.overview.stage_recommended") },
  ];

  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  const summary = t("copy.portal.overview.summary", {
    applications: `${stats.candidates} ${stats.candidates === 1 ? "application" : "applications"}`,
    interviews: `${stats.interviewsCompleted} ${stats.interviewsCompleted === 1 ? "interview" : "interviews"}`,
  });

  // The four decisions, in the order the reference design puts them. Each card
  // keeps the exact copy, count and link of the previous version; only the
  // presentation changed.
  const needs: NeedCard[] = [
    {
      key: "approvals",
      icon: "listChecks",
      tone: stats.awaitingApproval > 0 ? "hot" : "calm",
      k: stats.awaitingApproval,
      title: t("copy.portal.overview.approvals_title"),
      detail: stats.awaitingApproval > 0 ? t("copy.portal.overview.approvals_pending") : t("copy.portal.overview.approvals_none"),
      action:
        stats.awaitingApproval > 0
          ? { href: `/${tenant}/pipeline`, label: t("copy.portal.overview.approvals_button"), primary: true }
          : null,
    },
    {
      key: "reports",
      icon: "templates",
      tone: "calm",
      k: pendingReports,
      // Deliberately "recent", not "unread": nothing records who has read
      // what, and a count that claims otherwise would be a lie.
      title: t("copy.portal.overview.reports_title"),
      detail:
        data.recentReports.length > 0
          ? data.recentReports
              .slice(0, 2)
              .map((r) => `${r.interviewCall.candidate.name ?? "Candidate"} scored ${r.overallScore}`)
              .join(", ")
          : t("copy.portal.overview.reports_none"),
      action: pendingReports > 0 ? { href: `/${tenant}/pipeline`, label: t("copy.portal.overview.reports_button") } : null,
    },
    {
      key: "phone",
      icon: "smartphone",
      tone: data.blockedCandidates.length > 0 ? "hot" : "calm",
      k: data.blockedCandidates.length,
      title:
        data.blockedCandidates.length === 1
          ? t("copy.portal.overview.no_phone_title_one")
          : t("copy.portal.overview.no_phone_title_many"),
      detail:
        data.blockedCandidates.length > 0
          ? t("copy.portal.overview.no_phone_detail", {
              name: data.blockedCandidates[0].name ?? "A candidate",
              job: data.blockedCandidates[0].job.title,
            })
          : t("copy.portal.overview.no_phone_none"),
      action:
        data.blockedCandidates.length > 0
          ? {
              href: `/${tenant}/jobs/${data.blockedCandidates[0].jobId}/candidates`,
              label: t("copy.portal.overview.no_phone_button"),
            }
          : null,
    },
    {
      key: "mailbox",
      icon: "email",
      tone: brokenMailboxes.length ? "hot" : "ok",
      k: brokenMailboxes.length ? brokenMailboxes.length : t("copy.portal.overview.mailbox_all_clear"),
      title: t("copy.portal.overview.mailbox_title"),
      detail:
        data.mailboxes.length === 0
          ? t("copy.portal.overview.mailbox_none")
          : brokenMailboxes.length
            ? `${brokenMailboxes[0].address}: ${brokenMailboxes[0].errorDetail ?? "not connected"}`
            : `${healthyMailboxes[0]?.address} checked ${
                healthyMailboxes[0]?.lastPollAt
                  ? new Date(healthyMailboxes[0].lastPollAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                  : "—"
              }. ${openJobs.length} ${openJobs.length === 1 ? "role" : "roles"} open.`,
      action:
        brokenMailboxes.length > 0 || data.mailboxes.length === 0
          ? { href: `/${tenant}/settings/email`, label: t("copy.portal.overview.mailbox_button") }
          : null,
    },
  ];

  return (
    <div className="ov">
      <header className="ov-hero">
        <div className="ov-hero-main">
          <span className="ov-eyebrow">{dateLabel}</span>
          <h1 className="ov-hello">{greeting(t)}</h1>
          <p className="ov-hero-sub">{summary}</p>
          <div className="ov-hero-actions">
            <Link href={`/${tenant}/jobs/new`} className="ov-btn ov-btn-amber ov-btn-lg">
              {t("copy.portal.overview.new_role")}
            </Link>
          </div>
        </div>
        <dl className="ov-hero-stats">
          <div>
            <dt>Applications</dt>
            <dd>{stats.candidates}</dd>
          </div>
          <div>
            <dt>Interviews</dt>
            <dd>{stats.interviewsCompleted}</dd>
          </div>
          <div>
            <dt>Open roles</dt>
            <dd>{stats.openJobs}</dd>
          </div>
        </dl>
      </header>

      {data.liveCall && (
        <div className="ov-live">
          <span className="ov-pulse" />
          <div className="ov-live-text">
            <b>{t("copy.portal.overview.live_call", { name: data.liveCall.candidate.name ?? "a candidate" })}</b>{" "}
            <span>
              · {data.liveCall.candidate.job.title} · {elapsed(data.liveCall.startedAt, now)} elapsed
              {data.liveCall.language ? ` · ${LANGUAGES[data.liveCall.language] ?? data.liveCall.language}` : ""}
            </span>
          </div>
          <div className="ov-live-stats">
            <div>Interviews <b>{stats.interviewsCompleted}</b></div>
            <div>Reports pending <b>{pendingReports}</b></div>
            <div>
              Mailbox{" "}
              <b className={brokenMailboxes.length ? "bad" : "good"}>
                {data.mailboxes.length === 0 ? "none" : brokenMailboxes.length ? "needs attention" : "healthy"}
              </b>
            </div>
          </div>
        </div>
      )}

      <section className="ov-block" aria-labelledby="ov-needs-h">
        <div className="ov-sec">
          <h2 id="ov-needs-h">{t("copy.portal.overview.needs_heading")}</h2>
          <span className="ov-sec-note">{t("copy.portal.overview.needs_sub")}</span>
        </div>
        <div className="ov-needs">
          {needs.map((n) => (
            <article key={n.key} className={`ov-need ov-need-${n.tone}`}>
              <div className="ov-need-top">
                <span className="ov-need-ico" aria-hidden>
                  <NavIcon name={n.icon} size={18} />
                </span>
                <span className={`ov-need-k${typeof n.k === "string" ? " is-text" : ""}`}>{n.k}</span>
              </div>
              <h3 className="ov-need-t">{n.title}</h3>
              <p className="ov-need-d">{n.detail}</p>
              {n.action && (
                <Link href={n.action.href} className={`ov-btn ov-btn-sm ${n.action.primary ? "ov-btn-amber" : "ov-btn-line"}`}>
                  {n.action.label}
                </Link>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="ov-card ov-funnel" aria-labelledby="ov-funnel-h">
        <div className="ov-card-head">
          <h2 id="ov-funnel-h">{t("copy.portal.overview.funnel_heading")}</h2>
          <span className="ov-card-note">
            Across {openJobs.length} open {openJobs.length === 1 ? "role" : "roles"}
          </span>
        </div>
        <ol className="ov-stages">
          {stages.map((s) => (
            <li key={s.t} className={`ov-stage${s.gate ? " gate" : ""}`}>
              <span className="ov-stage-k">{s.k}</span>
              <span className="ov-stage-t">{s.t}</span>
              <span className="ov-stage-bar">
                <i style={{ width: pct(s.k) }} />
              </span>
            </li>
          ))}
        </ol>
      </section>

      <div className="ov-grid">
        <section className="ov-card" aria-labelledby="ov-roles-h">
          <div className="ov-card-head">
            <h2 id="ov-roles-h">{t("copy.portal.overview.open_roles_heading")}</h2>
            <Link href={`/${tenant}/jobs`} className="ov-link">View all</Link>
          </div>
          {data.jobs.length === 0 ? (
            <p className="ov-empty">
              {t("copy.portal.overview.open_roles_empty")}{" "}
              <Link href={`/${tenant}/jobs/new`}>{t("copy.portal.overview.open_roles_create")}</Link>.
            </p>
          ) : (
            <ul className="ov-roles">
              {data.jobs.slice(0, 6).map((job) => (
                <li key={job.id} className="ov-role">
                  <span className="ov-role-ava" aria-hidden>{job.title.trim().charAt(0).toUpperCase() || "?"}</span>
                  <div className="ov-role-text">
                    <Link href={`/${tenant}/jobs/${job.id}`} className="ov-role-title">{job.title}</Link>
                    {job.createdAt && <small>Created {new Date(job.createdAt).toLocaleDateString()}</small>}
                  </div>
                  <span className="ov-role-n">
                    <b>{job._count.candidates}</b>
                    <small>applied</small>
                  </span>
                  <span className={`ov-pill ${job.status === "open" ? "ok" : job.status === "draft" ? "gate" : "mute"}`}>
                    {job.status}
                  </span>
                  <Link href={`/${tenant}/jobs/${job.id}/shortlist`} className="ov-btn ov-btn-line ov-btn-sm">View</Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="ov-card ov-activity" aria-labelledby="ov-activity-h">
          <div className="ov-card-head">
            <h2 id="ov-activity-h">{t("copy.portal.overview.activity_heading")}</h2>
          </div>
          {data.activity.length === 0 ? (
            <p className="ov-empty">{t("copy.portal.overview.activity_empty")}</p>
          ) : (
            <ol className="ov-feed">
              {data.activity.map((e, i) => (
                <li className="ov-ev" key={`${e.at}-${i}`}>
                  <time>{timeOf(e.at)}</time>
                  <span className="ov-ev-dot" aria-hidden />
                  <div className="ov-ev-text">
                    <b>{e.title}</b>
                    <span>{e.detail}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}

          {data.mailboxes.slice(0, 1).map((m) => (
            <div className="ov-mail" key={m.id}>
              <span className="ov-mail-ico" aria-hidden>
                <NavIcon name="email" size={16} />
              </span>
              <div className="ov-mail-text">
                <b>{m.address}</b>
                <span>
                  {m.autoRoute ? "All roles" : "One role"} ·{" "}
                  {m.lastPollAt ? `checked ${timeOf(m.lastPollAt)}` : "not polled yet"}
                </span>
              </div>
              <span className={`ov-pill ${m.status === "connected" ? "ok" : "bad"}`}>{m.status}</span>
            </div>
          ))}
        </section>
      </div>

      <section className="ov-card" aria-labelledby="ov-latest-h">
        <div className="ov-card-head">
          <h2 id="ov-latest-h">{t("copy.portal.overview.latest_heading")}</h2>
          <Link href={`/${tenant}/pipeline`} className="ov-link">All {stats.candidates}</Link>
        </div>
        {data.recentCandidates.length === 0 ? (
          <p className="ov-empty">{t("copy.portal.overview.latest_empty")}</p>
        ) : (
          <div className="table-wrap">
            <table className="ov-table">
              <thead>
                <tr><th>Candidate</th><th>Role</th><th>Phone</th><th>Source</th><th>Stage</th></tr>
              </thead>
              <tbody>
                {data.recentCandidates.slice(0, 6).map((c) => {
                  const job = data.jobs.find((j) => j.id === c.jobId);
                  const label = c.name ?? c.email ?? "Unnamed";
                  return (
                    <tr key={c.id}>
                      <td>
                        <span className="ov-who">
                          <span className="ov-who-ava" aria-hidden>{initials(c.name ?? c.email)}</span>
                          <Link href={`/${tenant}/candidates/${c.id}`}>{label}</Link>
                        </span>
                      </td>
                      <td>{job?.title ?? "—"}</td>
                      <td className="ov-num">{c.phoneE164 ?? <span className="ov-pill bad">No phone</span>}</td>
                      <td className="ov-muted">{c.routedBy ?? "—"}</td>
                      <td>
                        {c.parseFailed
                          ? <span className="ov-pill mute">CV unreadable</span>
                          : <span className="ov-pill ok">Filed</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
