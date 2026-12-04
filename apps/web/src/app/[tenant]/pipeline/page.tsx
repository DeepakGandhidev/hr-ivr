"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import ActionMenu, { type ActionMenuItem } from "@/components/ActionMenu";
import Dialog from "@/components/Dialog";
import { NavIcon } from "@/components/NavIcons";
import ScoreRing from "@/components/ScoreRing";
import ScreeningAnalysisDialog, { shortDate } from "@/components/ScreeningAnalysisDialog";
import { useToast } from "@/components/Toast";
import { useCopy } from "@/lib/copy-client";
import { displayName, NO_JOB_ROUTING } from "@/lib/candidates";

type View = "all" | "no_job" | "no_phone" | "awaiting" | "not_applications" | "archived";
type BulkAction = "archive" | "restore" | "not_application" | "is_application" | "screen" | "assign";

interface Row {
  id: string;
  name: string | null;
  nameSource: "cv" | "sender" | "subject" | null;
  email: string | null;
  phone: string | null;
  jobId: string;
  jobTitle: string;
  routedBy: string | null;
  routingConfidence: number | null;
  hasCvFile: boolean;
  createdAt: string;
  queued: boolean;
  archivedAt: string | null;
  archivedByName: string | null;
  notApplicationAt: string | null;
  screeningId: string | null;
  score: number | null;
  /** The job's screening threshold today, which colours the ring as on the Candidates tab. */
  threshold: number;
}

interface PipelineData {
  rows: Row[];
  counts: Record<View, number>;
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  jobs: { id: string; title: string; status: string }[];
  mode: "auto" | "manual";
  usage: { used: number; allowance: number };
  junk: { enabled: boolean; rule: string[] };
  permissions: { canEdit: boolean; canScreen: boolean; canChangeMode: boolean };
}

const CHIPS: { view: View; label: string; tone?: "warn" | "mute" }[] = [
  { view: "all", label: "All" },
  { view: "no_job", label: "No job", tone: "warn" },
  { view: "no_phone", label: "No phone", tone: "warn" },
  { view: "awaiting", label: "Awaiting screen" },
  { view: "not_applications", label: "Not applications", tone: "mute" },
  { view: "archived", label: "Archived", tone: "mute" },
];

const noJob = (r: Row) => r.routedBy === NO_JOB_ROUTING;
const unscreenedWithJob = (r: Row) => !noJob(r) && !r.screeningId && !r.queued;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** +919650434451 → +91 96504 34451; anything else as stored. */
function formatPhone(p: string) {
  const m = /^\+91(\d{5})(\d{5})$/.exec(p);
  return m ? `+91 ${m[1]} ${m[2]}` : p;
}

/** Page numbers with gaps: 1 2 3 … 9 */
function pageList(page: number, pages: number): (number | "gap")[] {
  const keep = new Set([1, pages, page - 1, page, page + 1]);
  if (page <= 3) [2, 3].forEach((p) => keep.add(p));
  const sorted = Array.from(keep).filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push("gap");
    out.push(p);
  });
  return out;
}

