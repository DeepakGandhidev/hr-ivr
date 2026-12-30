"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import AddCandidates from "@/components/AddCandidates";
import ActionMenu, { type ActionMenuItem } from "@/components/ActionMenu";
import Dialog from "@/components/Dialog";
import EmailCandidate from "@/components/EmailCandidate";
import ScreeningDetail from "@/components/ScreeningDetail";
import { CandidateStatusBadge } from "@/components/CandidateStatus";
import { JobShellError, JobTabHeader, JobTabs, useJobSummary, verdictLabel } from "@/components/JobShell";
import { firstLine } from "@/components/Markdown";
import { NavIcon } from "@/components/NavIcons";
import ScoreRing from "@/components/ScoreRing";
import { useToast } from "@/components/Toast";
import { plural, timeAgo } from "@/lib/format";
import { CANDIDATE_STATUSES, type CandidateStatus } from "@pratibha/shared";
import { useCopy, useStatusLabel } from "@/lib/copy-client";

interface Screening {
  id: string;
  score: number;
  verdict: string;
  reasonSummary: string;
  matchedMustHaves: string[] | null;
  gaps: string[] | null;
  failed?: boolean;
  createdAt: string;
}

interface Job {
  id: string;
  title: string;
}

interface Candidate {
  id: string;
  routedBy?: string | null;
  name?: string | null;
  email?: string | null;
  phoneE164?: string | null;
  noPhone?: boolean;
  parseFailed?: boolean;
  cvParsed?: Record<string, unknown> | null;
  createdAt: string;
  status: CandidateStatus;
  screenings: Screening[];
  shortlistItems: Array<{
    id: string;
    finalState: string | null;
    removedBy?: string | null;
    shortlist: { id: string; status: string };
  }>;
  interviewCalls?: Array<{ id: string; assessmentReport: { id: string } | null }>;
}

type Sort = "score" | "newest" | "name";

/** Quick filters over the screening outcome. "All" is the absence of one. */
type Outcome = "all" | "suggested" | "not" | "unscreened" | "failed" | "nophone" | "shortlist";

const OUTCOMES: Array<{ value: Outcome; label: string; always?: boolean; tone?: "ok" | "warn" | "bad"; empty: string }> = [
  { value: "all", label: "All", always: true, empty: "" },
  { value: "suggested", label: "Suggested", always: true, tone: "ok", empty: "Nobody is suggested yet." },
  { value: "not", label: "Not suggested", always: true, empty: "Nobody has been marked not suggested." },
  { value: "unscreened", label: "Unscreened", always: true, empty: "Everyone has been screened." },
  { value: "failed", label: "Screening failed", tone: "bad", empty: "No failed screenings." },
  { value: "nophone", label: "No phone", tone: "warn", empty: "Everyone has a phone number." },
  { value: "shortlist", label: "On shortlist", empty: "Nobody is on the shortlist yet." },
];

const nameOf = (c: Candidate) => c.name || c.email || "Unnamed candidate";

