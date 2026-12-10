/**
 * The full record of a homepage demo: what the admin panel's demo page shows.
 *
 * Built from the demo workspace's own rows (its JD, its one candidate, that
 * candidate's calls and reports) and kept on the booking, because the
 * workspace is erased a day after the demo. The portal writes it before the
 * erasure; the admin panel builds it live while the workspace still exists.
 *
 * The CV itself is not kept: the visitor is told it goes with the demo. Only
 * the parsed summary is (skills, experience, employers, education).
 */

export interface DemoTranscriptTurn {
  speaker: string;
  text: string;
  atMs?: number;
}

export interface DemoCallReport {
  overallScore: number | null;
  recommendation: string | null;
  recommendationScore: number | null;
  verdict: string | null;
  summary: string | null;
  interviewScore: number | null;
  interviewScoreReasoning: string | null;
  strengths: string[];
  concerns: string[];
  dimensions: unknown;
  questionAnswers: unknown;
  notableQuotes: unknown;
}

export interface DemoCall {
  id: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  status: string | null;
  language: string | null;
  recognised: boolean;
  callerNumber: string;
  billableMinutes: number | null;
  practicalDetails: unknown;
  salaryMismatch: boolean;
  transcript: DemoTranscriptTurn[];
  report: DemoCallReport | null;
}

export interface DemoRecord {
  capturedAt: string;
  jd: string | null;
  cv: { name: string | null; skills: unknown; experience: unknown; employers: unknown; education: unknown } | null;
  calls: DemoCall[];
}

/** The rows the record is made from, as either app's Prisma client reads them. */
export interface DemoRecordSource {
  jd: { bodyMd: string } | null;
  candidate: { name: string | null; cvParsed: unknown } | null;
  calls: Array<{
    id: string;
    startedAt: Date;
    endedAt: Date | null;
    status: string | null;
    language: string | null;
    recognised: boolean;
    callerNumber: string;
    billableMinutes: number | null;
    practicalDetails: unknown;
    salaryMismatch: boolean;
    transcript: unknown;
    assessmentReport: {
      overallScore: number;
      recommendation: string;
      recommendationScore: number | null;
      recommendationVerdict: string | null;
      jdFitSummary: string | null;
      interviewScore: number | null;
      interviewScoreReasoning: string | null;
      strengths: string[];
      concerns: string[];
      dimensions: unknown;
      questionAnswers: unknown;
      notableQuotes: unknown;
    } | null;
  }>;
}

function turns(transcript: unknown): DemoTranscriptTurn[] {
  if (!Array.isArray(transcript)) return [];
  return transcript
    .map((t) => {
      const row = (t ?? {}) as Record<string, unknown>;
      return {
        speaker: String(row.speaker ?? row.role ?? ''),
        text: String(row.text ?? ''),
        ...(typeof row.atMs === 'number' ? { atMs: row.atMs } : {}),
      };
    })
    .filter((t) => t.text);
}

export function buildDemoRecord(src: DemoRecordSource, now: Date = new Date()): DemoRecord {
  const cv = (src.candidate?.cvParsed ?? null) as Record<string, unknown> | null;
  return {
    capturedAt: now.toISOString(),
    jd: src.jd?.bodyMd ?? null,
    cv: src.candidate
      ? {
          name: src.candidate.name,
          skills: cv?.skills ?? null,
          experience: cv?.experience ?? null,
          employers: cv?.employers ?? null,
          education: cv?.education ?? null,
        }
      : null,
    calls: src.calls.map((c) => ({
      id: c.id,
      startedAt: c.startedAt.toISOString(),
      endedAt: c.endedAt ? c.endedAt.toISOString() : null,
      durationSeconds: c.endedAt ? Math.round((c.endedAt.getTime() - c.startedAt.getTime()) / 1000) : null,
      status: c.status,
      language: c.language,
      recognised: c.recognised,
      callerNumber: c.callerNumber,
      billableMinutes: c.billableMinutes,
      practicalDetails: c.practicalDetails ?? null,
      salaryMismatch: c.salaryMismatch,
      transcript: turns(c.transcript),
      report: c.assessmentReport
        ? {
            overallScore: c.assessmentReport.overallScore,
            recommendation: c.assessmentReport.recommendation,
            recommendationScore: c.assessmentReport.recommendationScore,
            verdict: c.assessmentReport.recommendationVerdict,
            summary: c.assessmentReport.jdFitSummary,
            interviewScore: c.assessmentReport.interviewScore,
            interviewScoreReasoning: c.assessmentReport.interviewScoreReasoning,
            strengths: c.assessmentReport.strengths,
            concerns: c.assessmentReport.concerns,
            dimensions: c.assessmentReport.dimensions,
            questionAnswers: c.assessmentReport.questionAnswers,
            notableQuotes: c.assessmentReport.notableQuotes,
          }
        : null,
    })),
  };
}

/** The Prisma reads for a booking's record, shared by both apps. */
export const DEMO_CALL_SELECT = {
  id: true,
  startedAt: true,
  endedAt: true,
  status: true,
  language: true,
  recognised: true,
  callerNumber: true,
  billableMinutes: true,
  practicalDetails: true,
  salaryMismatch: true,
  transcript: true,
  assessmentReport: {
    select: {
      overallScore: true,
      recommendation: true,
      recommendationScore: true,
      recommendationVerdict: true,
      jdFitSummary: true,
      interviewScore: true,
      interviewScoreReasoning: true,
      strengths: true,
      concerns: true,
      dimensions: true,
      questionAnswers: true,
      notableQuotes: true,
    },
  },
} as const;
