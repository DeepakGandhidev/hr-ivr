"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { JobShellError, JobTabHeader, JobTabs, useJobSummary } from "@/components/JobShell";
import Markdown, { sentencesOf } from "@/components/Markdown";
import { NavIcon } from "@/components/NavIcons";
import ScoreRing from "@/components/ScoreRing";
import ScreeningDetail from "@/components/ScreeningDetail";
import Time from "@/components/Time";
import { plural } from "@/lib/format";
import { useCopy } from "@/lib/copy-client";

interface Screening {
  id: string;
  score: number;
  verdict: string;
  reasonSummary: string;
  matchedMustHaves: string[] | null;
  gaps: string[] | null;
  createdAt: string;
}

interface OutreachEmail {
  id: string;
  sentAt?: string | null;
  status?: string | null;
  approvalId: string;
}

interface Candidate {
  id: string;
  name?: string | null;
  email?: string | null;
  phoneE164?: string | null;
  status?: string;
  /** Optional: a payload that forgets it must not take the page down. */
  screenings?: Screening[];
  outreachEmails?: OutreachEmail[];
  interviewCalls?: Array<{ id: string }>;
}

interface ShortlistItem {
  id: string;
  candidateId: string;
  addedBy: string;
  removedBy?: string | null;
  finalState?: string | null;
  candidate: Candidate;
}

interface Approval {
  id: string;
  approvedAt: string;
  approver?: { name?: string | null; email: string } | null;
}

interface Shortlist {
  id: string;
  status: string;
  createdAt?: string;
  approvals?: Approval[];
  items?: ShortlistItem[];
}

interface JobCandidate {
  id: string;
  screenings?: { score: number; verdict: string }[];
}

interface SendResult {
  candidateId: string;
  outreachEmailId: string;
  status: string;
}

const nameOf = (c: Candidate) => c.name || c.email || c.phoneE164 || "Unknown";
const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
const isActive = (item: ShortlistItem) => !item.removedBy && item.finalState !== "removed";
/** The invite (email, and WhatsApp beside it) is only sent to someone with an email address. */
const invitable = (c: Candidate) => Boolean(c.email);

