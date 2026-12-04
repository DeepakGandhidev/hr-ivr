"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ActionMenu, { type ActionMenuItem } from "@/components/ActionMenu";
import { useArchiveJob } from "@/components/JobActions";
import {
  approvalStripText,
  JobShellError,
  JobTabs,
  PublishChip,
  useJobSummary,
} from "@/components/JobShell";
import Markdown from "@/components/Markdown";
import Time from "@/components/Time";
import { copyText, useToast } from "@/components/Toast";
import { daysBetween, plural } from "@/lib/format";
import { NavIcon } from "@/components/NavIcons";

const DIFFICULTY: Record<string, string> = {
  easy: "Easy",
  moderate: "Moderate",
  hard: "Hard",
  expert: "Expert",
};

/**
 * Stored requirements, one chip per line. A requirement pasted in as several
 * lines is several requirements; each wraps inside its own chip rather than
 * becoming one giant chip that overlaps its neighbours.
 */
function requirementLines(list: unknown): string[] {
  const items = Array.isArray(list) ? list.map(String) : [];
  return items
    .flatMap((item) => item.split(/\r?\n+/))
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}

const capitalise = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * The job hub — the JD Studio tab.
 *
 * Everything a recruiter needs to know about one role before opening a tab:
 * what is waiting on them, how far hiring has got, what the role is, how
 * Pratibha interviews for it, and the JD itself.
 */