/** "DM" for Divya Menon, "D" for divya@…, "?" when there is nothing to go on. */
function initialsOf(name: string | null, email: string | null): string {
  const parts = (displayName(name) ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (email ?? "").trim().charAt(0).toUpperCase() || "?";
}

export default function PipelinePage({ params }: { params: { tenant: string } }) {
  const { tenant } = params;
  const toast = useToast(4000);

  const t = useCopy();
  const [view, setView] = useState<View>("all");
  const [jobId, setJobId] = useState("");
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PipelineData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const [analysisFor, setAnalysisFor] = useState<string | null>(null);
  const [assignFor, setAssignFor] = useState<Row[] | null>(null);
  const [archiveFor, setArchiveFor] = useState<Row[] | null>(null);
  const [phoneFor, setPhoneFor] = useState<string | null>(null);

  // Search waits for a pause in typing rather than querying per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(query.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const load = useCallback(async () => {
    const sp = new URLSearchParams({ view, page: String(page) });
    if (jobId) sp.set("jobId", jobId);
    if (q) sp.set("q", q);
    try {
      const r = await fetch(`/api/${tenant}/pipeline?${sp}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.message || "Could not load the pipeline");
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the pipeline");
    }
  }, [tenant, view, page, jobId, q]);

  useEffect(() => {
    void load();
  }, [load]);

  // Selection is per page: changing what is shown clears it.
  useEffect(() => setSelected(new Set()), [view, page, jobId, q]);

  // While anything on screen is queued, follow it until it is screened.
  const anyQueued = data?.rows.some((r) => r.queued) ?? false;
  useEffect(() => {
    if (!anyQueued) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [anyQueued, load]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const perms = data?.permissions;
  const picked = useMemo(() => rows.filter((r) => selected.has(r.id)), [rows, selected]);
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function run(action: BulkAction, targets: Row[], extra: { jobId?: string } = {}) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/${tenant}/pipeline/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ids: targets.map((r) => r.id), ...extra }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.message || "That did not work");
      const who = targets.length === 1 ? nameOf(targets[0]) : plural(targets.length, "candidate");
      const msg: Record<BulkAction, string> = {
        archive: `Archived ${who}. Restore from the Archived filter.`,
        restore: `Restored ${who}.`,
        not_application: `Marked ${who} as not an application.`,
        is_application: `${who} back in the pipeline.`,
        screen: `Screening ${plural(d.queued ?? targets.length, "candidate")}.`,
        assign:
          d.queued > 0
            ? `Moved ${who}. Screening against the new job.`
            : `Moved ${who}. They are awaiting a screen.`,
      };
      toast.show(msg[action]);
      setSelected(new Set());
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function setMode(mode: "auto" | "manual") {
    if (!data || data.mode === mode) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/${tenant}/pipeline/mode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.message || "Could not change the mode");
      setData({ ...data, mode });
      toast.show(mode === "auto" ? "Auto screening is on for new arrivals." : "New arrivals now wait for you to screen them.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change the mode");
    } finally {
      setBusy(false);
    }
  }

  const isJunk = (r: Row) =>
    !!data?.junk.enabled &&
    data.junk.rule.length > 0 &&
    data.junk.rule.every((c) =>
      c === "no_phone" ? !r.phone : c === "no_job" ? noJob(r) : c === "subject_name" ? r.nameSource === "subject" : false
    );

  // --- bulk bar ------------------------------------------------------------
  const inactiveView = view === "archived" || view === "not_applications";
  const anyNoJob = picked.some(noJob);
  const toScreen = picked.filter(unscreenedWithJob);
  const costs: string[] = [];
  if (!inactiveView && data?.mode === "auto" && perms?.canEdit) {
    costs.push(`Assigning a job screens them next, using ${plural(picked.length, "screening")}`);
  }
  if (!inactiveView && toScreen.length && perms?.canScreen) {
    costs.push(`Screen now uses ${plural(toScreen.length, "screening")}`);
  }

  const from = data && data.total ? (data.page - 1) * data.pageSize + 1 : 0;
  const to = data ? Math.min(data.total, data.page * data.pageSize) : 0;
  const usagePct = data && data.usage.allowance > 0 ? Math.min(100, Math.round((data.usage.used / data.usage.allowance) * 100)) : 0;

  return (
    <div className="jm pl">
      <div className="pl-head">
        <div className="pl-head-text">
          <h1>{t("copy.portal.pipeline.title")}</h1>
          <p>{t("copy.portal.pipeline.intro")}</p>
        </div>
        {data && (
          <aside className="pl-mode" aria-labelledby="pl-mode-h">
            <span className="pl-eyebrow" id="pl-mode-h">
              Screening mode
            </span>
            <div className="pl-seg" role="group" aria-label="Screening mode">
              <button
                type="button"
                aria-pressed={data.mode === "auto"}
                disabled={busy || !perms?.canChangeMode}
                onClick={() => setMode("auto")}
              >
                <NavIcon name="zap" size={14} /> Auto screening
              </button>
              <button
                type="button"
                aria-pressed={data.mode === "manual"}
                disabled={busy || !perms?.canChangeMode}
                onClick={() => setMode("manual")}
              >
                <NavIcon name="sliders" size={14} /> Manual
              </button>
            </div>
            <p className="pl-mode-line">
              {t("copy.portal.pipeline.mode_line", { used: data.usage.used, allowance: data.usage.allowance })}
            </p>
            <div className="pl-usage" aria-hidden="true">
              <i style={{ width: `${usagePct}%` }} />
            </div>
            {perms && !perms.canChangeMode && (
              <p className="pl-mode-note">
                <NavIcon name="lock" size={13} /> Admins and owners can change this.
              </p>
            )}
          </aside>
        )}
      </div>

      {error && <div className="notice notice-error pl-notice">{error}</div>}

      <section className="pl-bar" aria-label="Find applications">
        <div className="pl-bar-row">
          <div className="pl-search">
            <NavIcon name="search" size={15} />
            <input
              type="search"
              placeholder="Search name, email or phone"
              aria-label="Search name, email or phone"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <label className="pl-sel">
            <span>Job</span>
            <span className="pl-select">
              <select
                value={jobId}
                aria-label="Job"
                onChange={(e) => {
                  setJobId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All jobs</option>
                {data?.jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title}
                  </option>
                ))}
              </select>
              <Chevron />
            </span>
          </label>
        </div>
        <div className="pl-bar-row pl-filters" role="group" aria-label="Filter">
          <span className="pl-filters-label">Show</span>
          {CHIPS.map((c) => (
            <button
              key={c.view}
              type="button"
              className={`pl-chip${c.tone ? ` is-${c.tone}` : ""}`}
              aria-pressed={view === c.view}
              onClick={() => {
                setView(c.view);
                setPage(1);
              }}
            >
              {c.label} <b>{data?.counts[c.view] ?? "…"}</b>
            </button>
          ))}
        </div>
      </section>

      {picked.length > 0 && (
        <div className="pl-bulk" role="region" aria-label="Bulk actions">
          <span className="pl-bulk-count">
            <b>{picked.length}</b> selected
          </span>
          <div className="pl-bulk-actions">
            {view === "archived" ? (
              perms?.canEdit && (
                <button type="button" className="pl-btn pl-btn-amber pl-btn-sm" disabled={busy} onClick={() => run("restore", picked)}>
                  <NavIcon name="rotate" size={13} /> Restore
                </button>
              )
            ) : (
              <>
                {perms?.canEdit && view !== "not_applications" && (
                  <button type="button" className="pl-btn pl-btn-amber pl-btn-sm" disabled={busy} onClick={() => setAssignFor(picked)}>
                    <NavIcon name="jobs" size={13} /> {anyNoJob ? "Assign to a job" : "Move to another job"}
                  </button>
                )}
                {perms?.canScreen && view !== "not_applications" && toScreen.length > 0 && (
                  <button type="button" className="pl-btn pl-btn-ghost pl-btn-sm" disabled={busy} onClick={() => run("screen", toScreen)}>
                    <NavIcon name="sparkles" size={13} /> Screen now
                  </button>
                )}
                {perms?.canEdit && view === "not_applications" && (
                  <button type="button" className="pl-btn pl-btn-amber pl-btn-sm" disabled={busy} onClick={() => run("is_application", picked)}>
                    It is an application
                  </button>
                )}
                {perms?.canEdit && (
                  <button type="button" className="pl-btn pl-btn-ghost pl-btn-sm" disabled={busy} onClick={() => setArchiveFor(picked)}>
                    Archive
                  </button>
                )}
                {perms?.canEdit && view !== "not_applications" && (
                  <button type="button" className="pl-btn pl-btn-ghost pl-btn-sm" disabled={busy} onClick={() => run("not_application", picked)}>
                    Mark not an application
                  </button>
                )}
              </>
            )}
          </div>
          {costs.length > 0 && (
            <span className="pl-cost">
              <NavIcon name="zap" size={13} /> {costs.join(" · ")}
            </span>
          )}
          <button type="button" className="pl-bulk-clear" onClick={() => setSelected(new Set())}>
            <NavIcon name="xcircle" size={14} /> Clear
          </button>
        </div>
      )}

      {!data ? (
        !error && (
          <div className="pl-card pl-skeleton" aria-busy="true" aria-label="Loading the pipeline">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="pl-skel-row">
                <i className="sk-box" />
                <i className="sk-ava" />
                <i className="sk-line" />
                <i className="sk-pill" />
                <i className="sk-pill" />
              </div>
            ))}
          </div>
        )
      ) : rows.length === 0 ? (
        <div className="pl-empty">
          <NavIcon name={q || jobId ? "search" : "email"} size={18} />
          <p>{q || jobId ? t("copy.portal.pipeline.no_match") : t("copy.portal.pipeline.empty")}</p>
        </div>
      ) : (
        <div className="pl-card">
          {/* The stacked layout hides the table head, so the page-level select-all lives here too (shown under 1240px only). */}
          <label className="pl-selectall">
            <input
              type="checkbox"
              checked={allOnPage}
              onChange={() => setSelected(allOnPage ? new Set() : new Set(rows.map((r) => r.id)))}
            />
            <span>Select all on this page</span>
          </label>
          <table className="pl-table" role="table">
            <caption className="visually-hidden">Pipeline</caption>
            <colgroup>
              <col className="c-check" />
              <col className="c-cand" />
              <col className="c-job" />
              <col className="c-phone" />
              <col className="c-route" />
              <col className="c-screen" />
              <col className="c-date" />
              <col className="c-menu" />
            </colgroup>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col" className="pl-check">
                  <input
                    type="checkbox"
                    aria-label="Select every candidate on this page"
                    checked={allOnPage}
                    onChange={() => setSelected(allOnPage ? new Set() : new Set(rows.map((r) => r.id)))}
                  />
                </th>
                <th role="columnheader" scope="col">Candidate</th>
                <th role="columnheader" scope="col">Job</th>
                <th role="columnheader" scope="col">Phone</th>
                <th role="columnheader" scope="col">Routing</th>
                <th role="columnheader" scope="col">Screening</th>
                <th role="columnheader" scope="col">Received</th>
                <th role="columnheader" scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map((r) => (
                <PipelineRowView
                  key={r.id}
                  tenant={tenant}
                  row={r}
                  view={view}
                  mode={data.mode}
                  perms={data.permissions}
                  busy={busy}
                  checked={selected.has(r.id)}
                  junk={isJunk(r)}
                  phoneOpen={phoneFor === r.id}
                  onToggle={() => toggle(r.id)}
                  onOpenAnalysis={() => setAnalysisFor(r.id)}
                  onAssign={() => setAssignFor([r])}
                  onArchive={() => run("archive", [r])}
                  onRestore={() => run("restore", [r])}
                  onNotApplication={() => run("not_application", [r])}
                  onIsApplication={() => run("is_application", [r])}
                  onScreen={() => run("screen", [r])}
                  onPhone={(open) => setPhoneFor(open ? r.id : null)}
                  onPhoneSaved={() => {
                    setPhoneFor(null);
                    toast.show(`Number saved for ${nameOf(r)}.`);
                    void load();
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.total > 0 && (
        <nav className="pl-pager" aria-label="Pages">
          <span className="pl-showing">
            Showing {from} to {to} of {data.total}
          </span>
          <button type="button" className="pl-btn pl-btn-line pl-btn-sm" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>
            Previous
          </button>
          {pageList(data.page, data.pages).map((p, i) =>
            p === "gap" ? (
              <span key={`g${i}`} className="pl-gap" aria-hidden="true">
                …
              </span>
            ) : (
              <button
                key={p}
                type="button"
                className="pl-page"
                aria-current={p === data.page ? "page" : undefined}
                aria-label={`Page ${p}`}
                onClick={() => setPage(p)}
              >
                {p}
              </button>
            )
          )}
          <button type="button" className="pl-btn pl-btn-line pl-btn-sm" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}>
            Next
          </button>
        </nav>
      )}

      <p className="pl-foot">
        <NavIcon name="help" size={14} />
        <span>
          Screened rings open the analysis. Archived candidates disappear from every list and count, and live only under the
          Archived filter, with Restore.
        </span>
      </p>

      {analysisFor && data && (
        <ScreeningAnalysisDialog
          tenant={tenant}
          candidateId={analysisFor}
          canEdit={data.permissions.canEdit}
          onClose={() => setAnalysisFor(null)}
          onShortlisted={(m) => {
            toast.show(m);
            void load();
          }}
          onMove={() => {
            const r = rows.find((x) => x.id === analysisFor);
            setAnalysisFor(null);
            if (r) setAssignFor([r]);
          }}
        />
      )}

      {assignFor && data && (
        <AssignDialog
          rows={assignFor}
          jobs={data.jobs}
          mode={data.mode}
          busy={busy}
          onClose={() => setAssignFor(null)}
          onAssign={async (target) => {
            if (await run("assign", assignFor, { jobId: target })) setAssignFor(null);
          }}
        />
      )}

      {archiveFor && (
        <Dialog title="Archive" onClose={() => setArchiveFor(null)} busy={busy}>
          <p>
            Archive {archiveFor.length} candidates? They disappear from every list and shortlist. You can restore them
            from the Archived filter.
          </p>
          <div className="jm-dialog-actions">
            <button type="button" className="btn-line" onClick={() => setArchiveFor(null)} disabled={busy} data-autofocus>
              Cancel
            </button>
            <button
              type="button"
              className="btn-ink"
              disabled={busy}
              onClick={async () => {
                if (await run("archive", archiveFor)) setArchiveFor(null);
              }}
            >
              {busy ? "Archiving…" : `Archive ${archiveFor.length}`}
            </button>
          </div>
        </Dialog>
      )}

      {toast.node}
    </div>
  );
}

function nameOf(r: Row) {
  return displayName(r.name) ?? r.email ?? "this candidate";
}

/** The dropdown's own chevron, so it reads as a menu like the other panel selects. */
function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PipelineRowView({
  tenant,
  row: r,
  view,
  mode,
  perms,
  busy,
  checked,
  junk,
  phoneOpen,
  onToggle,
  onOpenAnalysis,
  onAssign,
  onArchive,
  onRestore,
  onNotApplication,
  onIsApplication,
  onScreen,
  onPhone,
  onPhoneSaved,
}: {
  tenant: string;
  row: Row;
  view: View;
  mode: "auto" | "manual";
  perms: PipelineData["permissions"];
  busy: boolean;
  checked: boolean;
  junk: boolean;
  phoneOpen: boolean;
  onToggle: () => void;
  onOpenAnalysis: () => void;
  onAssign: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onNotApplication: () => void;
  onIsApplication: () => void;
  onScreen: () => void;
  onPhone: (open: boolean) => void;
  onPhoneSaved: () => void;
}) {
  const name = nameOf(r);
  const fromSubject = r.nameSource === "subject";
  const archived = !!r.archivedAt;
  const notApp = !!r.notApplicationAt;
  const inactive = archived || notApp;

  const menu: ActionMenuItem[] = [{ label: "View candidate", href: `/${tenant}/candidates/${r.id}` }];
  if (archived) {
    if (perms.canEdit) menu.push({ label: "Restore", onSelect: onRestore });
  } else if (notApp) {
    if (perms.canEdit) {
      menu.push({ label: "It is an application", onSelect: onIsApplication });
      menu.push({ label: "Archive", onSelect: onArchive, danger: true });
    }
  } else {
    if (perms.canEdit) menu.push({ label: noJob(r) ? "Assign to a job" : "Move to another job", onSelect: onAssign });
    if (perms.canScreen)
      menu.push({
        label: "Screen now",
        onSelect: onScreen,
        disabled: noJob(r) || r.queued,
        hint: noJob(r) ? "Assign a job first" : r.queued ? "Already queued" : undefined,
      });
    if (perms.canEdit) {
      menu.push({ label: "Add a number", onSelect: () => onPhone(true), disabled: !!r.phone, hint: r.phone ? "Already has one" : undefined });
      menu.push({ label: "Mark not an application", onSelect: onNotApplication });
      menu.push({ label: "Archive", onSelect: onArchive, danger: true });
    }
  }

  let screening: React.ReactNode;
  if (r.screeningId && r.score !== null) {
    // Green at or above the job's threshold today, the same bar the Candidates tab and the analysis dialog use.
    const ok = r.score >= r.threshold;
    screening = (
      <button type="button" className="pl-screened" onClick={onOpenAnalysis} aria-label={`Screened, ${r.score}. Open the analysis for ${name}`}>
        <ScoreRing score={r.score} ok={ok} size={30} />
        <span>Screened</span>
      </button>
    );
  } else if (r.queued) {
    screening = (
      <span className="pl-pill">
        <i className="pl-spin" aria-hidden="true" />
        Queued
      </span>
    );
  } else if (noJob(r)) {
    screening = junk && perms.canEdit && !inactive ? (
      <span className="pl-junk">
        Junk?{" "}
        <button type="button" className="pl-link" onClick={onNotApplication} aria-label={`Mark ${name} not an application`}>
          Not an application
        </button>
      </span>
    ) : (
      <span className="pl-pill">Waiting for a job</span>
    );
  } else {
    screening = <span className={`pl-pill${mode === "manual" ? " is-warn" : ""}`}>Awaiting screen</span>;
  }

  return (
    <tr role="row" className={checked ? "is-selected" : undefined}>
      <td role="cell" className="pl-check">
        <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Select ${name}`} />
      </td>
      <td role="cell" className="pl-who">
        <span className="pl-ava" aria-hidden="true">
          {initialsOf(r.name, r.email)}
        </span>
        <div className="pl-who-text">
          <div className="pl-name-row">
            <Link href={`/${tenant}/candidates/${r.id}`} className={`pl-name${fromSubject ? " is-subject" : ""}`}>
              {name}
            </Link>
            {fromSubject && <span className="pl-tag">from subject</span>}
          </div>
          <span className="pl-sub">
            {r.email}
            {r.hasCvFile && (
              <>
                {r.email && " · "}
                <a className="pl-cv" href={`/api/${tenant}/candidates/${r.id}/cv`} target="_blank" rel="noreferrer" aria-label={`View CV of ${name}`}>
                  CV
                </a>
              </>
            )}
          </span>
          {archived && (
            <span className="pl-sub">
              Archived by {r.archivedByName ?? "someone"} · {shortDate(r.archivedAt!)}
            </span>
          )}
        </div>
      </td>
      <td role="cell" className="pl-job" data-label="Job">
        {noJob(r) ? <span className="pl-dash">—</span> : <span className="pl-job-title">{r.jobTitle}</span>}
      </td>
      <td role="cell" className="pl-phone-cell" data-label="Phone">
        {phoneOpen ? (
          <PhoneField tenant={tenant} id={r.id} name={name} onCancel={() => onPhone(false)} onSaved={onPhoneSaved} />
        ) : r.phone ? (
          <span className="pl-num">{formatPhone(r.phone)}</span>
        ) : (
          <span className="pl-inline">
            <span className="pl-pill is-bad">
              <NavIcon name="calls" size={11} /> No phone
            </span>
            {perms.canEdit && !inactive && (
              <button type="button" className="pl-link" onClick={() => onPhone(true)} aria-label={`Add a number for ${name}`}>
                Add
              </button>
            )}
          </span>
        )}
      </td>
      <td role="cell" className="pl-route" data-label="Routing">
        {noJob(r) ? (
          <span className="pl-inline">
            <span className="pl-pill is-warn">No job yet</span>
            {perms.canEdit && !inactive && (
              <button type="button" className="pl-link" onClick={onAssign} aria-label={`Assign ${name} to a job`}>
                Assign
              </button>
            )}
          </span>
        ) : r.routedBy === "manual" ? (
          <span className="pl-pill">Added by you</span>
        ) : (
          <span className="pl-pill is-ok">
            <i aria-hidden="true" />
            Matched {Math.round(r.routingConfidence ?? 100)}%
          </span>
        )}
      </td>
      <td role="cell" className="pl-screen" data-label="Screening">
        {inactive && !r.screeningId ? <span className="pl-dash">—</span> : screening}
      </td>
      <td role="cell" className="pl-date" data-label="Received">
        <span className="pl-date-text">{shortDate(r.createdAt)}</span>
      </td>
      <td role="cell" className="pl-menu">
        <ActionMenu label={`More actions for ${name}`} items={menu} size="sm" />
        {busy && <span className="visually-hidden">Working</span>}
      </td>
    </tr>
  );
}

function PhoneField({
  tenant,
  id,
  name,
  onCancel,
  onSaved,
}: {
  tenant: string;
  id: string;
  name: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => input.current?.focus(), []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch(`/api/${tenant}/candidates/${id}/phone`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: value }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.message || "Could not save the number");
      onSaved();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Could not save the number");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="pl-phone-form" onSubmit={save} onKeyDown={(e) => e.key === "Escape" && onCancel()}>
      <input
        ref={input}
        type="tel"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="+91 98765 43210"
        aria-label={`Phone number for ${name}`}
        aria-invalid={err ? true : undefined}
      />
      <button type="submit" className="pl-btn pl-btn-amber pl-btn-sm" disabled={saving || !value.trim()}>
        {saving ? "Saving…" : "Save"}
      </button>
      <button type="button" className="pl-link" onClick={onCancel}>
        Cancel
      </button>
      {err && (
        <span className="pl-err" role="alert">
          {err}
        </span>
      )}
    </form>
  );
}