/** "PS" for Priya Sharma, "P" for priya@…, "?" when there is nothing to go on. */
function initialsOf(c: Candidate): string {
  const parts = (c.name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (c.email ?? "").trim().charAt(0).toUpperCase() || "?";
}

/**
 * The shortlist: who is waiting for approval, and what happened to the people
 * approved before.
 *
 * Approval is the only path to an interview. Approving records who and when,
 * exactly as before, and then sends the invitations through the same gated
 * endpoint as always — which refuses anyone outside the approval.
 */
export default function ShortlistPage({ params }: { params: { tenant: string; id: string } }) {
  const t = useCopy();
  const { tenant, id } = params;
  const { summary, error: summaryError, refresh } = useJobSummary();
  const [shortlists, setShortlists] = useState<Shortlist[] | null>(null);
  // Read only to explain an empty shortlist: "nothing here" reads as a fault
  // when the real answer is that everyone scored under the threshold.
  const [jobCandidates, setJobCandidates] = useState<JobCandidate[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ who: string; screening: Screening } | null>(null);
  // Who the recruiter unticked on the waiting shortlist. Unticked people are
  // still approved; they just get no invitation yet (it can follow later from
  // Previously approved). Kept as the unticked set so a fresh shortlist starts
  // with everyone ticked.
  const [skipInvite, setSkipInvite] = useState<Set<string>>(() => new Set());

  const load = useCallback(async () => {
    try {
      fetch(`/api/${tenant}/candidates?jobId=${id}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((d) => setJobCandidates(d.candidates ?? []))
        .catch(() => {});

      const res = await fetch(`/api/${tenant}/shortlists?jobId=${id}&detail=1`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Failed to load shortlist");
      setShortlists(data.shortlists ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load shortlist");
    }
  }, [tenant, id]);

  useEffect(() => {
    load();
  }, [load]);

  async function reload() {
    await Promise.all([load(), refresh()]);
  }

  async function updateShortlist(candidateId: string, action: "add" | "remove") {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/${tenant}/shortlists`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidateId, action }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.message || "Failed to update shortlist");
      return;
    }
    await reload();
  }

  /**
   * Send the interview invitations for an approved shortlist.
   *
   * Only the candidates the recruiter picked. The endpoint checks each against
   * the approval snapshot and skips anyone already invited under it.
   */
  async function sendInvites(shortlistId: string, candidateIds: string[]): Promise<string> {
    const res = await fetch(`/api/${tenant}/shortlists/${shortlistId}/send-invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidateIds }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "The invitations could not be sent");
    return describeSend(data.sent ?? []);
  }

  async function approve(shortlist: Shortlist) {
    setApproving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/${tenant}/shortlists/${shortlist.id}/approve`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Failed to approve shortlist");
        return;
      }

      // Approved. The invitations follow, through the gated endpoint. Only
      // admins may send outreach; a reviewer's approval stands and an admin
      // sends from "Previously approved".
      const picked = (shortlist.items ?? [])
        .filter((item) => isActive(item) && invitable(item.candidate) && !skipInvite.has(item.candidateId))
        .map((item) => item.candidateId);
      if (summary?.permissions.canSendInvites && picked.length === 0) {
        setMessage("Shortlist approved. No invitations sent: send them from Previously approved below when you are ready.");
      } else if (summary?.permissions.canSendInvites) {
        try {
          setMessage(`Shortlist approved. ${await sendInvites(shortlist.id, picked)}`);
        } catch (e) {
          setError(
            `Shortlist approved, but the invitations were not sent: ${
              e instanceof Error ? e.message : "unknown error"
            }. Send them from Previously approved below.`
          );
        }
      } else {
        setMessage("Shortlist approved. An admin sends the invitations from Previously approved below.");
      }
    } finally {
      setApproving(false);
      setSkipInvite(new Set());
      await reload();
    }
  }

  function toggleInvite(candidateId: string) {
    setSkipInvite((prev) => {
      const next = new Set(prev);
      if (next.has(candidateId)) next.delete(candidateId);
      else next.add(candidateId);
      return next;
    });
  }

  async function retryInvites(shortlistId: string, candidateIds: string[]) {
    setSending(shortlistId);
    setError(null);
    setMessage(null);
    try {
      setMessage(await sendInvites(shortlistId, candidateIds));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The invitations could not be sent");
    } finally {
      setSending(null);
      await reload();
    }
  }

  if (summaryError) return <JobShellError />;

  const all = shortlists ?? [];
  const pending = all.find((s) => s.status === "draft" || s.status === "awaiting_approval") ?? null;
  const pendingItems = (pending?.items ?? []).filter(isActive);
  const removedItems = (pending?.items ?? []).filter((item) => !isActive(item));
  const approved = all.filter((s) => s.status === "approved");
  const perms = summary?.permissions;
  const threshold = summary?.config.scoreThreshold ?? 70;
  const callWindow = summary?.interview.callWindow ?? "any time the line is open";
  const candidatesHref = `/${tenant}/jobs/${id}/candidates`;

  return (
    <div className="jm sl">
      <JobTabHeader
        title={t("copy.portal.job.tab_shortlist")}
        intro={t("copy.portal.job.shortlist.intro")}
      />
      <JobTabs active="shortlist" />

      {error && <div className="notice notice-error sl-notice">{error}</div>}
      {message && (
        <div className="notice notice-success sl-notice" role="status">
          {message}
        </div>
      )}

      {shortlists === null ? (
        <div className="sl-decision sl-skeleton" aria-busy="true">
          <span className="visually-hidden">Loading the shortlist</span>
          <div className="sl-card">
            {[0, 1, 2].map((i) => (
              <div key={i} className="sl-skel-row">
                <i className="sk-ava" />
                <i className="sk-line" />
                <i className="sk-ring" />
              </div>
            ))}
          </div>
          <div className="sl-skel-panel" />
        </div>
      ) : pendingItems.length > 0 && pending ? (
        // J41 — waiting for approval: the list, and beside it the decision
        <div className="sl-decision">
          <section className="sl-card sl-pending" aria-labelledby="pending-title">
            <header className="sl-card-head">
              <span className="sl-head-ico" aria-hidden="true">
                <NavIcon name="listChecks" size={18} />
              </span>
              <div className="sl-card-head-text">
                <h2 id="pending-title">
                  {t("copy.portal.job.shortlist.pending_heading", { count: plural(pendingItems.length, "candidate") })}
                </h2>
                <p>Screening suggested them. Approve to let Pratibha interview them; remove anyone you are not sure about.</p>
              </div>
              <span className="sl-pill is-warn">
                <i aria-hidden="true" />
                {t("copy.portal.job.shortlist.not_approved_chip")}
              </span>
            </header>

            <ul className="sl-list">
              {pendingItems.map((item) => {
                const c = item.candidate;
                const latest = c.screenings?.[0];
                const who = nameOf(c);
                return (
                  <li key={item.id} className="sl-row">
                    <span className="sl-ava" aria-hidden="true">
                      {initialsOf(c)}
                    </span>
                    <div className="sl-row-main">
                      <div className="sl-row-head">
                        <Link href={`/${tenant}/candidates/${c.id}`} className="sl-name">
                          {who}
                        </Link>
                        {c.email && <span className="sl-sub">{c.email}</span>}
                      </div>
                      <Evidence screening={latest} />
                      {!c.email && (
                        <p className="sl-warn is-bad">
                          <NavIcon name="email" size={13} />
                          {t("copy.portal.job.shortlist.no_email_warning")}
                        </p>
                      )}
                      {!c.phoneE164 && (
                        <p className="sl-warn">
                          <NavIcon name="calls" size={13} />
                          {t("copy.portal.job.shortlist.no_phone_warning")}
                        </p>
                      )}
                    </div>
                    <div className="sl-row-side">
                      {latest ? (
                        <>
                          <ScoreRing score={latest.score} ok={latest.score >= threshold} />
                          <span className="visually-hidden">Score {latest.score}</span>
                        </>
                      ) : (
                        // The evidence line under the name already says "Not screened yet."; this only keeps the slot's shape.
                        <span className="sl-dash" aria-hidden="true">
                          —
                        </span>
                      )}
                      <div className="sl-row-actions">
                        {perms?.canSendInvites && invitable(c) && (
                          <label className="sl-pick">
                            <input
                              type="checkbox"
                              checked={!skipInvite.has(item.candidateId)}
                              onChange={() => toggleInvite(item.candidateId)}
                              disabled={approving}
                            />
                            Send invite
                          </label>
                        )}
                        {latest && (
                          <button
                            type="button"
                            className="sl-link"
                            onClick={() => setViewing({ who, screening: latest })}
                            aria-label={`Full screening for ${who}`}
                          >
                            Full screening
                          </button>
                        )}
                        {perms?.canEditShortlist && (
                          <button
                            type="button"
                            className="sl-link is-danger"
                            onClick={() => updateShortlist(item.candidateId, "remove")}
                            disabled={approving}
                            aria-label={`Remove ${who} from the shortlist`}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* J43 + J44 — the one primary action, with what it does in live values */}
          <aside className="sl-panel" aria-labelledby="sl-panel-h">
            <span className="sl-eyebrow" id="sl-panel-h">Your decision</span>
            <div className="sl-panel-count">
              <b>{pendingItems.length}</b>
              <span>{pendingItems.length === 1 ? "candidate waiting" : "candidates waiting"}</span>
            </div>
            <WhatApprovalDoes
              items={pendingItems}
              invited={perms?.canSendInvites ? pendingItems.filter((item) => !skipInvite.has(item.candidateId)) : pendingItems}
              callWindow={callWindow}
            />
            {perms?.canSendInvites && pendingItems.filter((item) => invitable(item.candidate)).length > 1 && (
              <div className="sl-pick-all">
                <button type="button" className="sl-link" onClick={() => setSkipInvite(new Set())} disabled={approving}>
                  Invite everyone
                </button>
                <button
                  type="button"
                  className="sl-link"
                  onClick={() => setSkipInvite(new Set(pendingItems.map((item) => item.candidateId)))}
                  disabled={approving}
                >
                  Invite nobody yet
                </button>
              </div>
            )}
            <button
              type="button"
              className="sl-btn sl-btn-amber sl-btn-lg"
              onClick={() => approve(pending)}
              disabled={approving || !perms?.canApproveShortlist}
              title={perms && !perms.canApproveShortlist ? t("copy.portal.job.shortlist.approve_not_allowed") : undefined}
            >
              {approving ? (
                <>
                  <span className="sl-spin" aria-hidden="true" />
                  {t("copy.portal.job.shortlist.approving")}
                </>
              ) : (
                <>
                  <NavIcon name="check" size={16} />
                  {t("copy.portal.job.shortlist.approve_button", { count: plural(pendingItems.length, "candidate") })}
                </>
              )}
            </button>
            {perms && !perms.canApproveShortlist && (
              <p className="sl-panel-note">
                <NavIcon name="lock" size={13} />
                {t("copy.portal.job.shortlist.approve_not_allowed")}
              </p>
            )}
            <Link href={candidatesHref} className="sl-btn sl-btn-ghost">
              <NavIcon name="userPlus" size={15} />
              {t("copy.portal.job.shortlist.add_more")}
            </Link>
          </aside>
        </div>
      ) : approved.length > 0 ? (
        <div className="sl-quiet">
          <span className="sl-quiet-ico" aria-hidden="true">
            <NavIcon name="listChecks" size={20} />
          </span>
          <p>{t("copy.portal.job.shortlist.none_waiting")}</p>
          <Link href={candidatesHref} className="sl-btn sl-btn-line sl-btn-sm">
            {t("copy.portal.job.shortlist.go_to_candidates")}
            <NavIcon name="arrowUp" size={13} className="sl-rot" />
          </Link>
        </div>
      ) : (
        <div className="sl-empty-page">
          <EmptyExplanation tenant={tenant} jobId={id} candidates={jobCandidates} threshold={threshold} />
        </div>
      )}

      {/* J45 — previously approved */}
      {approved.length > 0 && (
        <section className="sl-card sl-hist" aria-labelledby="approved-title">
          <header className="sl-card-head">
            <span className="sl-head-ico is-ok" aria-hidden="true">
              <NavIcon name="check" size={18} />
            </span>
            <div className="sl-card-head-text">
              <h2 id="approved-title">{t("copy.portal.job.shortlist.approved_heading")}</h2>
              <p>Each approval is recorded with who gave it and when. Invitations and interviews follow from it.</p>
            </div>
            <span className="sl-count">{plural(approved.length, "approval")}</span>
          </header>
          <ul className="sl-hlist">
            {approved.map((s) => (
              <ApprovedRow
                key={s.id}
                tenant={tenant}
                jobId={id}
                shortlist={s}
                canSend={Boolean(perms?.canSendInvites)}
                sending={sending === s.id}
                onSend={(ids) => retryInvites(s.id, ids)}
              />
            ))}
          </ul>
        </section>
      )}

      {/* J46 — only when there is something in it */}
      {removedItems.length > 0 && (
        <section className="sl-card sl-removed" aria-labelledby="removed-title">
          <header className="sl-card-head">
            <span className="sl-head-ico is-mute" aria-hidden="true">
              <NavIcon name="minus" size={18} />
            </span>
            <div className="sl-card-head-text">
              <h2 id="removed-title">{t("copy.portal.job.shortlist.removed_heading")}</h2>
              <p>Taken off before approval. They can be added back until the shortlist is approved.</p>
            </div>
            <span className="sl-count">{plural(removedItems.length, "candidate")}</span>
          </header>
          <ul className="sl-rlist">
            {removedItems.map((item) => {
              const latest = item.candidate.screenings?.[0];
              const who = nameOf(item.candidate);
              return (
                <li key={item.id} className="sl-rrow">
                  <span className="sl-ava is-mute" aria-hidden="true">
                    {initialsOf(item.candidate)}
                  </span>
                  <div className="sl-rrow-text">
                    <b>{who}</b>
                    {item.candidate.email && <span>{item.candidate.email}</span>}
                  </div>
                  {latest && <span className={`sl-pill ${latest.score >= threshold ? "is-ok" : "is-warn"}`}>Score {latest.score}</span>}
                  <span className="sl-spacer" />
                  {perms?.canEditShortlist && (
                    <button
                      type="button"
                      className="sl-btn sl-btn-line sl-btn-sm"
                      onClick={() => updateShortlist(item.candidateId, "add")}
                      aria-label={`Add back ${who} to the shortlist`}
                    >
                      <NavIcon name="rotate" size={13} /> Add back
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {viewing && (
        <ScreeningDetail
          who={viewing.who}
          screening={viewing.screening}
          threshold={threshold}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

/**
 * J42 — the evidence for one candidate.
 *
 * The screening records which must haves it matched and which gaps it saw, so
 * those are the check marks: at most three, plus one caveat. Older screenings
 * without that structure fall back to sentences from the reason, shown as
 * plain lines rather than checks, because the screening never checked them.
 */
function Evidence({ screening }: { screening: Screening | undefined }) {
  if (!screening) return <p className="sl-caveat">Not screened yet.</p>;
  const matched = asList(screening.matchedMustHaves).slice(0, 3);
  const caveat = asList(screening.gaps)[0];

  if (matched.length > 0) {
    return (
      <>
        <ul className="sl-evi" aria-label="Matched requirements">
          {matched.map((m, i) => (
            <li key={i}>
              <NavIcon name="check" size={12} />
              <Markdown source={m} inline />
            </li>
          ))}
        </ul>
        {caveat && (
          <p className="sl-caveat">
            <NavIcon name="alert" size={13} />
            <span>
              One caveat: <Markdown source={caveat} inline />
            </span>
          </p>
        )}
      </>
    );
  }

  const lines = sentencesOf(screening.reasonSummary).slice(0, 3);
  return (
    <>
      {lines.length > 0 && (
        <ul className="sl-evi is-derived" aria-label="From the screening summary">
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {caveat && (
        <p className="sl-caveat">
          <NavIcon name="alert" size={13} />
          <span>
            One caveat: <Markdown source={caveat} inline />
          </span>
        </p>
      )}
    </>
  );
}

/**
 * J44 — beside the approve button, in live values: who the email goes to,
 * when calls are accepted, and who will be left out.
 */
function WhatApprovalDoes({
  items,
  invited,
  callWindow,
}: {
  items: ShortlistItem[];
  /** The ones ticked for an invitation; the rest are approved without one for now. */
  invited: ShortlistItem[];
  callWindow: string;
}) {
  const withEmail = items.filter((item) => invitable(item.candidate));
  const picked = invited.filter((item) => invitable(item.candidate));
  const held = withEmail.length - picked.length;
  const missingEmail = items.length - withEmail.length;
  const missingPhone = items.filter((item) => !item.candidate.phoneE164).length;
  const recipients =
    picked.length === 1
      ? `An invitation goes to ${picked[0].candidate.email}`
      : `Invitations go to ${picked.length < withEmail.length ? `${picked.length} of ${withEmail.length}` : plural(picked.length, "candidate")}`;

  return (
    <ul className="sl-checks" aria-label="What approving does">
      <li>
        <span className="sl-check-ico">
          <NavIcon name="send" size={14} />
        </span>
        <span>
          {withEmail.length === 0
            ? "Nobody here has an email address, so approving sends no invitation."
            : picked.length === 0
              ? "Nobody is ticked, so approving sends no invitation. You can send them later."
              : `${recipients} by email, and WhatsApp where they have a number, with Pratibha's number and a personal reference code.`}
        </span>
      </li>
      {held > 0 && picked.length > 0 && (
        <li>
          <span className="sl-check-ico">
            <NavIcon name="minus" size={14} />
          </span>
          <span>
            {plural(held, "unticked candidate")} {held === 1 ? "is" : "are"} approved without an invitation for now. Send
            it later from Previously approved.
          </span>
        </li>
      )}
      <li>
        <span className="sl-check-ico">
          <NavIcon name="callWindows" size={14} />
        </span>
        <span>Calls are accepted {callWindow}.</span>
      </li>
      <li>
        <span className="sl-check-ico">
          <NavIcon name="lock" size={14} />
        </span>
        <span>Nobody is contacted before you approve.</span>
      </li>
      {withEmail.length > 0 && missingEmail > 0 && (
        <li className="is-warn">
          <span className="sl-check-ico">
            <NavIcon name="alert" size={14} />
          </span>
          <span>{plural(missingEmail, "candidate")} without an email address will not be invited.</span>
        </li>
      )}
      {missingPhone > 0 && (
        <li className="is-warn">
          <span className="sl-check-ico">
            <NavIcon name="calls" size={14} />
          </span>
          <span>
            {plural(missingPhone, "candidate")} without a phone number: Pratibha cannot recognise their call until one is
            added.
          </span>
        </li>
      )}
    </ul>
  );
}

const TONE: Record<string, string> = { green: "is-ok", amber: "is-warn", neutral: "is-mute", clay: "is-bad" };

function ApprovedRow({
  tenant,
  jobId,
  shortlist,
  canSend,
  sending,
  onSend,
}: {
  tenant: string;
  jobId: string;
  shortlist: Shortlist;
  canSend: boolean;
  sending: boolean;
  onSend: (candidateIds: string[]) => void;
}) {
  const approval = shortlist.approvals?.[0];
  const members = (shortlist.items ?? []).filter((item) => item.finalState === "approved");
  const n = members.length;
  const interviewed = members.filter((m) => (m.candidate.interviewCalls ?? []).length > 0).length;
  const invited = members.filter((m) =>
    m.candidate.outreachEmails?.some((e) => e.approvalId === approval?.id && e.status === "sent")
  );
  const waiting = members.filter(
    (m) => invitable(m.candidate) && !invited.some((i) => i.candidateId === m.candidateId)
  );
  const uninvited = waiting.length;
  // The picker: closed until "Send invitations", then everyone waiting starts
  // ticked and the recruiter unticks whoever should not hear yet.
  const [picking, setPicking] = useState(false);
  const [skip, setSkip] = useState<Set<string>>(() => new Set());
  const chosen = waiting.filter((m) => !skip.has(m.candidateId)).map((m) => m.candidateId);

  function openPicker() {
    // One person waiting: nothing to choose, send straight away.
    if (waiting.length === 1) return onSend([waiting[0].candidateId]);
    setSkip(new Set());
    setPicking(true);
  }

  let outcome: { label: string; tone: string };
  if (n === 0) outcome = { label: "No candidates", tone: "neutral" };
  else if (interviewed === n)
    outcome = { label: n === 1 ? "Interviewed" : n === 2 ? "Both interviewed" : `All ${n} interviewed`, tone: "green" };
  else if (interviewed > 0) outcome = { label: `${interviewed} of ${n} interviewed`, tone: "amber" };
  else if (invited.length === n)
    outcome = { label: n === 1 ? "Invited" : n === 2 ? "Both invited" : `All ${n} invited`, tone: "neutral" };
  else if (invited.length > 0) outcome = { label: `${invited.length} of ${n} invited`, tone: "amber" };
  else outcome = { label: "Not invited yet", tone: "clay" };

  const approver = approval?.approver?.name || approval?.approver?.email || "a teammate";

  return (
    <li className="sl-hrow">
      <span className="sl-hrow-ico" aria-hidden="true">
        <NavIcon name="check" size={15} />
      </span>
      <div className="sl-hrow-text">
        <b>{approval ? <>Approved <Time value={approval.approvedAt} format="date" /></> : "Approved"}</b>
        <span>
          by {approver} · {plural(n, "candidate")}
        </span>
      </div>
      <span className={`sl-pill ${TONE[outcome.tone] ?? "is-mute"}`}>
        <i aria-hidden="true" />
        {outcome.label}
      </span>
      <div className="sl-hrow-actions">
        {uninvited > 0 &&
          (canSend ? (
            !picking && (
              <button type="button" className="sl-btn sl-btn-line sl-btn-sm" onClick={openPicker} disabled={sending}>
                <NavIcon name="send" size={13} />
                {sending ? "Sending…" : `Send ${uninvited === 1 ? "invitation" : "invitations"}`}
              </button>
            )
          ) : (
            <span className="sl-hint">Invitations not sent yet. An admin can send them.</span>
          ))}
        {interviewed > 0 && (
          <Link href={`/${tenant}/jobs/${jobId}/interviews`} className="sl-btn sl-btn-soft sl-btn-sm">
            See their reports <NavIcon name="arrowUp" size={13} className="sl-rot" />
          </Link>
        )}
      </div>
      {picking && canSend && (
        <div className="sl-picker" role="group" aria-label="Choose who gets an invitation">
          <p className="sl-picker-title">Who should get an invitation now?</p>
          <ul>
            {waiting.map((m) => (
              <li key={m.candidateId}>
                <label className="sl-pick">
                  <input
                    type="checkbox"
                    checked={!skip.has(m.candidateId)}
                    disabled={sending}
                    onChange={() =>
                      setSkip((prev) => {
                        const next = new Set(prev);
                        if (next.has(m.candidateId)) next.delete(m.candidateId);
                        else next.add(m.candidateId);
                        return next;
                      })
                    }
                  />
                  <b>{nameOf(m.candidate)}</b>
                  {m.candidate.email && m.candidate.name && <span>{m.candidate.email}</span>}
                </label>
              </li>
            ))}
          </ul>
          <div className="sl-picker-actions">
            <button
              type="button"
              className="sl-btn sl-btn-amber sl-btn-sm"
              disabled={sending || chosen.length === 0}
              onClick={() => {
                onSend(chosen);
                setPicking(false);
              }}
            >
              <NavIcon name="send" size={13} />
              {sending
                ? "Sending…"
                : chosen.length === 0
                  ? "Tick someone to send"
                  : `Send to ${plural(chosen.length, "candidate")}`}
            </button>
            <button type="button" className="sl-link" onClick={() => setPicking(false)} disabled={sending}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * Why is there nobody to approve? The three answers need different actions,
 * and the same advice for all of them would be wrong for two.
 */
function EmptyExplanation({
  tenant,
  jobId,
  candidates,
  threshold,
}: {
  tenant: string;
  jobId: string;
  candidates: JobCandidate[];
  threshold: number;
}) {
  const t = useCopy();
  const screened = candidates.filter((c) => c.screenings?.some(Boolean));
  const topScore = screened.reduce((max, c) => Math.max(max, c.screenings?.[0]?.score ?? 0), 0);

  if (candidates.length === 0) {
    return (
      <>
        <span className="sl-empty-mark" aria-hidden="true">
          <NavIcon name="userPlus" size={28} />
        </span>
        <h3>{t("copy.portal.job.shortlist.empty_none_title")}</h3>
        <p>{t("copy.portal.job.shortlist.empty_none_body")}</p>
        <div className="sl-empty-actions">
          <Link href={`/${tenant}/jobs/${jobId}/candidates`} className="sl-btn sl-btn-amber">
            <NavIcon name="plus" size={15} />
            {t("copy.portal.job.shortlist.empty_none_button")}
          </Link>
        </div>
      </>
    );
  }

  if (screened.length === 0) {
    const n = candidates.length;
    return (
      <>
        <span className="sl-empty-mark" aria-hidden="true">
          <NavIcon name="sparkles" size={28} />
        </span>
        <h3>{t("copy.portal.job.shortlist.empty_unscreened_title")}</h3>
        <p>
          {t("copy.portal.job.shortlist.empty_unscreened_body", { waiting: `${plural(n, "candidate")} ${n === 1 ? "is" : "are"}` })}
        </p>
        <div className="sl-empty-actions">
          <Link href={`/${tenant}/jobs/${jobId}/candidates`} className="sl-btn sl-btn-amber">
            <NavIcon name="sparkles" size={15} />
            {t("copy.portal.job.shortlist.empty_unscreened_button")}
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <span className="sl-empty-mark" aria-hidden="true">
        <NavIcon name="sliders" size={28} />
      </span>
      <h3>{t("copy.portal.job.shortlist.empty_below_title")}</h3>
      <p>
        {t("copy.portal.job.shortlist.empty_below_body", {
          who: screened.length === 1 ? "The screened candidate was" : `All ${screened.length} screened candidates were`,
          best: topScore,
          threshold,
        })}
      </p>
      <div className="sl-empty-actions">
        <Link href={`/${tenant}/jobs/${jobId}/edit`} className="sl-btn sl-btn-amber">
          <NavIcon name="pencil" size={15} />
          {t("copy.portal.job.shortlist.empty_below_edit")}
        </Link>
        <Link href={`/${tenant}/jobs/${jobId}/candidates`} className="sl-btn sl-btn-line">
          {t("copy.portal.job.shortlist.empty_below_review")}
        </Link>
      </div>
    </>
  );
}

/**
 * The endpoint reports an outcome per candidate and several are not failures:
 * no email address, or an invite that already went out. Saying "sent 3" when
 * two were skipped would leave the recruiter believing five people were
 * contacted.
 */
function describeSend(sent: SendResult[]): string {
  const count = (predicate: (s: SendResult) => boolean) => sent.filter(predicate).length;

  const ok = count((s) => s.status === "sent");
  const noEmail = count((s) => s.status === "skipped_no_email");
  const already = count((s) => s.status === "skipped_already_invited");
  const failed = count((s) => s.status.startsWith("failed"));

  const parts: string[] = [];
  if (ok) parts.push(`${plural(ok, "invitation")} sent`);
  if (already) parts.push(`${already} already invited, left alone`);
  if (noEmail) parts.push(`${noEmail} skipped with no email address`);

  if (failed) {
    // The provider's reason is the actionable part — an unverified sending
    // domain reads as "failed to send" otherwise.
    const reason = sent.find((s) => s.status.startsWith("failed"))?.status.replace(/^failed: /, "");
    parts.push(`${failed} failed to send${reason ? ` (${reason})` : ""}`);
  }

  return parts.length ? `${parts.join(". ")}.` : "Nothing to send.";
}
