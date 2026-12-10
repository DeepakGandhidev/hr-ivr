import Link from "next/link";
import { notFound } from "next/navigation";
import type { DemoCall } from "@pratibha/shared";
import { requireAdminPage } from "@/lib/auth/session";
import { demoDetail } from "@/lib/demos";
import { shortDate, when } from "@/lib/format";

export const dynamic = "force-dynamic";

const OUTCOME: Record<string, { tone: string; label: string }> = {
  completed: { tone: "green", label: "Interview completed" },
  dropped: { tone: "amber", label: "Dropped" },
  declined_consent: { tone: "neutral", label: "Declined consent" },
  no_show: { tone: "neutral", label: "No answer" },
  out_of_window: { tone: "neutral", label: "Outside call hours" },
  unknown_caller: { tone: "neutral", label: "Number not recognised" },
};

const STAGE: Record<string, string> = {
  started: "Role chosen, no CV",
  cv_uploaded: "CV in",
  completed: "Interviewed",
  expired: "Expired",
};

const mmss = (ms?: number) => {
  if (ms === undefined) return "";
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const duration = (seconds: number | null) => (seconds === null ? "—" : `${Math.floor(seconds / 60)} min ${seconds % 60} s`);

/** A CV field as text: strings as they are, lists one per line, objects by their values. */
function cvText(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.map(cvText).filter(Boolean).join("\n");
  if (typeof v === "object") return Object.values(v as Record<string, unknown>).map(cvText).filter(Boolean).join(" · ");
  return "";
}

function Practical({ details }: { details: unknown }) {
  if (!details || typeof details !== "object" || !Object.keys(details as object).length) return null;
  const rows = Object.entries(details as Record<string, unknown>).map(([k, v]) => [
    k.replace(/([A-Z])/g, " $1").replace(/_/g, " ").toLowerCase(),
    typeof v === "object" && v !== null ? String((v as { said?: unknown }).said ?? JSON.stringify(v)) : String(v),
  ]);
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <div className="card-title" style={{ fontSize: 13 }}>Practical answers</div>
      {rows.map(([k, v]) => (
        <div key={k} style={{ fontSize: 13 }}>
          <span className="cell-muted" style={{ textTransform: "capitalize" }}>{k}:</span> {v}
        </div>
      ))}
    </div>
  );
}