function AssignDialog({
  rows,
  jobs,
  mode,
  busy,
  onClose,
  onAssign,
}: {
  rows: Row[];
  jobs: PipelineData["jobs"];
  mode: "auto" | "manual";
  busy: boolean;
  onClose: () => void;
  onAssign: (jobId: string) => void;
}) {
  const single = rows.length === 1 ? rows[0] : null;
  const current = single && !noJob(single) ? single.jobId : "";
  const options = jobs.filter((j) => j.id !== current);
  const [target, setTarget] = useState(options[0]?.id ?? "");
  const moving = rows.some((r) => !noJob(r));

  return (
    <Dialog title={moving ? "Move to another job" : "Assign to a job"} onClose={onClose} busy={busy}>
      <p className="muted">
        {single ? nameOf(single) : plural(rows.length, "candidate")}
        {single && !noJob(single) ? `, now on ${single.jobTitle}` : ""}
      </p>
      <label>
        <span>Job</span>
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          {options.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
              {j.status !== "open" ? ` (${j.status})` : ""}
            </option>
          ))}
        </select>
      </label>
      <p className="small muted">
        {mode === "auto"
          ? `Assigning a job screens them next, using ${plural(rows.length, "screening")}`
          : "They wait as Awaiting screen until you screen them."}
        {moving && " Earlier screenings stay in their history."}
      </p>
      <div className="jm-dialog-actions">
        <button type="button" className="btn-line" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn-ink" disabled={busy || !target} onClick={() => onAssign(target)}>
          {busy ? "Saving…" : moving ? "Move" : "Assign"}
        </button>
      </div>
    </Dialog>
  );
}
