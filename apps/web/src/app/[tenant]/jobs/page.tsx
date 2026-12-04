"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ActionMenu, { type ActionMenuItem } from "@/components/ActionMenu";
import { useCopy } from "@/lib/copy-client";
import { useArchiveJob } from "@/components/JobActions";
import {
  attentionText,
  type Attention,
  type JobCounts,
  type PublishInfo,
  type PublishState,
} from "@/components/JobShell";
import { copyText, useToast } from "@/components/Toast";
import { daysBetween, plural, timeAgo } from "@/lib/format";
import Time from "@/components/Time";
import { NavIcon } from "@/components/NavIcons";

interface CardJob {
  id: string;
  title: string;
  slug: string;
  status: string;
  location?: string | null;
  salaryBand?: string | null;
  experienceRange?: string | null;
  createdAt: string;
  deletedAt?: string | null;
  counts: JobCounts;
  publish: PublishInfo;
  attention: Attention | null;
}

type View = "open" | "archived";
type Sort = "newest" | "applications" | "longest";
type Filter = "all" | "live" | "draft" | "attention";

const SORTS: Array<{ value: Sort; label: string }> = [
  { value: "newest", label: "Newest" },
  { value: "applications", label: "Most applications" },
  { value: "longest", label: "Longest open" },
];

const isLive = (j: CardJob) => j.publish.state === "live" || j.publish.state === "live_edited";

/** Quick filters over the open roles. "All" is the absence of one. */
const FILTERS: Array<{ value: Filter; label: string; empty: string; match: (j: CardJob) => boolean }> = [
  { value: "all", label: "All", empty: "", match: () => true },
  { value: "live", label: "Live", empty: "No roles are live right now.", match: isLive },
  { value: "draft", label: "Drafts", empty: "No drafts right now.", match: (j) => j.publish.state === "draft" },
  { value: "attention", label: "Needs attention", empty: "Nothing needs attention right now.", match: (j) => j.attention !== null },
];

const STATE_LABEL: Record<PublishState, string> = {
  live: "Live",
  live_edited: "Live · edited",
  draft: "Draft",
  archived: "Archived",
};

/** The header numbers: what is happening across the open roles. */
interface OpenStats {
  live: number;
  attention: number;
  applications: number;
}

function statsOf(list: CardJob[]): OpenStats {
  return {
    live: list.filter(isLive).length,
    attention: list.filter((j) => j.attention).length,
    applications: list.reduce((n, j) => n + j.counts.applications, 0),
  };
}

/**
 * "Longest open" follows the "Open N days" line on the cards: roles that went
 * public first, longest open at the top, then roles never published, oldest
 * first. Mixing the two on one date put a draft between "Open 20 days" and
 * "Open 9 days", which reads as a wrong sort.
 */
function byLongestOpen(a: CardJob, b: CardJob): number {
  const pa = a.publish.firstPublishedAt;
  const pb = b.publish.firstPublishedAt;
  if (pa && pb) return pa.localeCompare(pb);
  if (pa || pb) return pa ? -1 : 1;
  return a.createdAt.localeCompare(b.createdAt);
}

/**
 * The Jobs list: one card per role, carrying the state of hiring for it.
 *
 * Fetched in the browser rather than rendered on the server, so coming back
 * here after editing a JD shows the new "Live · edited" state straight away
 * instead of a cached render.
 */
