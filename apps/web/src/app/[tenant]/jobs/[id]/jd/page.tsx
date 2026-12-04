"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import MarkdownEditor from "@/components/MarkdownEditor";
import { JobShellError, JobTabHeader, JobTabs, useJobSummary } from "@/components/JobShell";
import Time from "@/components/Time";
import { useCopy } from "@/lib/copy-client";
import { NavIcon } from "@/components/NavIcons";

interface JobDescription {
  id: string;
  version: number;
  bodyMd: string;
  generatedBy: string;
  approvedAt?: string | null;
  createdAt: string;
}

const origin = (d: JobDescription) => (d.generatedBy === "ai" ? "AI drafted" : "written by hand");

/**
 * JD Studio: draft, save and approve versions of the job description.
 *
 * Reached from the hub's History link. The JD opens rendered, so nobody sees
 * markdown syntax unless they choose to edit it.
 */
export default function JdStudioPage({ params }: { params: { tenant: string; id: string } }) {
  const t = useCopy();
  const { tenant, id } = params;
  const { summary, error: summaryError, refresh } = useJobSummary();
  const [versions, setVersions] = useState<JobDescription[]>([]);
  const [body, setBody] = useState("");
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  // Bumped only when a different version is loaded into the editor, so it
  // opens rendered. Not bumped on save: that would remount the editor and
  // abort a dictation in progress.
  const [editorKey, setEditorKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/${tenant}/jobs/${id}/descriptions`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        const list: JobDescription[] = data.descriptions ?? [];
        setVersions(list);
        const approved = list.find((v) => v.approvedAt) ?? list[0];
        if (approved) {
          setBody(approved.bodyMd);
          setSelectedVersion(approved.version);
          setEditorKey((k) => k + 1);
        }
      })
      .catch(() => setError("Failed to load JD versions"));
  }, [tenant, id]);

  async function generateJd() {
    setGenerating(true);
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/${tenant}/jobs/${id}/generate-jd`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes }),
    });
    const data = await res.json().catch(() => ({}));
    setGenerating(false);
    if (!res.ok) {
      setError(data.message || "Failed to generate JD");
      return;
    }
    const draft: JobDescription = data.description;
    setBody(draft.bodyMd);
    setVersions((prev) => [draft, ...prev]);
    setSelectedVersion(draft.version);
    setEditorKey((k) => k + 1);
    setMessage(`Generated draft version ${draft.version}. Review it, edit if needed, then approve.`);
    await refresh();
  }

  async function saveVersion() {
    // bodyMd is required server-side; without this the user got the raw
    // "Invalid job description payload" for the obvious mistake of an empty box.
    if (!body.trim()) {
      setError("Write or generate a description before saving.");
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/${tenant}/jobs/${id}/descriptions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bodyMd: body, generatedBy: "human" }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(data.message || "Failed to save JD");
      return;
    }
    const saved: JobDescription = data.description;
    setMessage(`Saved version ${saved.version}.`);
    setVersions((prev) => [saved, ...prev]);
    setSelectedVersion(saved.version);
    // A saved version flips a published role to "Live · edited".
    await refresh();
  }

  async function approveLatest() {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/${tenant}/jobs/${id}/approve-jd`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.message || "Failed to approve JD");
      return;
    }
    const approved: JobDescription = data.description;
    setMessage(
      summary?.publish.state === "draft"
        ? `Approved version ${approved.version}.`
        : `Approved version ${approved.version}. Republish from the Publish tab to put it on your job page.`
    );
    setVersions((prev) => prev.map((v) => (v.id === approved.id ? { ...v, approvedAt: approved.approvedAt } : v)));
    await refresh();
  }

  if (summaryError) return <JobShellError />;

  const hasApproved = versions.some((v) => v.approvedAt);
  const pending = versions.filter((v) => !v.approvedAt);
  const canEdit = summary?.permissions.canEdit ?? false;
  const canApprove = summary?.permissions.canApproveJd ?? false;

  return (
    <div className="jm">
      <JobTabHeader
        title={t("copy.portal.job.tab_studio")}
        intro={t("copy.portal.job.studio.intro")}
      />
      <JobTabs active="studio" />

      {/* The three steps are not discoverable from three same-looking buttons,
          and a job cannot be published until the last one is done. */}
      <ol className="js-steps" aria-label="Steps to publish">
        <li className={versions.length > 0 ? "done" : "now"}>
          <span className="js-step-n">{versions.length > 0 ? <NavIcon name="check" size={13} /> : "1"}</span>
          <span className="js-step-t">
            <b>Draft</b>
            <small>{versions.length > 0 ? `${versions.length} ${versions.length === 1 ? "version" : "versions"}` : "Write or generate"}</small>
          </span>
        </li>
        <li className={hasApproved ? "done" : versions.length > 0 ? "now" : ""}>
          <span className="js-step-n">{hasApproved ? <NavIcon name="check" size={13} /> : "2"}</span>
          <span className="js-step-t">
            <b>Approve</b>
            <small>{hasApproved ? "Approved" : pending.length > 0 ? `Version ${pending[0].version} waiting` : "Nothing yet"}</small>
          </span>
        </li>
        <li className={hasApproved ? "now" : ""}>
          <span className="js-step-n">3</span>
          <span className="js-step-t">
            <b>Publish</b>
            <small>{hasApproved ? "Ready to publish" : "After approval"}</small>
          </span>
        </li>
        {hasApproved && (
          <li className="js-steps-cta">
            <Link href={`/${tenant}/jobs/${id}/publish`} className="primary sm js-btn">
              Go to publish <NavIcon name="arrowUp" size={13} className="js-rot" />
            </Link>
          </li>
        )}
      </ol>

      {error && <div className="notice notice-error js-notice">{error}</div>}
      {message && (
        <div className="notice notice-success js-notice" role="status">
          {message}
        </div>
      )}

      <div className="js-layout">
        {/* ---- editor ---------------------------------------------------- */}
        <section className="card js-editor" aria-labelledby="js-editor-h">
          <header className="js-editor-head">
            <span className="js-icon">
              <NavIcon name="templates" size={17} />
            </span>
            <div>
              <h2 id="js-editor-h">Job description</h2>
              <p>
                {selectedVersion !== null ? (
                  <>
                    Version {selectedVersion}
                    {(() => {
                      const v = versions.find((x) => x.version === selectedVersion);
                      return v ? ` · ${origin(v)} · ` : "";
                    })()}
                    {(() => {
                      const v = versions.find((x) => x.version === selectedVersion);
                      return v ? (v.approvedAt ? "approved" : "awaiting approval") : "";
                    })()}
                  </>
                ) : (
                  "New, unsaved"
                )}
              </p>
            </div>
            {selectedVersion !== null &&
              (() => {
                const v = versions.find((x) => x.version === selectedVersion);
                if (!v) return null;
                return (
                  <span className={`js-state ${v.approvedAt ? "ok" : "warn"}`}>
                    <i /> {v.approvedAt ? "Approved" : "Pending"}
                  </span>
                );
              })()}
          </header>

          <MarkdownEditor
            // Remount only when another version is loaded, so it opens on the
            // rendered view. Saving keeps the instance: remounting here would
            // abort voice typing mid-sentence and drop words not yet final.
            key={editorKey}
            value={body}
            onChange={setBody}
            rows={18}
            label="Job description body"
            initialPreview={Boolean(body.trim())}
            dictation
          />

          {canEdit && (
            <footer className="js-editor-foot">
              <span className="js-hint">Saving creates a new version. Earlier versions stay in the history on the right.</span>
              <button type="button" onClick={saveVersion} disabled={loading || !body.trim()} className="primary js-btn">
                {loading ? "Saving…" : (<><NavIcon name="check" size={14} /> Save new version</>)}
              </button>
            </footer>
          )}
        </section>

        {/* ---- rail ------------------------------------------------------ */}
        <aside className="js-rail">
          {canEdit && (
            <section className="js-ai" aria-labelledby="js-ai-h">
              <span className="js-ai-glow" aria-hidden="true" />
              <header>
                <span className="js-ai-mark">
                  <NavIcon name="sparkles" size={17} />
                </span>
                <div>
                  <h3 id="js-ai-h">Generate with AI</h3>
                  <p>Drafts from the role facts and requirements. You can edit it before saving.</p>
                </div>
              </header>
              <label htmlFor="jd-notes">Extra notes <span>optional</span></label>
              <textarea id="jd-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. emphasise fintech domain, remote friendly" />
              <button type="button" onClick={generateJd} disabled={generating} className="js-ai-btn">
                {generating ? (<><span className="js-spinner" /> Generating…</>) : (<><NavIcon name="sparkles" size={14} /> Generate draft</>)}
              </button>
            </section>
          )}

          {canApprove && (
            <section className="card js-card" aria-labelledby="js-approve-h">
              <header className="js-card-head">
                <span className={`js-icon ${pending.length ? "warn" : "ok"}`}>
                  <NavIcon name={pending.length ? "alert" : "check"} size={16} />
                </span>
                <div>
                  <h3 id="js-approve-h">Approval</h3>
                  <p>{pending.length === 0 ? "Every saved version is approved." : `Version ${pending[0].version} is waiting for approval.`}</p>
                </div>
              </header>
              <button type="button" className={`js-btn ${pending.length ? "primary" : ""}`} onClick={approveLatest} disabled={pending.length === 0} title={pending.length === 0 ? "Every saved version is already approved" : undefined}>
                {pending.length === 0 ? "Nothing pending to approve" : (<><NavIcon name="check" size={14} /> Approve version {pending[0].version}</>)}
              </button>
            </section>
          )}

          <section className="card js-card" id="history" aria-labelledby="history-title">
            <header className="js-card-head">
              <span className="js-icon">
                <NavIcon name="rotate" size={16} />
              </span>
              <div>
                <h3 id="history-title">Version history</h3>
                <p>{versions.length === 0 ? "No versions yet." : `${versions.length} ${versions.length === 1 ? "version" : "versions"}, newest first.`}</p>
              </div>
            </header>
            {versions.length === 0 ? (
              <p className="js-hint">Generate one with AI, or write it in the editor and save.</p>
            ) : (
              <ol className="js-versions">
                {versions.map((v) => {
                  const showing = selectedVersion === v.version;
                  return (
                    <li key={v.id} className={showing ? "showing" : ""}>
                      <button
                        type="button"
                        className="js-version"
                        aria-label={`Load version ${v.version}`}
                        aria-pressed={showing}
                        onClick={() => {
                          setBody(v.bodyMd);
                          setSelectedVersion(v.version);
                          setEditorKey((k) => k + 1);
                        }}
                      >
                        <span className="js-version-n">v{v.version}</span>
                        <span className="js-version-text">
                          <b>
                            {origin(v)}
                            {showing && <em>Showing</em>}
                          </b>
                          <small>
                            <Time value={v.createdAt} />
                          </small>
                        </span>
                        <span className={`js-dot ${v.approvedAt ? "ok" : "warn"}`} title={v.approvedAt ? "Approved" : "Pending"} />
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