/** "DM" for Divya Menon, "D" for divya@…, "?" when there is nothing to go on. */
function initialsOf(c: Candidate): string {
  const parts = (c.name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (c.email ?? "").trim().charAt(0).toUpperCase() || "?";
}

/** What the CV parser read, for the line under the name. Strings only; nothing is inferred. */
function profileOf(c: Candidate): string[] {
  const p = c.cvParsed ?? {};
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return [str(p.experience), str(p.location)].filter((x): x is string => x !== null);
}

interface CandidateFile {
  key?: string;
  filename?: string;
  isCv?: boolean;
}

/** The documents the application arrived with (cvParsed.files), each with its position for the file route. */
function filesOf(c: Candidate): Array<CandidateFile & { index: number }> {
  const list = (c.cvParsed ?? {}).files;
  return Array.isArray(list) ? (list as CandidateFile[]).map((f, index) => ({ ...f, index })) : [];
}

/** Active shortlist membership. Removal is recorded rather than deleted, so a row's presence is not the answer on its own. */
function shortlistOf(c: Candidate) {
  const active = c.shortlistItems.filter((item) => item.finalState !== "removed" && !item.removedBy);
  return {
    on: active.length > 0,
    approved: active.some((item) => item.finalState === "approved" && item.shortlist.status === "approved"),
  };
}

/** Every quick filter this candidate falls under, against today's threshold. */
function outcomesOf(c: Candidate, threshold: number): Set<Outcome> {
  const latest = c.screenings?.[0];
  const out = new Set<Outcome>(["all"]);
  if (!latest) out.add("unscreened");
  else if (latest.failed) out.add("failed");
  else if (latest.score >= threshold) out.add("suggested");
  else out.add("not");
  if (!c.phoneE164) out.add("nophone");
  if (shortlistOf(c).on) out.add("shortlist");
  return out;
}

/**
 * A job's candidates.
 *
 * One primary action per row, chosen by where the candidate stands, and
 * everything else in the row's three-dot menu — so the table fits a 1280px
 * screen without scrolling sideways.
 */
export default function CandidatesPage({ params }: { params: { tenant: string; id: string } }) {
  const t = useCopy();
  const { tenant, id } = params;
  const statusLabel = useStatusLabel();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const missingPhoneOnly = searchParams.get("missing") === "phone";
  const { summary, error: summaryError, refresh } = useJobSummary();
  const toast = useToast();

  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState<CandidateStatus | "all">("all");
  const [sort, setSort] = useState<Sort>("score");
  const [outcome, setOutcome] = useState<Outcome>("all");

  // Dialogs
  const [emailing, setEmailing] = useState<Candidate | null>(null);
  const [viewing, setViewing] = useState<{ candidate: Candidate; screening: Screening } | null>(null);
  const [staging, setStaging] = useState<Candidate | null>(null);
  const [moving, setMoving] = useState<Candidate | null>(null);
  const [phoning, setPhoning] = useState<Candidate | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/${tenant}/candidates?jobId=${id}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Failed to load candidates");
      setCandidates(data.candidates ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load candidates");
    } finally {
      setLoaded(true);
    }
  }, [tenant, id]);

  useEffect(() => {
    load();
  }, [load]);

  // The move target list. Failures are silent: this only powers a dialog, and
  // an error banner here would look like the candidate list itself had failed.
  useEffect(() => {
    fetch(`/api/${tenant}/jobs`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setJobs(d.jobs ?? []))
      .catch(() => {});
  }, [tenant]);

  /** Re-read the rows and the tab counts after anything that changes them. */
  async function reload() {
    await Promise.all([load(), refresh()]);
  }

  /**
   * Add or remove one candidate from this job's draft shortlist.
   *
   * The draft shortlist only. This sends nothing to the candidate: outreach
   * needs an approval, which is a separate deliberate step on the Shortlist tab.
   */
  async function toggleShortlist(candidate: Candidate, add: boolean) {
    setBusy(candidate.id);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/${tenant}/shortlists`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidateId: candidate.id, action: add ? "add" : "remove" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not update the shortlist");
      await reload();
      toast.show(
        add
          ? `${nameOf(candidate)} added to the shortlist. Nothing has been sent to them.`
          : `${nameOf(candidate)} removed from the shortlist.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the shortlist");
    } finally {
      setBusy(null);
    }
  }

  /** @returns true when the candidate was scored, so bulk runs can stop on failure. */
  async function screenOne(candidateId: string): Promise<boolean> {
    const res = await fetch(`/api/${tenant}/candidates/${candidateId}/screen`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.message || "Screening failed");
      return false;
    }
    return true;
  }

  async function screenCandidate(candidate: Candidate) {
    setBusy(candidate.id);
    setError(null);
    setMessage(null);
    const ok = await screenOne(candidate.id);
    setBusy(null);
    if (ok) {
      await reload();
      toast.show(`${nameOf(candidate)} screened.`);
    }
  }

  async function screenAll() {
    const pending = candidates.filter((c) => (c.screenings?.length ?? 0) === 0);
    if (pending.length === 0) return;

    setError(null);
    setMessage(null);
    setBulk({ done: 0, total: pending.length });

    // Sequential, not parallel: each screening is a model call metered against
    // the tenant's quota, and firing them at once would blow the limit and give
    // no way to tell which ones actually landed.
    let done = 0;
    for (const candidate of pending) {
      const ok = await screenOne(candidate.id);
      if (!ok) break;
      done += 1;
      setBulk({ done, total: pending.length });
    }

    setBulk(null);
    await reload();
    setMessage(`Screened ${done} of ${pending.length}.`);
  }

  const threshold = summary?.config.scoreThreshold ?? 70;
  // Suggested is the score against today's threshold (the job's own, or the
  // platform setting), not the verdict stored when the CV was screened, so a
  // threshold change in the admin panel moves the chips without re-screening.
  const suggested = (s: { score: number; failed?: boolean } | null | undefined) => Boolean(s && !s.failed && s.score >= threshold);
  const perms = summary?.permissions;
  const waiting = summary?.counts.awaitingApproval ?? 0;

  const unscreened = candidates.filter((c) => (c.screenings?.length ?? 0) === 0);
  const lastNewCv = candidates.reduce<string | null>(
    (latest, c) => (!latest || c.createdAt > latest ? c.createdAt : latest),
    null
  );

  // ?missing=phone (the link from a job card's attention strip) is the
  // "No phone" quick filter, arrived at by URL.
  const activeOutcome: Outcome = missingPhoneOnly ? "nophone" : outcome;
  function pickOutcome(next: Outcome) {
    setOutcome(next);
    if (missingPhoneOnly && next !== "nophone") router.replace(pathname);
  }

  // A pressed chip stays even at zero (after an archive or a phone number is
  // added), so the empty table is never shown under an unmarked filter.
  const outcomeCounts = useMemo(
    () =>
      OUTCOMES.map((o) => ({ ...o, count: candidates.filter((c) => outcomesOf(c, threshold).has(o.value)).length })).filter(
        (o) => o.always || o.count > 0 || o.value === activeOutcome
      ),
    [candidates, threshold, activeOutcome]
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = candidates.filter((c) => {
      if (activeOutcome !== "all" && !outcomesOf(c, threshold).has(activeOutcome)) return false;
      if (stage !== "all" && c.status !== stage) return false;
      if (!q) return true;
      return [c.name, c.email, c.phoneE164].some((v) => v?.toLowerCase().includes(q));
    });
    const score = (c: Candidate) => c.screenings?.[0]?.score ?? -1;
    const compare: Record<Sort, (a: Candidate, b: Candidate) => number> = {
      score: (a, b) => score(b) - score(a) || b.createdAt.localeCompare(a.createdAt),
      newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
      name: (a, b) => nameOf(a).localeCompare(nameOf(b)),
    };
    return [...rows].sort(compare[sort]);
  }, [candidates, query, stage, sort, activeOutcome, threshold]);

  if (summaryError) return <JobShellError />;

  const otherJobs = jobs.filter((j) => j.id !== id);
  const screenedCount = candidates.length - unscreened.length;

  // A specific sentence only when it is the sole narrowing, so it is always true.
  const emptyText = query.trim()
    ? `No candidates match “${query.trim()}”.`
    : activeOutcome !== "all" && stage !== "all"
      ? "No candidates match these filters."
      : activeOutcome !== "all"
        ? OUTCOMES.find((o) => o.value === activeOutcome)?.empty || "No candidates match these filters."
        : stage !== "all"
          ? `Nobody is at the ${statusLabel(stage)} stage.`
          : "No candidates match these filters.";

  return (
    <div className="jm cd">
      <JobTabHeader
        title={t("copy.portal.job.tab_candidates")}
        intro={t("copy.portal.job.candidates.intro")}
        actions={perms?.canAddCandidates ? <AddCandidates tenant={tenant} jobId={id} onAdded={reload} /> : undefined}
      />
      <JobTabs active="candidates" />

      {error && <div className="notice notice-error cd-notice">{error}</div>}
      {message && (
        <div className="notice notice-success cd-notice" role="status">
          {message}
        </div>
      )}

      {/* J33 — toolbar: find, narrow, sort; the one bulk action when there is work */}
      <section className="cd-bar" aria-label="Find candidates">
        <div className="cd-bar-row">
          <div className="cd-search">
            <NavIcon name="search" size={15} />
            <input
              type="search"
              placeholder="Search candidates"
              aria-label="Search candidates"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <label className="cd-sel">
            <span>Stage</span>
            <span className="cd-select">
              <select value={stage} onChange={(e) => setStage(e.target.value as CandidateStatus | "all")} aria-label="Stage">
                <option value="all">All</option>
                {CANDIDATE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {statusLabel(s)}
                  </option>
                ))}
              </select>
              <Chevron />
            </span>
          </label>
          <label className="cd-sel">
            <span>Sort</span>
            <span className="cd-select">
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort candidates">
                <option value="score">Score</option>
                <option value="newest">Newest</option>
                <option value="name">Name</option>
              </select>
              <Chevron />
            </span>
          </label>
          <span className="cd-spacer" />
          {waiting > 0 && (
            <Link href={`/${tenant}/jobs/${id}/shortlist`} className="cd-waiting">
              <NavIcon name="alert" size={14} />
              {waiting} waiting for approval
              <NavIcon name="arrowUp" size={13} className="cd-rot" />
            </Link>
          )}
          {perms?.canScreen && unscreened.length > 0 && !bulk && (
            <button type="button" className="cd-btn cd-btn-amber" onClick={screenAll}>
              <NavIcon name="sparkles" size={15} /> Screen {unscreened.length} unscreened
            </button>
          )}
        </div>

        {candidates.length > 0 && (
          <div className="cd-bar-row cd-filters" role="group" aria-label="Show">
            <span className="cd-filters-label">Show</span>
            {outcomeCounts.map((o) => (
              <button
                key={o.value}
                type="button"
                className={`cd-chip${o.tone ? ` is-${o.tone}` : ""}`}
                aria-pressed={activeOutcome === o.value}
                onClick={() => pickOutcome(o.value)}
              >
                {o.label} <b>{o.count}</b>
              </button>
            ))}
            {/* J34 — quiet status, or the bulk run's progress */}
            <span className="cd-status" role="status">
              {bulk ? (
                <>
                  <span className="cd-spin" aria-hidden="true" />
                  Screening {bulk.done} of {bulk.total}…
                </>
              ) : unscreened.length === 0 ? (
                <>
                  <NavIcon name="check" size={13} />
                  All {candidates.length} screened
                  {lastNewCv && ` · last new CV ${timeAgo(lastNewCv)}`}
                </>
              ) : (
                <>
                  {screenedCount} of {plural(candidates.length, "candidate")} screened
                  {lastNewCv && ` · last new CV ${timeAgo(lastNewCv)}`}
                </>
              )}
            </span>
          </div>
        )}
        {bulk && (
          <div className="cd-progress" aria-hidden="true">
            <i style={{ width: `${Math.round((bulk.done / Math.max(1, bulk.total)) * 100)}%` }} />
          </div>
        )}
      </section>

      {missingPhoneOnly && (
        <div className="cd-note">
          <NavIcon name="calls" size={15} />
          <span>
            Showing candidates whose CV arrived without a phone number. Pratibha recognises candidates by their number
            when they call, so add one from the row&apos;s menu.
          </span>
          <button
            type="button"
            className="cd-link"
            onClick={() => {
              setOutcome("all");
              router.replace(pathname);
            }}
          >
            Show everyone
          </button>
        </div>
      )}

      {!loaded ? (
        <div className="cd-card cd-skeleton" aria-busy="true" aria-label="Loading candidates">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="cd-skel-row">
              <i className="sk-ava" />
              <i className="sk-line" />
              <i className="sk-ring" />
              <i className="sk-pill" />
              <i className="sk-long" />
            </div>
          ))}
        </div>
      ) : candidates.length === 0 ? (
        <div className="cd-empty-page">
          <span className="cd-empty-mark" aria-hidden="true">
            <NavIcon name="userPlus" size={28} />
          </span>
          <h3>No candidates yet</h3>
          <p>
            Add CVs, one or a whole folder at a time, or connect a mailbox and applications will be imported and
            parsed automatically as they arrive.
          </p>
          <Link href={`/${tenant}/settings/email`} className="cd-btn cd-btn-line">
            <NavIcon name="email" size={15} /> Connect a mailbox
          </Link>
        </div>
      ) : shown.length === 0 ? (
        <div className="cd-empty">
          <NavIcon name="search" size={18} />
          <p>{emptyText}</p>
        </div>
      ) : (
        <div className="cd-card">
          <table className="cd-table" role="table">
            <caption className="visually-hidden">Candidates for {summary?.job.title ?? "this job"}</caption>
            <colgroup>
              <col className="c-who" />
              <col className="c-score" />
              <col className="c-verdict" />
              <col className="c-stage" />
              <col />
              <col className="c-actions" />
            </colgroup>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">Candidate</th>
                <th role="columnheader" scope="col">Score</th>
                <th role="columnheader" scope="col">Screening</th>
                <th role="columnheader" scope="col">Stage</th>
                <th role="columnheader" scope="col">Why</th>
                <th role="columnheader" scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {shown.map((candidate) => {
                const latest = candidate.screenings?.[0];
                const who = nameOf(candidate);
                const { on: onShortlist, approved } = shortlistOf(candidate);
                const report = candidate.interviewCalls?.find((c) => c.assessmentReport)?.assessmentReport ?? null;
                const rowBusy = busy === candidate.id || Boolean(bulk);
                const noPhone = !candidate.phoneE164;
                const profile = profileOf(candidate);
                const files = filesOf(candidate);
                const cvFile = files.find((f) => f.isCv);
                // The CV first, then the rest; two chips in the row, the remainder on the candidate page.
                const shownFiles = [...files].sort((a, b) => Number(Boolean(b.isCv)) - Number(Boolean(a.isCv))).slice(0, 2);
                const fileHref = (i: number) => `/api/${tenant}/candidates/${candidate.id}/files/${i}`;
                const reason = latest ? firstLine(latest.reasonSummary) : "";

                // J32 — one primary per row, by state.
                let primary: React.ReactNode = null;
                if (report) {
                  primary = (
                    <Link
                      href={`/${tenant}/jobs/${id}/interviews?report=${report.id}`}
                      className="cd-btn cd-btn-line cd-btn-sm"
                      aria-label={`View interview report for ${who}`}
                    >
                      View report
                    </Link>
                  );
                } else if (!latest) {
                  if (perms?.canScreen) {
                    primary = (
                      <button
                        type="button"
                        className="cd-btn cd-btn-line cd-btn-sm"
                        disabled={rowBusy}
                        onClick={() => screenCandidate(candidate)}
                        aria-label={`Screen ${who}`}
                      >
                        <NavIcon name="sparkles" size={13} />
                        {busy === candidate.id ? "Screening…" : "Screen"}
                      </button>
                    );
                  }
                } else if (onShortlist) {
                  primary = (
                    <span className="cd-state">
                      <NavIcon name="check" size={13} />
                      {approved ? "Approved" : "On shortlist"}
                    </span>
                  );
                } else if (suggested(latest) && perms?.canEditShortlist) {
                  primary = (
                    <button
                      type="button"
                      className="cd-btn cd-btn-amber cd-btn-sm"
                      disabled={rowBusy}
                      onClick={() => toggleShortlist(candidate, true)}
                      aria-label={`Shortlist ${who}`}
                    >
                      {busy === candidate.id ? "…" : "Shortlist"}
                    </button>
                  );
                }

                const menu: ActionMenuItem[] = [
                  ...(latest
                    ? [{ label: "View screening", onSelect: () => setViewing({ candidate, screening: latest }) }]
                    : []),
                  {
                    label: "Email",
                    disabled: !candidate.email || rowBusy,
                    hint: candidate.email ? undefined : "No email address on file",
                    onSelect: () => setEmailing(candidate),
                  },
                  ...(perms?.canScreen
                    ? [
                        {
                          label: latest ? "Screen again" : "Screen",
                          disabled: rowBusy,
                          onSelect: () => screenCandidate(candidate),
                        },
                      ]
                    : []),
                  ...(perms?.canEditShortlist && latest && !onShortlist && !suggested(latest)
                    ? [{ label: "Add to shortlist", onSelect: () => toggleShortlist(candidate, true) }]
                    : []),
                  ...(perms?.canEditShortlist && onShortlist && !approved
                    ? [{ label: "Remove from shortlist", onSelect: () => toggleShortlist(candidate, false) }]
                    : []),
                  ...(perms?.canChangeStatus ? [{ label: "Move to stage", onSelect: () => setStaging(candidate) }] : []),
                  ...(perms?.canUpdateCandidate && otherJobs.length > 0
                    ? [{ label: "Move to another job", onSelect: () => setMoving(candidate) }]
                    : []),
                  ...(perms?.canUpdateCandidate && noPhone
                    ? [{ label: "Add phone number", onSelect: () => setPhoning(candidate) }]
                    : []),
                  ...(cvFile ? [{ label: "Open CV", href: fileHref(cvFile.index), external: true }] : []),
                  { label: "Open candidate page", href: `/${tenant}/candidates/${candidate.id}` },
                ];

                return (
                  <tr key={candidate.id} role="row" className={busy === candidate.id ? "is-busy" : undefined}>
                    <td role="cell" className="cd-who">
                      <span className={`cd-ava${candidate.name ? "" : " is-unparsed"}`} aria-hidden="true">
                        {initialsOf(candidate)}
                      </span>
                      <div className="cd-who-text">
                        <Link href={`/${tenant}/candidates/${candidate.id}`} className="cd-name">
                          {candidate.name || <span className="cd-unparsed">Could not parse</span>}
                        </Link>
                        <span className="cd-mail">{candidate.email || "No email"}</span>
                        {profile.length > 0 && <span className="cd-prof">{profile.join(" · ")}</span>}
                        {files.length > 0 && (
                          <span className="cd-docs">
                            {shownFiles.map((f) => (
                              <a
                                key={f.key ?? f.index}
                                href={fileHref(f.index)}
                                target="_blank"
                                rel="noopener"
                                className="cd-doc"
                                title={f.filename}
                              >
                                <NavIcon name="templates" size={11} />
                                <span>{f.isCv ? "CV" : f.filename || "Document"}</span>
                              </a>
                            ))}
                            {files.length > shownFiles.length && (
                              <Link href={`/${tenant}/candidates/${candidate.id}`} className="cd-doc is-more">
                                +{files.length - shownFiles.length} more
                              </Link>
                            )}
                          </span>
                        )}
                        {(noPhone || candidate.routedBy === "fallback") && (
                          <span className="cd-flags">
                            {noPhone && (
                              <span className="cd-flag is-bad">
                                <NavIcon name="calls" size={11} /> No phone
                              </span>
                            )}
                            {candidate.routedBy === "fallback" && (
                              // The router could not match this application to a
                              // job and filed it here as a last resort.
                              <span className="cd-flag is-warn">Filed here as fallback</span>
                            )}
                          </span>
                        )}
                      </div>
                    </td>
                    <td role="cell" className="cd-score">
                      {latest ? (
                        <>
                          <ScoreRing score={latest.score} ok={latest.score >= threshold} />
                          <span className="visually-hidden">Score {latest.score}</span>
                        </>
                      ) : (
                        <span className="cd-dash" aria-label="No score yet">
                          —
                        </span>
                      )}
                    </td>
                    <td role="cell" className="cd-verdict-cell">
                      {latest?.failed ? (
                        <span className="cd-verdict is-bad">
                          <i aria-hidden="true" />
                          Screening failed
                        </span>
                      ) : (
                        <span className={`cd-verdict${latest ? (suggested(latest) ? " is-ok" : " is-no") : " is-none"}`}>
                          <i aria-hidden="true" />
                          {verdictLabel(latest ? (suggested(latest) ? "shortlist" : "archive") : null)}
                        </span>
                      )}
                    </td>
                    <td role="cell" className="cd-stage">
                      <CandidateStatusBadge status={candidate.status} />
                    </td>
                    <td role="cell" className="cd-why">
                      {latest ? (
                        <div className="cd-why-cell">
                          <span className="cd-why-text" title={reason}>
                            {reason || "No reason recorded."}
                          </span>
                          <button
                            type="button"
                            className="cd-link"
                            onClick={() => setViewing({ candidate, screening: latest })}
                            aria-label={`View the full screening for ${who}`}
                          >
                            View
                          </button>
                        </div>
                      ) : (
                        <span className="cd-dash">Not screened yet</span>
                      )}
                    </td>
                    <td role="cell" className="cd-actions">
                      <div className="cd-row-actions">
                        {primary}
                        <ActionMenu label={`More actions for ${who}`} items={menu} size="sm" />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {shown.length !== candidates.length && candidates.length > 0 && (
        <p className="cd-foot">
          Showing {shown.length} of {plural(candidates.length, "candidate")}
        </p>
      )}

      {viewing && (
        <ScreeningDetail
          who={nameOf(viewing.candidate)}
          screening={viewing.screening}
          threshold={threshold}
          onClose={() => setViewing(null)}
        />
      )}

      {emailing && (
        <EmailCandidate
          tenant={tenant}
          candidate={emailing}
          onClose={() => setEmailing(null)}
          onSent={(text) => {
            setError(null);
            setMessage(text);
          }}
        />
      )}

      {staging && (
        <MoveStageDialog
          tenant={tenant}
          candidate={staging}
          onClose={() => setStaging(null)}
          onDone={async (label) => {
            setStaging(null);
            await reload();
            toast.show(`${nameOf(staging)} moved to ${label}.`);
          }}
        />
      )}

      {moving && (
        <MoveJobDialog
          tenant={tenant}
          candidate={moving}
          jobs={otherJobs}
          onClose={() => setMoving(null)}
          onDone={async (text) => {
            setMoving(null);
            await reload();
            router.refresh();
            setMessage(text);
          }}
        />
      )}

      {phoning && (
        <PhoneDialog
          tenant={tenant}
          candidate={phoning}
          onClose={() => setPhoning(null)}
          onDone={async (phone) => {
            setPhoning(null);
            await reload();
            toast.show(`Saved ${phone} for ${nameOf(phoning)}.`);
          }}
        />
      )}

      {toast.node}
    </div>
  );
}

/** The dropdown's own chevron, so it reads as a menu like the other panel selects. */
function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Row dialogs
// ---------------------------------------------------------------------------

async function send(url: string, method: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

/** Pipeline stage, set by hand. Recorded with who and when, as on the candidate page. */
function MoveStageDialog({
  tenant,
  candidate,
  onClose,
  onDone,
}: {
  tenant: string;
  candidate: Candidate;
  onClose: () => void;
  onDone: (label: string) => void;
}) {
  const statusLabel = useStatusLabel();
  const [status, setStatus] = useState<CandidateStatus>(candidate.status);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (status === candidate.status) return onClose();
    setBusy(true);
    setError(null);
    const { ok, data } = await send(`/api/${tenant}/candidates/${candidate.id}/status`, "PATCH", {
      status,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    });
    setBusy(false);
    if (!ok) return setError(String(data.message ?? "Could not change the stage"));
    onDone(statusLabel(status));
  }

  return (
    <Dialog title={`Move ${nameOf(candidate)} to a stage`} onClose={onClose} busy={busy}>
      <form onSubmit={save} className="stack">
        <div>
          <label htmlFor="stage-select">Stage</label>
          <select id="stage-select" value={status} onChange={(e) => setStatus(e.target.value as CandidateStatus)}>
            {CANDIDATE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="stage-reason">Why (optional, shown on their timeline)</label>
          <input id="stage-reason" type="text" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <p className="muted small">
          Moving someone to Shortlisted here does not approve them or contact them. Approval happens on the Shortlist
          tab.
        </p>
        {error && <div className="notice notice-error">{error}</div>}
        <div className="jm-dialog-actions">
          <button type="button" className="btn-line" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-ink" disabled={busy}>
            {busy ? "Saving…" : "Move"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function MoveJobDialog({
  tenant,
  candidate,
  jobs,
  onClose,
  onDone,
}: {
  tenant: string;
  candidate: Candidate;
  jobs: Job[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [jobId, setJobId] = useState(jobs[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!jobId) return;
    setBusy(true);
    setError(null);
    const { ok, data } = await send(`/api/${tenant}/candidates/${candidate.id}`, "PATCH", { jobId });
    setBusy(false);
    if (!ok) return setError(String(data.message ?? "Could not move this candidate"));
    onDone(
      `Moved to ${data.movedTo}.` +
        (data.discardedScreenings ? " Their previous score was cleared; screen them again for the new role." : "")
    );
  }

  return (
    <Dialog title={`Move ${nameOf(candidate)} to another job`} onClose={onClose} busy={busy}>
      <form onSubmit={save} className="stack">
        <div>
          <label htmlFor="move-job">Job</label>
          <select id="move-job" value={jobId} onChange={(e) => setJobId(e.target.value)}>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title}
              </option>
            ))}
          </select>
        </div>
        <p className="muted small">
          Their screening and shortlist place for this role are cleared, because they were judged against this
          role&apos;s requirements.
        </p>
        {error && <div className="notice notice-error">{error}</div>}
        <div className="jm-dialog-actions">
          <button type="button" className="btn-line" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-ink" disabled={busy || !jobId}>
            {busy ? "Moving…" : "Move"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function PhoneDialog({
  tenant,
  candidate,
  onClose,
  onDone,
}: {
  tenant: string;
  candidate: Candidate;
  onClose: () => void;
  onDone: (phone: string) => void;
}) {
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, data } = await send(`/api/${tenant}/candidates/${candidate.id}/phone`, "PATCH", { phone });
    setBusy(false);
    if (!ok) return setError(String(data.message ?? "Could not save the number"));
    const saved = (data.candidate as { phoneE164?: string } | undefined)?.phoneE164 ?? phone;
    onDone(saved);
  }

  return (
    <Dialog title={`Add a phone number for ${nameOf(candidate)}`} onClose={onClose} busy={busy}>
      <form onSubmit={save} className="stack">
        <div>
          <label htmlFor="cand-phone">Phone number</label>
          <input
            id="cand-phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="98765 43210"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
          />
        </div>
        <p className="muted small">
          Pratibha recognises candidates by this number when they call. Adding it contacts nobody.
        </p>
        {error && <div className="notice notice-error">{error}</div>}
        <div className="jm-dialog-actions">
          <button type="button" className="btn-line" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-ink" disabled={busy || !phone.trim()}>
            {busy ? "Saving…" : "Save number"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
