import { prisma } from '@pratibha/prisma';
import { advanceCandidateStatus, parseBlockLibrary } from '@pratibha/shared';
import { emailsMatch, normaliseSpokenEmail } from '../lib/emailMatch.js';
import { notifyReportReady } from '../notify/reportReady.js';

// Worker queries cross tenant boundaries for caller recognition, so this process
// must connect with a Postgres role that bypasses RLS (e.g. Supabase service_role
// or a local superuser). The web app uses withTenant() to enforce RLS per request.

/**
 * Archived and not-an-application candidates (Batch 7) are invisible to the
 * line: a call from their number or email gets the standard refusal, because
 * matching runs fresh on every call and simply never finds them.
 */
const ON_THE_LINE = { archivedAt: null, notApplicationAt: null };

function normalizePhone(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  // E.164: optional leading + then digits. Reject anything with letters.
  if (/[a-zA-Z]/.test(s)) return null;
  const digits = s.replace(/[^0-9+]/g, '');
  if (!/^\+?[0-9]{7,15}$/.test(digits)) return null;
  return digits.startsWith('+') ? digits : `+${digits}`;
}

function currentPeriod() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

function snapshotContains(snapshot, candidateId) {
  if (!snapshot) return false;
  if (Array.isArray(snapshot)) {
    return snapshot.some((entry) => {
      if (entry === null || entry === undefined) return false;
      if (typeof entry === 'string') return entry === candidateId;
      return (entry.id ?? entry.candidateId) === candidateId;
    });
  }
  if (typeof snapshot === 'object') {
    if (snapshot.candidateIds?.includes(candidateId)) return true;
    if (snapshot[candidateId] === true) return true;
    return false;
  }
  return false;
}

/**
 * Exported so the approval contract can be tested directly: both halves — the
 * item's finalState and the approval snapshot — must agree before a caller is
 * allowed into an interview.
 */
export function isApprovedFromRecord(candidate) {
  return candidate.shortlistItems?.some((item) =>
    item.finalState === 'approved' &&
    item.shortlist?.approvals?.some((approval) =>
      snapshotContains(approval.snapshot, candidate.id)
    )
  );
}

/**
 * Everything a call needs about the candidate it matched: the approved JD, the
 * interview settings (the job's own, else the workspace default), the gaps
 * their current screening flagged (I11), and the active prompt block library.
 */
async function callContext(candidate) {
  const [latestApprovedJd, jobProtocol, tenantProtocol, screening, promptTemplate] = await Promise.all([
    prisma.jobDescription.findFirst({
      where: { jobId: candidate.jobId, approvedAt: { not: null } },
      orderBy: { approvedAt: 'desc' },
    }),
    prisma.interviewProtocol.findUnique({
      where: { tenantId_jobId: { tenantId: candidate.tenantId, jobId: candidate.jobId } },
    }),
    prisma.interviewProtocol.findFirst({
      where: { tenantId: candidate.tenantId, jobId: null },
      orderBy: { createdAt: 'desc' },
    }),
    // The current screening is the newest one against their current job.
    prisma.screening.findFirst({
      where: { candidateId: candidate.id, jobId: candidate.jobId },
      orderBy: { createdAt: 'desc' },
      select: { gaps: true },
    }),
    activePromptBlocks(),
  ]);

  return {
    candidate,
    job: candidate.job,
    tenant: candidate.tenant,
    latestApprovedJd,
    callWindows: candidate.job.callWindows ?? [],
    interviewProtocol: jobProtocol ?? tenantProtocol ?? null,
    screeningGaps: Array.isArray(screening?.gaps) ? screening.gaps.filter((g) => typeof g === 'string' && g.trim()) : [],
    promptBlocks: promptTemplate,
    hasCompleted: candidate.interviewCalls.some((call) => call.status === 'completed'),
  };
}

let blocksCache = { at: 0, value: null };

/**
 * The active interviewer block library (I10), cached for a minute: every call
 * reads it, and a wording change is a new version made on purpose, not
 * something that needs to land mid-call.
 */
export async function activePromptBlocks() {
  if (blocksCache.value && Date.now() - blocksCache.at < 60_000) return blocksCache.value;
  const row = await prisma.promptTemplate.findFirst({
    where: { key: 'interviewer_system', active: true },
    orderBy: { version: 'desc' },
    select: { version: true, body: true },
  });
  const library = parseBlockLibrary(row?.body);
  const value = library ? { version: row.version, ...library } : null;
  blocksCache = { at: Date.now(), value };
  return value;
}

/**
 * Find a candidate by E.164 phone number across tenants.
 * Prefers an approved-shortlist candidate; falls back to the most recent row if
 * no approved match exists (so the caller can still be told why they are not
 * shortlisted).
 */