export default function JobsPage({ params }: { params: { tenant: string } }) {
  const { tenant } = params;
  const t = useCopy();
  const [view, setView] = useState<View>("open");
  const [jobs, setJobs] = useState<CardJob[] | null>(null);
  const [tabs, setTabs] = useState<{ open: number; archived: number } | null>(null);
  const [openStats, setOpenStats] = useState<OpenStats | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [filter, setFilter] = useState<Filter>("all");
  const [role, setRole] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const inFlight = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++inFlight.current;
    try {
      const res = await fetch(`/api/${tenant}/jobs?insights=1${view === "archived" ? "&archived=1" : ""}`, {
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      // A slower, older response (the other tab's list) must not overwrite a newer one.
      if (ticket !== inFlight.current) return;
      if (!res.ok) throw new Error(data.message || "Could not load your jobs");
      const list: CardJob[] = data.jobs ?? [];
      setJobs(list);
      setTabs(data.tabs ?? null);
      // The header describes the open roles whichever tab is showing, so it is
      // taken from the open list's own response and kept while Archived is on screen.
      if (view === "open") setOpenStats(statsOf(list));
      setError(null);
    } catch (e) {
      if (ticket === inFlight.current) setError(e instanceof Error ? e.message : "Could not load your jobs");
    }
  }, [tenant, view]);

  useEffect(() => {
    load();
  }, [load]);

  // The list is cleared in the same render as the tab change, so the other
  // tab's rows (and their chip counts) never show against the new tab.
  function switchView(next: View) {
    if (next === view) return;
    setView(next);
    setJobs(null);
  }

  // Work done in another browser tab (a JD edited, a shortlist approved)
  // should be reflected when the person comes back.
  useEffect(() => {
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setRole(d?.user?.role ?? null))
      .catch(() => {});
  }, []);

  const isAdmin = role === "admin" || role === "owner";

  // Quick filters belong to the open tab; Archived always shows everything.
  const filtering: Filter = view === "open" ? filter : "all";
  const activeFilter = FILTERS.find((f) => f.value === filtering) ?? FILTERS[0];

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (jobs ?? []).filter((j) => activeFilter.match(j) && (!q || j.title.toLowerCase().includes(q)));
    const by: Record<Sort, (a: CardJob, b: CardJob) => number> = {
      newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
      applications: (a, b) => b.counts.applications - a.counts.applications || b.createdAt.localeCompare(a.createdAt),
      longest: byLongestOpen,
    };
    return [...list].sort(by[sort]);
  }, [jobs, query, sort, activeFilter]);

  const filterCounts = useMemo(
    () => FILTERS.map((f) => ({ ...f, count: (jobs ?? []).filter(f.match).length })),
    [jobs]
  );

  const noJobsAtAll = tabs !== null && tabs.open === 0 && tabs.archived === 0;
  const needsAttention = openStats ? openStats.attention : 0;

  const emptyText = query.trim()
    ? t(view === "archived" ? "copy.portal.jobs.no_match_archived" : "copy.portal.jobs.no_match", { query: query.trim() })
    : filtering !== "all"
      ? activeFilter.empty
      : view === "archived"
        ? t("copy.portal.jobs.none_archived")
        : t("copy.portal.jobs.none_open");

  return (
    <div className="jl">
      <header className="jl-hero">
        <div className="jl-hero-main">
          <h1>{t("copy.portal.jobs.title")}</h1>
          <p className="jl-hero-sub">{t("copy.portal.jobs.intro")}</p>
          <div className="jl-hero-actions">
            <Link href={`/${tenant}/jobs/new`} className="jl-btn jl-btn-amber jl-btn-lg">
              <NavIcon name="plus" size={16} /> {t("copy.portal.jobs.new_job")}
            </Link>
          </div>
        </div>
        <dl className="jl-hero-stats" aria-label="Open roles at a glance">
          <div>
            <dt>
              <NavIcon name="jobs" size={13} /> Open roles
            </dt>
            <dd>{tabs ? tabs.open : "…"}</dd>
          </div>
          <div className="is-live">
            <dt>
              <i aria-hidden="true" /> Live
            </dt>
            <dd>{openStats ? openStats.live : "…"}</dd>
          </div>
          <div>
            <dt>
              <NavIcon name="team" size={13} /> Applications
            </dt>
            <dd>{openStats ? openStats.applications : "…"}</dd>
          </div>
          <div className={needsAttention > 0 ? "is-warn" : undefined}>
            <dt>
              <NavIcon name="alert" size={13} /> Needs attention
            </dt>
            <dd>{openStats ? openStats.attention : "…"}</dd>
          </div>
        </dl>
      </header>

      {error && <div className="notice notice-error jl-notice">{error}</div>}

      {noJobsAtAll ? (
        <div className="jl-empty-page">
          <span className="jl-empty-mark" aria-hidden="true">
            <NavIcon name="jobs" size={28} />
          </span>
          <h3>{t("copy.portal.jobs.empty_title")}</h3>
          <p>{t("copy.portal.jobs.empty_body")}</p>
          <Link href={`/${tenant}/jobs/new`} className="jl-btn jl-btn-amber jl-btn-lg">
            <NavIcon name="plus" size={16} /> {t("copy.portal.jobs.empty_button")}
          </Link>
        </div>
      ) : (
        <>
          <section className="jl-toolbar" aria-label="Find a role">
            <div className="jl-toolbar-row">
              <div className="jl-seg" role="group" aria-label="Which roles">
                <button type="button" aria-pressed={view === "open"} onClick={() => switchView("open")}>
                  Open <span className="jl-seg-n">{tabs?.open ?? "…"}</span>
                </button>
                <button type="button" aria-pressed={view === "archived"} onClick={() => switchView("archived")}>
                  Archived <span className="jl-seg-n">{tabs?.archived ?? "…"}</span>
                </button>
              </div>
              <div className="jl-search">
                <NavIcon name="search" size={15} />
                <input
                  type="search"
                  placeholder="Search roles"
                  aria-label="Search roles"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <label className="jl-sort">
                <span>Sort</span>
                <span className="jl-select">
                  <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort roles">
                    {SORTS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </label>
            </div>

            {/* Stays mounted while the open list loads (counts show "…"), so the
                grid does not jump when the chips arrive; the status span is
                always present so a screen reader hears the count change. */}
            {view === "open" && (jobs === null ? tabs === null || tabs.open > 0 : jobs.length > 0) && (
              <div className="jl-filters" role="group" aria-label="Show">
                <span className="jl-filters-label">Show</span>
                {filterCounts.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    className={`jl-chip${f.value === "attention" ? " warn" : ""}`}
                    aria-pressed={filter === f.value}
                    onClick={() => setFilter(f.value)}
                  >
                    {f.label} <b>{jobs ? f.count : "…"}</b>
                  </button>
                ))}
                <span className="jl-showing" role="status">
                  {jobs !== null && shown.length !== jobs.length ? `Showing ${shown.length} of ${plural(jobs.length, "role")}` : null}
                </span>
              </div>
            )}
          </section>

          {jobs === null ? (
            <div className="jl-grid" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="jl-skeleton">
                  <i className="sk-top" />
                  <i className="sk-row" />
                  <i className="sk-foot" />
                </div>
              ))}
            </div>
          ) : shown.length === 0 ? (
            <div className="jl-empty">
              <NavIcon name="search" size={18} />
              <p>{emptyText}</p>
            </div>
          ) : (
            <div className="jl-grid">
              {shown.map((job) => (
                <JobCard
                  key={job.id}
                  tenant={tenant}
                  job={job}
                  canEdit={isAdmin}
                  canArchive={isAdmin}
                  onArchived={() => {
                    const next = (jobs ?? []).filter((j) => j.id !== job.id);
                    setJobs(next);
                    setOpenStats(statsOf(next));
                    setTabs((x) => (x ? { open: x.open - 1, archived: x.archived + 1 } : x));
                    toast.show(`${job.title} archived`);
                  }}
                  onCopied={(ok) => toast.show(ok ? "Job page link copied" : "Could not copy the link")}
                />
              ))}
            </div>
          )}
        </>
      )}
      {toast.node}
    </div>
  );
}

