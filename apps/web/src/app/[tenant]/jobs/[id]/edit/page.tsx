"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import MarkdownEditor from "@/components/MarkdownEditor";
import Markdown, { markdownToPlain, truncateEnd } from "@/components/Markdown";
import Time from "@/components/Time";
import SalaryBandFields, { bandText, bandValue } from "@/components/SalaryBandFields";
import { NavIcon } from "@/components/NavIcons";
import { useCopy, useRichCopy } from "@/lib/copy-client";

interface JobVersion {
  id: string;
  version: number;
  title: string;
  changeNote?: string | null;
  createdAt: string;
  author?: { name?: string | null; email: string } | null;
}

interface JobDescription {
  id: string;
  version: number;
  bodyMd: string;
  createdAt: string;
}

interface JobPost {
  id: string;
  channel: string;
  status: string;
  postedAt?: string | null;
}

interface Job {
  id: string;
  title: string;
  location?: string | null;
  salaryBand?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  experienceRange?: string | null;
  mustHaves: string[];
  goodToHaves: string[];
  versions?: JobVersion[];
  posts?: JobPost[];
  descriptions?: JobDescription[];
}

const asList = (value: string) =>
  value.split("\n").map((line) => line.trim()).filter(Boolean);

export default function EditJobPage({ params }: { params: { tenant: string; id: string } }) {
  const t = useCopy();
  const rich = useRichCopy();
  const router = useRouter();
  const { tenant, id } = params;

  const [job, setJob] = useState<Job | null>(null);
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [salaryBand, setSalaryBand] = useState("");
  const [bandMin, setBandMin] = useState("");
  const [bandMax, setBandMax] = useState("");
  const [experienceRange, setExperienceRange] = useState("");
  const [mustHaves, setMustHaves] = useState("");
  const [goodToHaves, setGoodToHaves] = useState("");
  const [changeNote, setChangeNote] = useState("");
  const [bodyMd, setBodyMd] = useState("");
  // The JD as it was when the form loaded, so the warning about re-publishing
  // can say whether the description specifically changed.
  const [originalBody, setOriginalBody] = useState("");
  const [viewingJd, setViewingJd] = useState<JobDescription | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/${tenant}/jobs/${id}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.message || "Could not load this job");
      return;
    }
    const loaded: Job = data.job;
    setTitle(loaded.title ?? "");
    setLocation(loaded.location ?? "");
    setSalaryBand(loaded.salaryBand ?? "");
    setBandMin(bandText(loaded.salaryMin));
    setBandMax(bandText(loaded.salaryMax));
    setExperienceRange(loaded.experienceRange ?? "");
    setMustHaves((loaded.mustHaves ?? []).join("\n"));
    setGoodToHaves((loaded.goodToHaves ?? []).join("\n"));

    // Descriptions come from their own endpoint rather than from the job
    // payload: that one is filtered to approved versions only, because the
    // publish screen needs to distinguish "none written" from "not approved".
    // Editing has to start from the newest version whether or not it has been
    // approved, or an unapproved draft would silently be edited away.
    const jdRes = await fetch(`/api/${tenant}/jobs/${id}/descriptions`);
    const jdData = await jdRes.json().catch(() => ({}));
    const descriptions: JobDescription[] = jdRes.ok ? jdData.descriptions ?? [] : [];

    setJob({ ...loaded, descriptions });
    const currentJd = descriptions[0]?.bodyMd ?? "";
    setBodyMd(currentJd);
    setOriginalBody(currentJd);
  }, [tenant, id]);

  useEffect(() => {
    load();
  }, [load]);

  // The version viewer is a hand-rolled modal (Dialog would swap the designed
  // .ej-modal-head for .jm-dialog-head), so it borrows Dialog's keyboard
  // contract: focus moves in, Escape closes, Tab wraps, focus returns to View.
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!viewingJd) return;
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setViewingJd(null);
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === dialogRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [viewingJd]);

  // A posted role is live on a careers page. Editing here does not update it,
  // and a user who does not know that will assume applicants are seeing the
  // corrected salary band when they are not.
  const livePosts = (job?.posts ?? []).filter((p) => p.status === "posted");

  const musts = useMemo(() => asList(mustHaves), [mustHaves]);
  const goods = useMemo(() => asList(goodToHaves), [goodToHaves]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/${tenant}/jobs/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          location: location || null,
          salaryBand: salaryBand || null,
          salaryMin: bandValue(bandMin),
          salaryMax: bandValue(bandMax),
          experienceRange: experienceRange || null,
          mustHaves: asList(mustHaves),
          goodToHaves: asList(goodToHaves),
          bodyMd,
          ...(changeNote.trim() ? { changeNote: changeNote.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Could not save this job");
        return;
      }
      router.refresh();
      router.push(`/${tenant}/jobs/${id}`);
    } finally {
      setSaving(false);
    }
  }

  if (!job) {
    return (
      <div className="card empty">
        {error ? <p className="notice notice-error">{error}</p> : <p className="muted">Loading…</p>}
      </div>
    );
  }

  const versions = job.versions ?? [];
  const descriptions = job.descriptions ?? [];
  const currentVersion = versions[0]?.version;
  const initial = title.trim().charAt(0).toUpperCase() || "?";
  const jdChanged = bodyMd !== originalBody;

  return (
    <div className="nj ej">
      <div className="nj-head">
        <Link href={`/${tenant}/jobs/${id}`} className="nj-back">
          <NavIcon name="jobs" size={14} />
          {job.title}
        </Link>
        <h1>{t("copy.portal.jobs.edit_title")}</h1>
        <p className="nj-intro">{t("copy.portal.jobs.edit_intro")}</p>
      </div>

      {livePosts.length > 0 && (
        <div className="ej-notice" role="status">
          <NavIcon name="alert" size={16} />
          <div>
            {rich("copy.portal.jobs.edit_published", { channels: livePosts.map((p) => p.channel).join(", ") })}
            {jdChanged && (
              // Called out separately because the description is the part
              // applicants actually read: a stale salary band is wrong, a stale
              // JD is the whole advert.
              <> {rich("copy.portal.jobs.edit_jd_changed")}</>
            )}
          </div>
        </div>
      )}

      <div className="nj-body">
        <div className="ej-main">
          <form onSubmit={save} className="nj-form">
            <section className="nj-sec" aria-labelledby="ej-role-h">
              <header className="nj-sec-head">
                <span className="nj-sec-ico" aria-hidden>
                  <NavIcon name="jobs" size={17} />
                </span>
                <div>
                  <h2 id="ej-role-h">Role</h2>
                  <p>What the job is called and where it is.</p>
                </div>
              </header>
              <div className="nj-fields">
                <div className="nj-field nj-span-2">
                  <label htmlFor="ej-title">
                    Title <span className="nj-req">Required</span>
                  </label>
                  <input
                    id="ej-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                    className="nj-input nj-input-lg"
                  />
                </div>
                <div className="nj-field nj-span-2">
                  <label htmlFor="ej-location">Location</label>
                  <input id="ej-location" value={location} onChange={(e) => setLocation(e.target.value)} className="nj-input" />
                </div>
              </div>
            </section>

            <section className="nj-sec" aria-labelledby="ej-pay-h">
              <header className="nj-sec-head">
                <span className="nj-sec-ico" aria-hidden>
                  <NavIcon name="wallet" size={17} />
                </span>
                <div>
                  <h2 id="ej-pay-h">Pay and experience</h2>
                  <p>The band as you advertise it, and the two annual figures the salary policy compares against.</p>
                </div>
              </header>
              <div className="nj-fields">
                <div className="nj-field">
                  <label htmlFor="ej-band">Salary band</label>
                  <input id="ej-band" value={salaryBand} onChange={(e) => setSalaryBand(e.target.value)} className="nj-input" />
                </div>
                <div className="nj-field">
                  <label htmlFor="ej-exp">Experience</label>
                  <input id="ej-exp" value={experienceRange} onChange={(e) => setExperienceRange(e.target.value)} className="nj-input" />
                </div>
                <div className="ej-band">
                  <SalaryBandFields min={bandMin} max={bandMax} onMin={setBandMin} onMax={setBandMax} />
                </div>
              </div>
            </section>

            <section className="nj-sec" aria-labelledby="ej-matters-h">
              <header className="nj-sec-head">
                <span className="nj-sec-ico" aria-hidden>
                  <NavIcon name="listChecks" size={17} />
                </span>
                <div>
                  <h2 id="ej-matters-h">What matters</h2>
                  <p>One requirement per line. Pratibha scores every CV against these.</p>
                </div>
              </header>
              <div className="nj-fields">
                <div className="nj-field">
                  <label htmlFor="ej-must">
                    Must have
                    {musts.length > 0 && <span className="nj-count">{musts.length}</span>}
                  </label>
                  <p className="nj-hint">One per line.</p>
                  <textarea id="ej-must" rows={5} value={mustHaves} onChange={(e) => setMustHaves(e.target.value)} className="nj-input nj-area" />
                </div>
                <div className="nj-field">
                  <label htmlFor="ej-good">
                    Good to have
                    {goods.length > 0 && <span className="nj-count">{goods.length}</span>}
                  </label>
                  <p className="nj-hint">One per line.</p>
                  <textarea id="ej-good" rows={4} value={goodToHaves} onChange={(e) => setGoodToHaves(e.target.value)} className="nj-input nj-area" />
                </div>
              </div>
            </section>

            <section className="nj-sec" aria-labelledby="ej-jd-h">
              <header className="nj-sec-head">
                <span className="nj-sec-ico" aria-hidden>
                  <NavIcon name="templates" size={17} />
                </span>
                <div>
                  <h2 id="ej-jd-h">Job description</h2>
                  <p>
                    The text candidates read, and the text Pratibha screens against. Saving records a new description
                    version; earlier ones stay readable below.
                  </p>
                </div>
                {jdChanged && <span className="ej-flag">Edited</span>}
              </header>
              <div className="ej-editor">
                <MarkdownEditor value={bodyMd} onChange={setBodyMd} disabled={saving} label="Job description body" dictation />
              </div>
            </section>

            <section className="nj-sec" aria-labelledby="ej-note-h">
              <header className="nj-sec-head">
                <span className="nj-sec-ico" aria-hidden>
                  <NavIcon name="pencil" size={17} />
                </span>
                <div>
                  <h2 id="ej-note-h">What changed?</h2>
                  <p>Optional. Saved with the version so the history explains itself.</p>
                </div>
              </header>
              <div className="nj-fields">
                <div className="nj-field nj-span-2">
                  <label htmlFor="ej-note" className="sr-only">
                    What changed?
                  </label>
                  <input
                    id="ej-note"
                    value={changeNote}
                    onChange={(e) => setChangeNote(e.target.value)}
                    placeholder="Corrected the salary band"
                    className="nj-input"
                  />
                </div>
              </div>
            </section>

            {error && (
              <div className="nj-error ej-error" role="alert">
                <NavIcon name="alert" size={16} />
                {error}
              </div>
            )}

            <footer className="nj-foot">
              <Link href={`/${tenant}/jobs/${id}`} className="nj-btn nj-btn-line">
                Cancel
              </Link>
              <button type="submit" className="nj-btn nj-btn-amber" disabled={saving}>
                {saving && (
                  <svg className="nj-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4Z" />
                  </svg>
                )}
                {saving ? "Saving…" : "Save new version"}
              </button>
            </footer>
          </form>

          {descriptions.length > 0 && (
            <section className="ej-card" aria-labelledby="ej-jdv-h">
              <div className="ej-card-head">
                <h2 id="ej-jdv-h">Job description versions</h2>
                <span className="ej-card-note">{descriptions.length}</span>
              </div>
              <ul className="ej-jd-list">
                {descriptions.map((d, i) => (
                  <li key={d.id} className={`ej-jd-row${i === 0 ? " is-current" : ""}`}>
                    <span className="ej-jd-v" aria-hidden>v{d.version}</span>
                    <div className="ej-jd-text">
                      <b>
                        Version {d.version}
                        {i === 0 && <span className="ej-badge">current</span>}
                      </b>
                      <span>{truncateEnd(markdownToPlain(d.bodyMd), 90)}</span>
                    </div>
                    <div className="ej-jd-meta">
                      <Time value={d.createdAt} format="date" />
                      <button type="button" className="nj-btn nj-btn-line nj-btn-sm" onClick={() => setViewingJd(d)}>
                        <NavIcon name="eye" size={13} />
                        View
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="nj-side" aria-label="Preview and history">
          <span className="nj-eyebrow">Preview</span>
          <div className="nj-preview">
            <span className="nj-preview-strip" aria-hidden />
            <div className="nj-preview-top">
              <span className="nj-preview-ava" aria-hidden>{initial}</span>
              <div className="nj-preview-text">
                <b className={title.trim() ? undefined : "is-empty"}>{title.trim() || "Untitled role"}</b>
                <span>
                  <NavIcon name="mapPin" size={12} />
                  {location.trim() || "Location not set"}
                </span>
              </div>
              {currentVersion != null && <span className="nj-preview-pill">v{currentVersion}</span>}
            </div>
            <div className="nj-preview-chips">
              {salaryBand.trim() && (
                <span className="nj-chip">
                  <NavIcon name="wallet" size={12} />
                  {salaryBand.trim()}
                </span>
              )}
              {experienceRange.trim() && (
                <span className="nj-chip">
                  <NavIcon name="calendar" size={12} />
                  {experienceRange.trim()}
                </span>
              )}
              {!salaryBand.trim() && !experienceRange.trim() && <span className="nj-chip is-empty">Pay and experience</span>}
            </div>
            <dl className="nj-preview-stats">
              <div>
                <dt>Must-haves</dt>
                <dd>{musts.length}</dd>
              </div>
              <div>
                <dt>Good-to-haves</dt>
                <dd>{goods.length}</dd>
              </div>
            </dl>
          </div>

          {versions.length > 0 && (
            <>
              <span className="nj-eyebrow">Version history</span>
              <ol className="ej-timeline">
                {versions.map((v, i) => (
                  <li key={v.id} className={`ej-tl${i === 0 ? " is-current" : ""}`}>
                    <span className="ej-tl-dot" aria-hidden />
                    <div className="ej-tl-text">
                      <b>
                        <small>v{v.version}</small>
                        {v.title}
                      </b>
                      {v.changeNote && <em>{v.changeNote}</em>}
                      <span>
                        <Time value={v.createdAt} format="date" /> · {v.author?.name || v.author?.email || "—"}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}
        </aside>
      </div>

      {viewingJd && (
        <div className="modal-backdrop" onClick={() => setViewingJd(null)} role="presentation">
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="modal ej-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Job description version ${viewingJd.version}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ej-modal-head">
              <span className={`ej-jd-v${descriptions[0]?.id === viewingJd.id ? " is-current" : ""}`} aria-hidden>
                v{viewingJd.version}
              </span>
              <div>
                <b>Description v{viewingJd.version}</b>
                <span>
                  <Time value={viewingJd.createdAt} />
                </span>
              </div>
              <button type="button" className="nj-btn nj-btn-line nj-btn-sm" onClick={() => setViewingJd(null)}>
                Close
              </button>
            </div>
            <Markdown source={viewingJd.bodyMd} />
          </div>
        </div>
      )}
    </div>
  );
}