export default function JobHubPage({ params }: { params: { tenant: string; id: string } }) {
  const { tenant, id } = params;
  const router = useRouter();
  const { summary, error } = useJobSummary();
  const toast = useToast();

  const archive = useArchiveJob({
    tenant,
    jobId: id,
    title: summary?.job.title ?? "this job",
    candidateCount: summary?.counts.applications ?? 0,
    onArchived: () => {
      router.push(`/${tenant}/jobs`);
      router.refresh();
    },
  });

  if (error) return <JobShellError />;

  if (!summary) {
    return (
      <div className="jm">
        <div className="job-head">
          <Link href={`/${tenant}/jobs`} className="job-back">
            <span aria-hidden="true">←</span> Jobs
          </Link>
          <div className="job-head-row">
            <div className="skeleton skeleton-title" aria-hidden="true" />
          </div>
        </div>
        <JobTabs active="studio" />
        <p className="muted">Loading…</p>
      </div>
    );
  }

  const { job, counts, publish, interview, jd, permissions } = summary;
  const base = `/${tenant}/jobs/${id}`;
  const isPublic = publish.state === "live" || publish.state === "live_edited";
  const publicPath = `/j/${job.slug}`;

  const menu: ActionMenuItem[] = [
    ...(isPublic
      ? [
          {
            label: "Copy job page link",
            onSelect: async () => {
              const ok = await copyText(`${window.location.origin}${publicPath}`);
              toast.show(ok ? "Job page link copied" : "Could not copy the link");
            },
          },
        ]
      : []),
    ...(permissions.canArchive ? [{ label: "Archive", danger: true, onSelect: archive.request }] : []),
  ];

  const must = requirementLines(job.mustHaves);
  const good = requirementLines(job.goodToHaves);

  return (
    <div className="jm">
      {/* J20 — header */}
      <div className="job-head">
        <Link href={`/${tenant}/jobs`} className="job-back">
          <span aria-hidden="true">←</span> Jobs
        </Link>
        <div className="job-head-row">
          <div className="job-head-title">
            <h1>{job.title}</h1>
            <PublishChip state={publish.state} />
          </div>
          <div className="job-head-actions">
            {isPublic && (
              <a href={publicPath} target="_blank" rel="noopener noreferrer" className="link-strong">
                View job page <span aria-hidden="true">↗</span>
                <span className="visually-hidden"> (opens in a new tab)</span>
              </a>
            )}
            {permissions.canEdit && (
              <Link href={`${base}/edit`} className="btn-line">
                Edit
              </Link>
            )}
            {menu.length > 0 && <ActionMenu label={`More actions for ${job.title}`} items={menu} />}
          </div>
        </div>
      </div>

      {/* J21 — tabs with live counts */}
      <JobTabs active="studio" />

      {/* J22 — approval strip */}
      {counts.awaitingApproval > 0 && (
        <div className="jh-strip">
          <NavIcon name="alert" size={15} />
          <span className="jh-strip-text">{approvalStripText(counts.awaitingApproval)}</span>
          <Link href={`${base}/shortlist`} className="jh-strip-link">
            Review shortlist <NavIcon name="arrowUp" size={12} className="jh-rot" />
          </Link>
        </div>
      )}

      {/* J23 — funnel, same definitions as the Overview's funnel */}
      <section className="jh-funnel" aria-label="Hiring funnel for this role">
        {(
          [
            [counts.applications, "Applications", "team"],
            [counts.screened, "Screened", "templates"],
            [counts.shortlisted, "Shortlisted", "listChecks"],
            [counts.interviewed, "Interviewed", "interview"],
            [counts.recommended, "Recommended", "sparkles"],
          ] as const
        ).map(([n, label, icon], i) => {
          const top = counts.applications || 0;
          const pct = top > 0 ? Math.max(n > 0 ? 6 : 0, Math.round((n / top) * 100)) : 0;
          return (
            <div key={label} className="jh-stage" data-i={i}>
              <span className="jh-stage-icon">
                <NavIcon name={icon} size={15} />
              </span>
              <strong>{n}</strong>
              <span className="jh-stage-label">{label}</span>
              <span className="jh-stage-bar" aria-hidden="true">
                <i style={{ width: `${pct}%` }} />
              </span>
            </div>
          );
        })}
      </section>

      {/* J24 — role facts and interview setup */}
      <div className="jh-grid">
        <section className="card jh-card" aria-labelledby="role-facts">
          <header className="jh-card-head">
            <span className="jh-icon">
              <NavIcon name="jobs" size={17} />
            </span>
            <h2 id="role-facts">Role facts</h2>
          </header>
          <dl className="jh-facts">
            <div>
              <dt>
                <NavIcon name="mapPin" size={13} /> Location
              </dt>
              <dd className={job.location ? "" : "is-empty"}>{job.location || "Not set"}</dd>
            </div>
            <div>
              <dt>
                <NavIcon name="wallet" size={13} /> Salary band
              </dt>
              <dd className={job.salaryBand ? "" : "is-empty"}>{job.salaryBand || "Not set"}</dd>
            </div>
            <div>
              <dt>
                <NavIcon name="sliders" size={13} /> Experience
              </dt>
              <dd className={job.experienceRange ? "" : "is-empty"}>{job.experienceRange || "Not set"}</dd>
            </div>
            <div>
              <dt>
                <NavIcon name="calendar" size={13} /> Open since
              </dt>
              <dd className={publish.firstPublishedAt ? "" : "is-empty"}>
                {publish.firstPublishedAt ? (
                  <>
                    <Time value={publish.firstPublishedAt} format="date" /> · {plural(daysBetween(publish.firstPublishedAt), "day")}
                  </>
                ) : (
                  "Not published yet"
                )}
              </dd>
            </div>
          </dl>
        </section>

        <section className="card jh-card" aria-labelledby="interview-setup">
          <header className="jh-card-head">
            <span className="jh-icon">
              <NavIcon name="interview" size={17} />
            </span>
            <h2 id="interview-setup">Interview setup for this role</h2>
            {permissions.canEditInterview && (
              <Link href={`/${tenant}/settings/protocols?job=${id}`} className="jh-head-link" aria-label={`Edit interview settings for ${job.title}`}>
                <NavIcon name="pencil" size={13} /> Edit
              </Link>
            )}
          </header>
          <dl className="jh-facts">
            <div>
              <dt>
                <NavIcon name="callWindows" size={13} /> Length and difficulty
              </dt>
              <dd>
                {plural(interview.durationMinutes, "minute")} · {DIFFICULTY[interview.difficulty] ?? interview.difficulty}
              </dd>
            </div>
            <div>
              <dt>
                <NavIcon name="calendar" size={13} /> Call window
              </dt>
              <dd>{capitalise(interview.callWindow)}</dd>
            </div>
            <div>
              <dt>
                <NavIcon name="sparkles" size={13} /> Focus areas
              </dt>
              <dd className={interview.focusAreas.length ? "" : "is-empty"}>{interview.focusAreas.length ? interview.focusAreas.join(", ") : "None set"}</dd>
            </div>
            <div>
              <dt>
                <NavIcon name="globe" size={13} /> Languages
              </dt>
              <dd>{interview.languages.join(", ")}</dd>
            </div>
          </dl>
          {interview.source !== "job" && (
            <p className="jh-note">
              <NavIcon name="rotate" size={13} />
              {interview.source === "workspace" ? "Uses your workspace defaults. Edit to give this role its own." : "Uses Pratibha's defaults."}
            </p>
          )}
        </section>
      </div>

      {/* J25 — requirements */}
      <section className="card jh-card" aria-labelledby="requirements">
        <header className="jh-card-head">
          <span className="jh-icon">
            <NavIcon name="listChecks" size={17} />
          </span>
          <div>
            <h2 id="requirements">Requirements</h2>
            <p>Pratibha screens every CV against these</p>
          </div>
          <span className="jh-head-aside">
            {must.length + good.length} {must.length + good.length === 1 ? "item" : "items"}
          </span>
        </header>
        <div className="jh-req">
          <div>
            <h3 className="jh-req-head must">
              <i /> Must have <span>{must.length}</span>
            </h3>
            {must.length ? (
              <ul className="jh-chips">
                {must.map((m, i) => (
                  <li key={`${i}-${m}`} className="jh-chip must">
                    <NavIcon name="check" size={12} /> {m}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="jh-empty">None set</p>
            )}
          </div>
          <div>
            <h3 className="jh-req-head">
              <i /> Good to have <span>{good.length}</span>
            </h3>
            {good.length ? (
              <ul className="jh-chips">
                {good.map((g, i) => (
                  <li key={`${i}-${g}`} className="jh-chip">
                    <NavIcon name="plus" size={12} /> {g}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="jh-empty">None set</p>
            )}
          </div>
        </div>
      </section>

      {/* J26 — the JD */}
      <JdBlock tenant={tenant} jobId={id} jd={jd} />

      {archive.dialog}
      {toast.node}
    </div>
  );
}

function JdBlock({
  tenant,
  jobId,
  jd,
}: {
  tenant: string;
  jobId: string;
  jd: { version: number; bodyMd: string; generatedBy: string; approvedAt: string | null } | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const body = useRef<HTMLDivElement | null>(null);
  const bodyId = useId();

  // Only a JD taller than the block gets the fade and the "read more" link.
  useEffect(() => {
    const el = body.current;
    if (el) setOverflows(el.scrollHeight > el.clientHeight + 4);
  }, [jd?.bodyMd]);

  return (
    <section className="card jh-card jh-jd" aria-labelledby="jd-title">
      <header className="jh-card-head">
        <span className="jh-icon">
          <NavIcon name="templates" size={17} />
        </span>
        <div>
          <h2 id="jd-title">Job description</h2>
          {jd && (
            <p>
              Version {jd.version} · {jd.generatedBy === "ai" ? "AI drafted" : "written by hand"}
            </p>
          )}
        </div>
        {jd && (
          <span className={`jh-jd-state ${jd.approvedAt ? "ok" : "warn"}`}>
            <i /> {jd.approvedAt ? "Approved" : "Awaiting approval"}
          </span>
        )}
        <Link href={`/${tenant}/jobs/${jobId}/jd#history`} className="jh-head-link">
          <NavIcon name="rotate" size={13} /> History
        </Link>
      </header>

      {jd ? (
        <>
          <div className="jh-jd-paper">
            <div id={bodyId} ref={body} className={`jd-block${expanded ? " is-open" : ""}${overflows && !expanded ? " has-fade" : ""}`}>
              <Markdown source={jd.bodyMd} />
            </div>
          </div>
          {(overflows || expanded) && (
            <button type="button" className="jh-more" aria-expanded={expanded} aria-controls={bodyId} onClick={() => setExpanded((v) => !v)}>
              {expanded ? "Show less" : "Read the full description"} <NavIcon name="arrowUp" size={13} className={expanded ? "" : "jh-rot"} />
            </button>
          )}
        </>
      ) : (
        <p className="jh-empty">
          No description yet. <Link href={`/${tenant}/jobs/${jobId}/jd`}>Write or generate one</Link>.
        </p>
      )}
    </section>
  );
}