function JobCard({
  tenant,
  job,
  canEdit,
  canArchive,
  onArchived,
  onCopied,
}: {
  tenant: string;
  job: CardJob;
  canEdit: boolean;
  canArchive: boolean;
  onArchived: () => void;
  onCopied: (ok: boolean) => void;
}) {
  const router = useRouter();
  const base = `/${tenant}/jobs/${job.id}`;
  const archived = job.publish.state === "archived";
  const isPublic = isLive(job);
  const archive = useArchiveJob({
    tenant,
    jobId: job.id,
    title: job.title,
    candidateCount: job.counts.applications,
    onArchived,
  });

  const daysOpen = job.publish.firstPublishedAt ? daysBetween(job.publish.firstPublishedAt) : null;
  const since = archived
    ? null
    : daysOpen === null
      ? `Created ${timeAgo(job.createdAt)}`
      : daysOpen === 0
        ? "Opened today"
        : `Open ${plural(daysOpen, "day")}`;

  const menu: ActionMenuItem[] = [
    {
      label: "Copy job page link",
      disabled: !isPublic,
      hint: "Not published yet",
      onSelect: async () => onCopied(await copyText(`${window.location.origin}/j/${job.slug}`)),
    },
    ...(canArchive ? [{ label: "Archive", danger: true, onSelect: archive.request }] : []),
  ];

  const { applications, screened, shortlisted, interviewed } = job.counts;
  const pct = (n: number) => (applications > 0 ? Math.min(100, Math.round((n / applications) * 100)) : 0);
  // Four stages, each bar the share of applications that reached it.
  const stages = [
    { label: "Applied", n: applications, w: applications > 0 ? 100 : 0 },
    { label: "Screened", n: screened, w: pct(screened) },
    { label: "Shortlisted", n: shortlisted, w: pct(shortlisted) },
    { label: "Interviewed", n: interviewed, w: pct(interviewed) },
  ];
  const initial = job.title.trim().charAt(0).toUpperCase() || "?";
  const facts = [
    job.salaryBand ? { icon: "wallet" as const, text: job.salaryBand } : null,
    job.experienceRange ? { icon: "jobs" as const, text: job.experienceRange } : null,
  ].filter((f): f is { icon: "wallet" | "jobs"; text: string } => f !== null);

  return (
    <article
      className={`jl-card${archived ? " is-archived" : ""}`}
      data-state={job.publish.state}
      // The whole card opens the job for a pointer; keyboard users get the
      // title link, which is the same destination.
      onClick={(e) => {
        if (archived) return;
        const el = e.target as HTMLElement;
        // Controls, the menu and the archive dialog handle their own clicks.
        if (el.closest("a, button, input, select, [role='menu'], .modal-backdrop")) return;
        router.push(base);
      }}
    >
      <div className="jl-card-top">
        <span className="jl-mark" aria-hidden="true">
          {initial}
        </span>
        <div className="jl-heading">
          {archived ? (
            <h2 className="jl-title">{job.title}</h2>
          ) : (
            <h2 className="jl-title">
              <Link href={base}>{job.title}</Link>
            </h2>
          )}
          <div className="jl-meta">
            <span>
              <NavIcon name="mapPin" size={12} /> {job.location || "Location not set"}
            </span>
            {since && (
              <span>
                <NavIcon name="callWindows" size={12} /> {since}
              </span>
            )}
            {archived && job.deletedAt && (
              <span>
                Archived <Time value={job.deletedAt} format="date" />
              </span>
            )}
          </div>
        </div>
        <span className={`jl-state jl-state-${job.publish.state}`}>
          <i aria-hidden="true" />
          {STATE_LABEL[job.publish.state]}
        </span>
      </div>

      {facts.length > 0 && (
        <ul className="jl-facts" aria-label="Role facts">
          {facts.map((f) => (
            <li key={f.icon}>
              <NavIcon name={f.icon} size={13} /> {f.text}
            </li>
          ))}
        </ul>
      )}

      {/* The wrapper is a size container so the four tiles can drop to two
          columns on a narrow card. It is not the card itself: the card hosts
          the fixed-position action menu, which containment would trap. */}
      <div className="jl-funnel-wrap">
        <div
          className="jl-funnel"
          role="img"
          aria-label={`${plural(applications, "application")}, ${screened} screened, ${shortlisted} shortlisted, ${interviewed} interviewed`}
        >
          {stages.map((s, i) => (
            <div key={s.label} data-i={i}>
              <b>{s.n}</b>
              <span>{s.label}</span>
              <i style={{ "--w": `${s.w}%` } as CSSProperties} />
            </div>
          ))}
        </div>
      </div>

      {job.attention && (
        <div className="jl-strip">
          <NavIcon name="alert" size={14} />
          <span className="jl-strip-text">{attentionText(job.attention)}</span>
          <Link href={`${base}/${job.attention.tab}`} className="jl-strip-link">
            {job.attention.action} <NavIcon name="arrowUp" size={12} className="jl-rot" />
          </Link>
        </div>
      )}

      {!archived && (
        <div className="jl-foot">
          <Link href={`${base}/candidates`} className="jl-cta">
            View candidates <NavIcon name="arrowUp" size={13} className="jl-rot" />
          </Link>
          {canEdit && (
            <Link href={`${base}/edit`} className="jl-quiet">
              <NavIcon name="pencil" size={13} /> Edit
            </Link>
          )}
          <span className="jl-spacer" />
          <ActionMenu label={`More actions for ${job.title}`} items={menu} />
        </div>
      )}
      {archive.dialog}
    </article>
  );
}