function CallCard({ call, index }: { call: DemoCall; index: number }) {
  const outcome = OUTCOME[call.status ?? ""] ?? { tone: "neutral", label: call.status ?? "In progress" };
  const r = call.report;
  const qa = Array.isArray(r?.questionAnswers) ? (r!.questionAnswers as Array<{ question?: string; answer?: string }>) : [];
  return (
    <div className="card card-pad" style={{ gap: 14 }}>
      <div className="card-row">
        <div className="grow card-title">
          Call {index + 1} · {when(call.startedAt)}
        </div>
        <span className={`chip chip-${outcome.tone}`}>{outcome.label}</span>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 18px", fontSize: 13 }}>
        <span><span className="cell-muted">Duration</span> {duration(call.durationSeconds)}</span>
        <span><span className="cell-muted">Language</span> {call.language ?? "—"}</span>
        <span><span className="cell-muted">From</span> +{call.callerNumber.replace(/^\+/, "")}</span>
        <span><span className="cell-muted">Recognised</span> {call.recognised ? "yes" : "no"}</span>
        <span><span className="cell-muted">Billable minutes</span> {call.billableMinutes ?? 0}</span>
        {call.salaryMismatch && <span className="chip chip-amber">Salary outside the band</span>}
      </div>

      {r ? (
        <div style={{ display: "grid", gap: 10, padding: 12, borderRadius: 10, background: "var(--surface-2, #F6F5F1)" }}>
          <div className="card-row">
            <div className="grow" style={{ fontSize: 22, fontWeight: 700 }}>
              {Math.round(r.recommendationScore ?? r.overallScore ?? 0)}
              <span className="cell-muted" style={{ fontSize: 13, fontWeight: 500 }}>/100</span>
            </div>
            {r.recommendation && <span className="chip chip-indigo">{r.recommendation.replace(/_/g, " ")}</span>}
          </div>
          {r.verdict && <div style={{ fontSize: 13.5 }}>{r.verdict}</div>}
          {r.summary && <div style={{ fontSize: 13.5 }}>{r.summary}</div>}
          {r.interviewScoreReasoning && <div className="cell-muted" style={{ fontSize: 13 }}>{r.interviewScoreReasoning}</div>}
          <div className="grid-2" style={{ gap: 12 }}>
            <div>
              <div className="card-title" style={{ fontSize: 13, color: "var(--green)" }}>Strengths</div>
              {r.strengths.length ? r.strengths.map((s, i) => <div key={i} style={{ fontSize: 13 }}>+ {s}</div>) : <div className="hint">None noted.</div>}
            </div>
            <div>
              <div className="card-title" style={{ fontSize: 13, color: "var(--red)" }}>Concerns</div>
              {r.concerns.length ? r.concerns.map((s, i) => <div key={i} style={{ fontSize: 13 }}>− {s}</div>) : <div className="hint">None noted.</div>}
            </div>
          </div>
          {qa.length > 0 && (
            <details>
              <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}>Questions and answers ({qa.length})</summary>
              <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                {qa.map((q, i) => (
                  <div key={i} style={{ fontSize: 13 }}>
                    <div style={{ fontWeight: 600 }}>{q.question}</div>
                    <div className="cell-muted">{q.answer}</div>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      ) : (
        <div className="hint">No report for this call{call.status === "completed" ? " yet." : ": it did not reach the interview questions."}</div>
      )}

      <Practical details={call.practicalDetails} />

      <div style={{ display: "grid", gap: 6 }}>
        <div className="card-title" style={{ fontSize: 13 }}>Transcript ({call.transcript.length} turns)</div>
        {call.transcript.length === 0 && <div className="hint">Nothing was said on this call.</div>}
        {call.transcript.map((t, i) => {
          const isAgent = t.speaker.toLowerCase().startsWith("pratibha") || t.speaker === "assistant" || t.speaker === "agent";
          return (
            <div
              key={i}
              style={{
                fontSize: 13.5,
                lineHeight: 1.5,
                padding: "7px 10px",
                borderRadius: 10,
                maxWidth: "85%",
                justifySelf: isAgent ? "start" : "end",
                background: isAgent ? "var(--chip-indigo-bg, #EEF0FA)" : "var(--surface-2, #F3F1EA)",
              }}
            >
              <div className="cell-muted" style={{ fontSize: 11.5 }}>
                {isAgent ? "Pratibha" : "Candidate"} {t.atMs !== undefined ? `· ${mmss(t.atMs)}` : ""}
              </div>
              {t.text}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * One homepage demo in full: the lead's details, the role and JD, their CV
 * summary, and every call with its transcript, answers and report.
 */
export default async function DemoDetailPage({ params }: { params: { id: string } }) {
  await requireAdminPage();
  const detail = await demoDetail(params.id);
  if (!detail) notFound();
  const { booking: b, record, live, workspaceErased } = detail;
  const cv = record?.cv;

  return (
    <>
      <Link href="/demos" className="back">← Demos</Link>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">{b.name}</h1>
          <p className="page-sub">
            Live demo for <strong>{b.roleTitle}</strong>
            {b.company ? ` at ${b.company}` : ""} · booked {when(b.createdAt)}
          </p>
        </div>
        <span className="chip chip-neutral">{STAGE[b.status] ?? b.status}</span>
      </div>

      <div className="grid-4">
        <div className="kpi">
          <div className="kpi-value sm"><a href={`mailto:${b.email}`}>{b.email}</a></div>
          <div className="kpi-label">Email</div>
        </div>
        <div className="kpi">
          <div className="kpi-value sm"><a href={`tel:${b.phone}`}>{b.phone}</a></div>
          <div className="kpi-label">Phone</div>
        </div>
        <div className="kpi">
          <div className="kpi-value sm">{b.score != null ? `${Math.round(b.score)}/100` : "—"}</div>
          <div className="kpi-label">{b.recommendation ? b.recommendation.replace(/_/g, " ") : "Interview score"}</div>
        </div>
        <div className="kpi">
          <div className="kpi-value sm">{record ? record.calls.length : "—"}</div>
          <div className="kpi-label">Calls</div>
        </div>
      </div>

      <div className="hint">
        {live
          ? `Live from the demo workspace, which is erased ${shortDate(b.expiresAt)}; everything here is kept on the lead before then.`
          : record
            ? `Kept from the demo workspace (erased) on ${when(record.capturedAt)}.`
            : workspaceErased
              ? "This demo's workspace was erased before full records were kept, so only the score and summary remain."
              : "No calls yet."}
      </div>

      {record?.calls.map((c, i) => <CallCard key={c.id} call={c} index={i} />)}

      {!record && b.report != null && (
        <div className="card card-pad">
          <div className="card-title">Report summary (kept)</div>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 12.5, margin: 0 }}>{JSON.stringify(b.report, null, 2)}</pre>
        </div>
      )}

      <div className="grid-2">
        <div className="card card-pad" style={{ gap: 8 }}>
          <div className="card-title">Role and JD</div>
          <div style={{ fontSize: 13 }}>
            <span className="cell-muted">Must-haves:</span> {(b.mustHaves as string[]).join(", ") || "—"}
          </div>
          <div style={{ fontSize: 13 }}>
            <span className="cell-muted">Good to have:</span> {(b.goodToHaves as string[]).join(", ") || "—"}
          </div>
          {record?.jd ? (
            <details>
              <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}>The JD Pratibha wrote</summary>
              <pre style={{ whiteSpace: "pre-wrap", fontSize: 12.5, fontFamily: "inherit", margin: "8px 0 0" }}>{record.jd}</pre>
            </details>
          ) : (
            <div className="hint">JD not kept.</div>
          )}
        </div>
        <div className="card card-pad" style={{ gap: 8 }}>
          <div className="card-title">CV summary</div>
          {cv ? (
            <>
              {[
                ["Skills", cv.skills],
                ["Experience", cv.experience],
                ["Employers", cv.employers],
                ["Education", cv.education],
              ].map(([label, value]) =>
                cvText(value) ? (
                  <div key={label as string} style={{ fontSize: 13 }}>
                    <div className="cell-muted">{label as string}</div>
                    <div style={{ whiteSpace: "pre-wrap" }}>{cvText(value)}</div>
                  </div>
                ) : null
              )}
              <div className="hint">The CV file itself is deleted with the demo, as the visitor was told.</div>
            </>
          ) : (
            <div className="hint">{b.candidateId ? "CV summary not kept." : "No CV uploaded."}</div>
          )}
        </div>
      </div>
    </>
  );
}
