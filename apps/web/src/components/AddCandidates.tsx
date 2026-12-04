"use client";

import { useCallback, useRef, useState } from "react";
// Subpath import, not the package barrel: this is a client component and the
// barrel would bring zod into the browser bundle.
import { MAX_CV_UPLOAD_FILES, planCvUploadBatches } from "@pratibha/shared/limits";
import { NavIcon } from "@/components/NavIcons";
import { noun, plural } from "@/lib/format";

/**
 * Adding candidates to a job without waiting for the mailbox.
 *
 * The same panel does one CV and a hundred: a bulk import is just a
 * multi-select on the same input, so there is no "bulk mode" for a recruiter to
 * find. Results come back per file, because in a batch of a hundred some will
 * be scans with no text layer and the recruiter needs to know which ones to
 * chase rather than being told "78 of 100 succeeded".
 */

interface IngestResult {
  filename: string;
  status: "created" | "merged" | "failed";
  candidateId?: string;
  name?: string | null;
  email?: string | null;
  phoneE164?: string | null;
  parseFailed?: boolean;
  reason?: string | null;
  needsOcr?: boolean;
  error?: string;
}

interface Summary {
  total: number;
  created: number;
  merged: number;
  failed: number;
  unparsed: number;
}

const ACCEPT = ".pdf,.txt,.md,.csv,.rtf";