export async function lookupCandidateByPhone(phoneE164) {
  const normalized = normalizePhone(phoneE164);
  if (!normalized) return null;

  const candidates = await prisma.candidate.findMany({
    where: { phoneE164: normalized, ...ON_THE_LINE },
    include: {
      tenant: { include: { aiConfig: true } },
      job: { include: { callWindows: true } },
      shortlistItems: {
        include: {
          shortlist: {
            include: { approvals: true },
          },
        },
      },
      interviewCalls: { select: { id: true, status: true, endedAt: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  if (!candidates.length) return null;

  const approved = candidates.find(isApprovedFromRecord);
  const candidate = approved ?? candidates[0];

  return { ...(await callContext(candidate)), approved: isApprovedFromRecord(candidate) };
}

/**
 * Resolve a spoken email address to a candidate.
 *
 * An exact match is tried first, but it almost never lands: a caller reading
 * their address down an 8 kHz line produces "ananya at the rate example dot
 * com", "Ananya@example.com." or "deepak@promoinky.tech" for addresses that are
 * perfectly correct on file. Requiring an exact string turned identify-by-email
 * — the only route in for anyone calling from a different phone — into a
 * near-guaranteed dead end.
 *
 * The fallback compares against candidates on an approved shortlist only, since
 * nobody else can be interviewed anyway, and it insists on a UNIQUE match. Two
 * plausible candidates means we do not know who is calling, and guessing would
 * hand one person's interview to another.
 */
async function resolveEmailToCandidateIds(emailLike) {
  const said = normaliseSpokenEmail(emailLike);
  if (!said) return [];

  if (said.includes('@')) {
    const exact = await prisma.candidate.findMany({ where: { email: said, ...ON_THE_LINE }, select: { id: true } });
    if (exact.length) return exact.map((c) => c.id);
  }

  // Every applicant with an email is a candidate for the fuzzy match, not just
  // approved ones. Restricting the pool to approved shortlist items meant an
  // ordinary applicant reading out their own address was told it did not exist.
  const pool = await prisma.candidate.findMany({
    where: { email: { not: null }, ...ON_THE_LINE },
    select: { id: true, email: true },
  });

  const matches = pool.filter((c) => emailsMatch(said, c.email));
  // Ambiguity is a refusal, not a coin toss.
  return matches.length === 1 ? [matches[0].id] : [];
}

export async function lookupCandidateByEmail(emailLike) {
  const ids = await resolveEmailToCandidateIds(emailLike);
  if (!ids.length) return null;

  const candidates = await prisma.candidate.findMany({
    where: { id: { in: ids }, ...ON_THE_LINE },
    include: {
      tenant: { include: { aiConfig: true } },
      job: { include: { callWindows: true } },
      shortlistItems: {
        include: {
          shortlist: {
            include: { approvals: true },
          },
        },
      },
      interviewCalls: { select: { id: true, status: true, endedAt: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  if (!candidates.length) return null;

  const approved = candidates.find(isApprovedFromRecord);
  const candidate = approved ?? candidates[0];

  return { ...(await callContext(candidate)), approved: isApprovedFromRecord(candidate) };
}

export async function isApprovedForInterview(candidateId) {
  const candidate = await prisma.candidate.findUnique({
    where: { id: candidateId },
    include: {
      shortlistItems: {
        include: {
          shortlist: {
            include: { approvals: true },
          },
        },
      },
    },
  });
  if (!candidate) return false;
  return isApprovedFromRecord(candidate);
}

export async function hasCompletedInterview(candidateId) {
  const call = await prisma.interviewCall.findFirst({
    where: { candidateId, status: 'completed' },
    select: { id: true },
  });
  return Boolean(call);
}

export async function recordInterviewCall(payload) {
  return prisma.interviewCall.create({
    data: {
      candidateId: payload.candidateId,
      callerNumber: payload.callerNumber,
      recognised: payload.recognised ?? false,
      language: payload.language ?? null,
      status: payload.status ?? 'unknown_caller',
      telephonyCost: payload.telephonyCost ?? 0,
      llmCostUsd: payload.llmCostUsd ?? 0,
      ttsCostUsd: payload.ttsCostUsd ?? 0,
      sttCostUsd: payload.sttCostUsd ?? 0,
    },
  });
}

export async function updateInterviewCall(id, payload) {
  return prisma.interviewCall.update({
    where: { id },
    data: {
      ...(payload.endedAt !== undefined && { endedAt: payload.endedAt }),
      ...(payload.language !== undefined && { language: payload.language }),
      ...(payload.status !== undefined && { status: payload.status }),
      ...(payload.recordingRef !== undefined && { recordingRef: payload.recordingRef }),
      ...(payload.transcriptRef !== undefined && { transcriptRef: payload.transcriptRef }),
      ...(payload.firstQuestionAt !== undefined && { firstQuestionAt: payload.firstQuestionAt }),
      ...(payload.billableMinutes !== undefined && { billableMinutes: payload.billableMinutes }),
      ...(payload.transcript !== undefined && { transcript: payload.transcript }),
      ...(payload.telephonyCost !== undefined && { telephonyCost: payload.telephonyCost }),
      ...(payload.llmCostUsd !== undefined && { llmCostUsd: payload.llmCostUsd }),
      ...(payload.ttsCostUsd !== undefined && { ttsCostUsd: payload.ttsCostUsd }),
      ...(payload.sttCostUsd !== undefined && { sttCostUsd: payload.sttCostUsd }),
      ...(payload.practicalDetails !== undefined && { practicalDetails: payload.practicalDetails }),
      ...(payload.salaryMismatch !== undefined && { salaryMismatch: payload.salaryMismatch }),
    },
  });
}

export async function createAssessmentReport(payload) {
  const report = await prisma.assessmentReport.create({
    data: {
      interviewCallId: payload.interviewCallId,
      overallScore: payload.overallScore,
      recommendation: payload.recommendation,
      dimensions: payload.dimensions ?? {},
      strengths: payload.strengths ?? [],
      concerns: payload.concerns ?? [],
      notableQuotes: payload.notableQuotes ?? {},
      interviewScore: payload.interviewScore ?? null,
      interviewScoreReasoning: payload.interviewScoreReasoning ?? null,
      jdFitSummary: payload.jdFitSummary ?? null,
      recommendationScore: payload.recommendationScore ?? null,
      recommendationVerdict: payload.recommendationVerdict ?? null,
      questionAnswers: payload.questionAnswers ?? [],
    },
  });

  // "Interviewed" means the call happened AND produced a report, which is the
  // same bar billing uses - so it is set here, where the report lands, rather
  // than when the call ends. A call that never yields a report leaves the
  // candidate where they were.
  //
  // Never allowed to fail the report: the assessment is the artifact worth
  // keeping, and a status label is not worth losing it over.
  try {
    const call = await prisma.interviewCall.findUnique({
      where: { id: payload.interviewCallId },
      select: { candidate: { select: { id: true, tenantId: true } } },
    });

    if (call?.candidate) {
      await advanceCandidateStatus(prisma, {
        tenantId: call.candidate.tenantId,
        candidateId: call.candidate.id,
        to: 'interviewed',
        reason: 'Interview completed and assessment report generated',
      });
    }
  } catch {
    // Left to the next event to correct; the report itself is already saved.
  }

  // The hiring team hears once the report exists. Not awaited: the email is
  // news about the report, not part of it, and it never throws.
  void notifyReportReady(report.interviewCallId);

  return report;
}

export async function getOrCreateUsageMeter(tenantId, period = currentPeriod()) {
  return prisma.usageMeter.upsert({
    where: { tenantId_period: { tenantId, period } },
    update: {},
    create: { tenantId, period },
  });
}

export async function incrementScreeningUsage(tenantId, period = currentPeriod()) {
  return prisma.usageMeter.upsert({
    where: { tenantId_period: { tenantId, period } },
    update: { screeningsUsed: { increment: 1 } },
    create: { tenantId, period, screeningsUsed: 1 },
  });
}

/**
 * Record a billed call against the month's meter.
 *
 * Minutes are the quota; the interview count rides along because the UI shows
 * an approximate interview figure beside the minutes, and because historical
 * periods should keep reading correctly.
 */
export async function incrementInterviewUsage(tenantId, minutes, period = currentPeriod()) {
  const billed = Math.max(0, Math.round(Number(minutes) || 0));

  return prisma.usageMeter.upsert({
    where: { tenantId_period: { tenantId, period } },
    update: {
      interviewsUsed: { increment: 1 },
      interviewMinutesUsed: { increment: billed },
    },
    create: {
      tenantId,
      period,
      interviewsUsed: 1,
      interviewMinutesUsed: billed,
    },
  });
}

// ---------------------------------------------------------------------------
// The line: blocked numbers, unknown callers, paused workspaces.
// ---------------------------------------------------------------------------

/**
 * Whether an admin has blocked this number. Counts the refused call on the
 * block itself, so the Calls page can show it working; nothing else about the
 * call is recorded anywhere, because it never reached the agent.
 */
export async function checkBlockedNumber(raw) {
  const phoneE164 = normalizePhone(raw);
  if (!phoneE164) return false;
  // The admin panel stores Indian numbers as +91 followed by ten digits; a
  // caller ID that arrives as ten bare digits must still match its block.
  const forms = [phoneE164];
  if (/^\+\d{10}$/.test(phoneE164)) forms.push(`+91${phoneE164.slice(1)}`);
  const block = await prisma.blockedNumber.findFirst({ where: { phoneE164: { in: forms }, unblockedAt: null } });
  if (!block) return false;
  await prisma.blockedNumber
    .update({ where: { id: block.id }, data: { hits: { increment: 1 }, lastHitAt: new Date() } })
    .catch(() => {});
  return true;
}

/** A call that matched no invitation, and why, for the admin Calls page. */
export async function recordUnknownCall({ callerNumber, reasonCode, reason, tenantId = null, candidateId = null, interviewCallId = null }) {
  return prisma.unknownCall.create({
    data: {
      callerNumber: normalizePhone(callerNumber) ?? String(callerNumber ?? 'withheld'),
      reasonCode,
      reason,
      tenantId,
      candidateId,
      interviewCallId,
    },
  });
}

export { prisma };