export default function AddCandidates({
  tenant,
  jobId,
  onAdded,
}: {
  tenant: string;
  jobId: string;
  onAdded: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"upload" | "manual">("upload");
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<IngestResult[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [manual, setManual] = useState({ name: "", email: "", phone: "", notes: "" });
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = useCallback((incoming: FileList | null) => {
    if (!incoming?.length) return;
    setError(null);
    setFiles((current) => {
      // Same file dragged in twice is the user being unsure it registered, not
      // a request to upload it twice.
      const seen = new Set(current.map((f) => `${f.name}:${f.size}`));
      const next = [...current];
      for (const file of Array.from(incoming)) {
        const key = `${file.name}:${file.size}`;
        if (!seen.has(key)) {
          seen.add(key);
          next.push(file);
        }
      }
      if (next.length > MAX_CV_UPLOAD_FILES) {
        setError(
          `Up to ${MAX_CV_UPLOAD_FILES} CVs at a time. Keeping the first ${MAX_CV_UPLOAD_FILES}.`
        );
        return next.slice(0, MAX_CV_UPLOAD_FILES);
      }
      return next;
    });
  }, []);

  function reset() {
    setFiles([]);
    setResults(null);
    setSummary(null);
    setProgress(null);
    setError(null);
    setManual({ name: "", email: "", phone: "", notes: "" });
    if (inputRef.current) inputRef.current.value = "";
  }

  /**
   * Send the selection in batches rather than as one request.
   *
   * A hundred CVs is roughly 30MB of multipart body, which nginx rejects at its
   * default 1MB `client_max_body_size` and most hosts cap well below 30MB — so
   * the single-request version works locally and fails in deployment. Batches
   * are bounded by size as well as count, because twenty scans are two orders
   * of magnitude larger than twenty ordinary CVs. Batching also gives the
   * recruiter a counter that moves, instead of one spinner sitting still for
   * minutes with no way to tell it apart from a hang.
   *
   * Results accumulate across batches so a failure partway through still shows
   * everything that landed before it.
   */
  async function uploadFiles() {
    if (files.length === 0) return;
    setBusy(true);
    setError(null);
    setResults(null);
    setSummary(null);

    const queued = files;
    const collected: IngestResult[] = [];
    setProgress({ done: 0, total: queued.length });

    try {
      let sent = 0;
      for (const batch of planCvUploadBatches(queued)) {
        const body = new FormData();
        body.append("jobId", jobId);
        for (const file of batch) body.append("files", file);

        const res = await fetch(`/api/${tenant}/candidates`, { method: "POST", body });
        const data = await res.json().catch(() => ({}));

        // A 422 still carries per-file results — every file in that batch
        // failed, and saying which is more useful than the status line.
        if (!res.ok && !Array.isArray(data.results)) {
          throw new Error(data.message || "Upload failed");
        }

        collected.push(...(data.results ?? []));
        sent += batch.length;
        setProgress({ done: sent, total: queued.length });
        // Show each batch as it lands rather than making the user wait for all
        // of them; on a long import this is the only sign work is happening.
        setResults([...collected]);
        setSummary(summarize(collected));
      }

      setFiles([]);
      if (inputRef.current) inputRef.current.value = "";
    } catch (e) {
      setError(
        `${e instanceof Error ? e.message : "Upload failed"}` +
          (collected.length
            ? ` ${plural(collected.length, "CV")} ${noun(collected.length, "was", "were")} added before this.`
            : "")
      );
      // Whatever failed, the files that already landed must not be re-sent by a
      // retry, or the recruiter gets a second pass of merge results.
      setFiles(queued.slice(collected.length));
    } finally {
      setProgress(null);
      setBusy(false);
      // Reload once at the end: refreshing per batch would re-render the whole
      // candidate table several times during a large import.
      await onAdded();
    }
  }

  async function submitManual(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setResults(null);

    try {
      const payload = {
        jobId,
        name: manual.name.trim() || undefined,
        email: manual.email.trim() || undefined,
        phone: manual.phone.trim() || undefined,
        notes: manual.notes.trim() || undefined,
      };

      const res = await fetch(`/api/${tenant}/candidates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not add this candidate");

      setResults(data.results ?? []);
      setSummary(data.summary ?? null);
      setManual({ name: "", email: "", phone: "", notes: "" });
      await onAdded();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add this candidate");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="ac-open" onClick={() => setOpen(true)}>
        <NavIcon name="userPlus" size={16} /> Add candidates
      </button>
    );
  }

  return (
    // `card` stays on the root: the job header gives a card in its actions slot the full row.
    <div className="card ac-panel">
      <div className="ac-head">
        <span className="ac-ico" aria-hidden="true">
          <NavIcon name="userPlus" size={18} />
        </span>
        <div className="ac-head-text">
          <strong>Add candidates</strong>
          <span>Upload CVs or type one person in. Screening scores them against this job&apos;s must-haves.</span>
        </div>
        <div className="ac-modes" role="group" aria-label="How to add">
          <button
            type="button"
            aria-pressed={mode === "upload"}
            onClick={() => { setMode("upload"); setResults(null); }}
            disabled={busy}
          >
            <NavIcon name="upload" size={14} /> Upload CVs
          </button>
          <button
            type="button"
            aria-pressed={mode === "manual"}
            onClick={() => { setMode("manual"); setResults(null); }}
            disabled={busy}
          >
            <NavIcon name="pencil" size={14} /> Type in details
          </button>
        </div>
        <button
          type="button"
          className="ac-close"
          aria-label="Close"
          title="Close"
          onClick={() => { setOpen(false); reset(); }}
          disabled={busy}
        >
          <NavIcon name="xcircle" size={18} />
        </button>
      </div>

      {error && (
        <div className="ac-error" role="alert">
          <NavIcon name="alert" size={15} />
          {error}
        </div>
      )}

      {mode === "upload" ? (
        <>
          <div
            className={`ac-drop${dragging ? " is-active" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              addFiles(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
          >
            <span className="ac-drop-ico" aria-hidden="true">
              <NavIcon name="upload" size={22} />
            </span>
            <strong>Drop CVs here, or click to choose</strong>
            <span>
              PDF or plain text, up to {MAX_CV_UPLOAD_FILES} CVs at a time, 15MB each. Select a whole folder for a bulk
              import.
            </span>
          </div>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPT}
            style={{ display: "none" }}
            onChange={(e) => addFiles(e.target.files)}
          />

          {files.length > 0 && (
            <div className="ac-files">
              <div className="ac-files-head">
                <b>{plural(files.length, "file")} ready</b>
                <button type="button" className="ac-link" onClick={() => setFiles([])} disabled={busy}>
                  Clear
                </button>
              </div>
              <ul className="ac-file-list">
                {files.map((file) => (
                  <li key={`${file.name}:${file.size}`}>
                    <NavIcon name="templates" size={15} />
                    <span className="ac-file-name">{file.name}</span>
                    <span className="ac-file-size">{formatBytes(file.size)}</span>
                    <button
                      type="button"
                      className="ac-file-x"
                      disabled={busy}
                      aria-label={`Remove ${file.name}`}
                      onClick={() =>
                        setFiles((current) =>
                          current.filter((f) => !(f.name === file.name && f.size === file.size))
                        )
                      }
                    >
                      <NavIcon name="xcircle" size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="ac-actions">
            <button type="button" className="ac-btn ac-btn-amber" onClick={uploadFiles} disabled={busy || files.length === 0}>
              {progress
                ? `Importing ${progress.done} of ${progress.total}…`
                : busy
                  ? "Importing…"
                  : files.length > 1
                    ? `Import ${files.length} CVs`
                    : "Add candidate"}
            </button>
            {progress && (
              <span className="ac-hint" role="status" aria-live="polite">
                {progress.done} of {progress.total} read. Large PDFs take a moment each.
              </span>
            )}
          </div>
          {progress && (
            <div className="ac-progress" aria-hidden="true">
              <i style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} />
            </div>
          )}
        </>
      ) : (
        <form onSubmit={submitManual} className="ac-form">
          <div className="ac-grid">
            <div className="ac-field">
              <label htmlFor="ac-name">Name</label>
              <input
                id="ac-name"
                className="ac-input"
                type="text"
                value={manual.name}
                onChange={(e) => setManual({ ...manual, name: e.target.value })}
                placeholder="Priya Sharma"
              />
            </div>
            <div className="ac-field">
              <label htmlFor="ac-email">Email</label>
              <input
                id="ac-email"
                className="ac-input"
                type="email"
                value={manual.email}
                onChange={(e) => setManual({ ...manual, email: e.target.value })}
                placeholder="priya@example.com"
              />
            </div>
            <div className="ac-field">
              <label htmlFor="ac-phone">Phone</label>
              <input
                id="ac-phone"
                className="ac-input"
                type="text"
                value={manual.phone}
                onChange={(e) => setManual({ ...manual, phone: e.target.value })}
                placeholder="+91 98765 43210"
              />
            </div>
          </div>
          <div className="ac-field">
            <label htmlFor="ac-notes">CV text or notes</label>
            <textarea
              id="ac-notes"
              className="ac-input ac-area"
              rows={5}
              value={manual.notes}
              onChange={(e) => setManual({ ...manual, notes: e.target.value })}
              placeholder="Paste the CV text here. Screening scores this against the job's must-haves, so the more you paste the better the score."
            />
          </div>
          <div className="ac-actions">
            <button className="ac-btn ac-btn-amber" type="submit" disabled={busy}>
              {busy ? "Adding…" : "Add candidate"}
            </button>
            <span className="ac-hint">
              <NavIcon name="calls" size={13} /> A phone number is what makes this candidate callable for an interview.
            </span>
          </div>
        </form>
      )}

      {results && results.length > 0 && (
        <div className="ac-results">
          {summary && (
            <div className={`ac-summary ${summary.failed > 0 ? "is-bad" : "is-ok"}`} role="status">
              <NavIcon name={summary.failed > 0 ? "alert" : "check"} size={15} />
              {describe(summary)}
            </div>
          )}
          <div className="ac-table-wrap">
            <table className="ac-table">
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Result</th>
                  <th scope="col">Parsed as</th>
                </tr>
              </thead>
              <tbody>
                {results.map((result, i) => (
                  <tr key={`${result.filename}-${i}`}>
                    <td className="ac-td-file">{result.filename}</td>
                    <td>
                      <span className={`ac-badge is-${resultTone(result)}`}>{resultLabel(result)}</span>
                    </td>
                    <td className="ac-td-parsed">
                      {result.status === "failed"
                        ? result.error
                        : result.parseFailed
                          ? result.reason ??
                            (result.needsOcr
                              ? "Scanned CV with no text layer — add the details by hand"
                              : "No name, email or phone found")
                          : [result.name, result.email, result.phoneE164]
                              .filter(Boolean)
                              .join(" · ") || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function resultLabel(result: IngestResult): string {
  if (result.status === "failed") return "could not read";
  if (result.parseFailed) return "added, unparsed";
  return result.status === "merged" ? "merged into existing" : "added";
}

function resultTone(result: IngestResult): "bad" | "warn" | "merge" | "ok" {
  if (result.status === "failed") return "bad";
  if (result.parseFailed) return "warn";
  if (result.status === "merged") return "merge";
  return "ok";
}

/**
 * Recomputed here rather than merging the per-batch summaries the server sends,
 * so the counts stay right while an import is still running.
 */
function summarize(results: IngestResult[]): Summary {
  return {
    total: results.length,
    created: results.filter((r) => r.status === "created").length,
    merged: results.filter((r) => r.status === "merged").length,
    failed: results.filter((r) => r.status === "failed").length,
    unparsed: results.filter((r) => r.status !== "failed" && r.parseFailed).length,
  };
}

function describe(summary: Summary): string {
  const parts: string[] = [];
  if (summary.created) parts.push(`${summary.created} added`);
  if (summary.merged) {
    parts.push(`${summary.merged} merged into ${summary.merged === 1 ? "an existing candidate" : "existing candidates"}`);
  }
  if (summary.unparsed) parts.push(`${summary.unparsed} ${noun(summary.unparsed, "needs", "need")} details filled in by hand`);
  if (summary.failed) parts.push(`${summary.failed} could not be read`);
  return parts.length ? `${parts.join(", ")}.` : "Nothing to add.";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
