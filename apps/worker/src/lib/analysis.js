import { prisma } from '@pratibha/prisma';
import { setting } from '@pratibha/shared/settings-runtime';
import { samplingFor, thinkingFor } from './sampling.js';
import { createAssessmentReport } from '../db/index.js';
import { cvList } from './cv.js';
import { formatBandSpoken, formatRupeesSpoken } from '@pratibha/shared';
import { liveAnthropicClient, aiClient, aiTargetFor } from './anthropicClient.js';
import { requestExtras } from '@pratibha/shared/ai';
import { noteOwnModelFailure } from '../notify/aiKeyFailed.js';

const INTERNAL_RECOMMENDATIONS = ['pursue', 'hold', 'do_not_pursue'];

const DEFAULT_SYSTEM = `You are assessing a completed first-round screening call for {{tenantName}}.
You are given the job, its must-haves and good-to-haves, the candidate's CV summary, and the full transcript.

Score each criterion from 1 to 5 on the evidence in the transcript.

RULES
- Every score must quote the candidate verbatim from the transcript as its evidence. Copy the words exactly as they appear - do not paraphrase, tidy, or join separate remarks together.
- If a criterion was never reached, or the candidate said nothing that bears on it, do not score it. Report it under not_assessed instead. A guessed score is worse than an absent one.
- Judge only skills, experience and demonstrated work. Never take account of the candidate's name, gender, age, marital status, religion, caste, region of origin, or which institution they attended. Institutional prestige is not evidence of anything.
- Note where demonstrated depth does not match what the CV claims, in either direction.
- You are making a recommendation for a human to act on. You are not deciding anything, and you cannot reject anyone.`;

const SCHEMA = {
  name: 'submit_assessment',
  description: 'File the assessment of this screening call.',
  input_schema: {
    type: 'object',
    properties: {
      scores: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            criterion_id: { type: 'integer' },
            score: { type: 'integer', minimum: 1, maximum: 5 },
            evidence_quote: { type: 'string', description: 'Verbatim from the candidate in the transcript' },
            reasoning: { type: 'string' }
          },
          required: ['criterion_id', 'score', 'evidence_quote', 'reasoning']
        }
      },
      not_assessed: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            criterion_id: { type: 'integer' },
            reason: { type: 'string' }
          },
          required: ['criterion_id', 'reason']
        }
      },
      strengths: { type: 'array', items: { type: 'string' } },
      gaps: { type: 'array', items: { type: 'string' } },
      credibility_notes: { type: 'string', description: 'Does demonstrated depth match the CV claims' },
      flags: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['cv_inconsistency', 'notice_period', 'compensation', 'communication', 'other'] },
            detail: { type: 'string' }
          },
          required: ['type', 'detail']
        }
      },
      recommendation: { type: 'string', enum: INTERNAL_RECOMMENDATIONS },
      recommendation_reasoning: { type: 'string' },

      // The two scores are separate and may disagree: the first judges the
      // conversation, the second the whole picture. Asked for explicitly rather
      // than derived, because "interviewed well but does not fit the role" is
      // precisely the case a single averaged number destroys.
      interview_score: {
        type: 'number', minimum: 0, maximum: 10,
        description: 'How the interview itself went, 0-10. Judges the answers given, not CV fit.'
      },
      interview_score_reasoning: {
        type: 'string',
        description: 'Why that interview score, referring to what the candidate actually said.'
      },
      jd_fit_summary: {
        type: 'string',
        description: "How this candidate meets THIS role's stated requirements, one by one, on evidence."
      },
      recommendation_score: {
        type: 'number', minimum: 0, maximum: 10,
        description: 'Overall verdict across JD requirements, CV screening and interview, 0-10.'
      },
      recommendation_verdict: {
        type: 'string',
        description: 'A short, direct verdict consistent with recommendation_score.'
      },
      requirement_fit: {
        type: 'array',
        description:
          'One entry per requirement listed under SCREENING CRITERIA, using its id: whether the candidate ' +
          'meets it on the evidence of the CV and the call, and one sentence of that evidence.',
        items: {
          type: 'object',
          properties: {
            criterion_id: { type: 'integer' },
            status: { type: 'string', enum: ['met', 'partly', 'not_met'] },
            evidence: { type: 'string', description: 'One sentence, from the CV or what the candidate said.' }
          },
          required: ['criterion_id', 'status', 'evidence']
        }
      }
    },
    required: [
      'scores', 'recommendation', 'recommendation_reasoning', 'strengths', 'gaps',
      'interview_score', 'interview_score_reasoning', 'jd_fit_summary',
      'recommendation_score', 'recommendation_verdict'
    ]
  }
};

const normalise = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const FIT_STATUSES = ['met', 'partly', 'not_met'];

/**
 * Fit, requirement by requirement, checked against the job's own criteria.
 *
 * The requirement text comes from the job, not the model, so a report can only
 * ever list requirements the role actually has. Entries for unknown ids, with
 * an unknown status or with no evidence are dropped rather than shown. Older
 * model output without the field yields an empty list, and the report falls
 * back to jd_fit_summary.
 */
export function requirementFit(input, criteria) {
  if (!Array.isArray(input)) return [];
  const byId = new Map((criteria ?? []).map(c => [c.id, c]));
  const seen = new Set();
  const out = [];
  const maxChars = setting('report.evidence_chars');
  // Criteria carry a weight, not a kind; must-haves are the ones weighted as
  // such, whatever the must-have weight is currently set to.
  const mustWeight = setting('screening.must_have_weight');

  for (const row of input) {
    const criterion = byId.get(row?.criterion_id);
    if (!criterion || seen.has(criterion.id)) continue;
    if (!FIT_STATUSES.includes(row.status)) continue;
    const evidence = String(row.evidence ?? '').replace(/\s+/g, ' ').trim();
    if (!evidence) continue;

    seen.add(criterion.id);
    out.push({
      criterionId: criterion.id,
      requirement: criterion.criterion,
      kind: criterion.weight >= mustWeight ? 'must' : 'good',
      status: row.status,
      evidence: evidence.length > maxChars ? `${evidence.slice(0, maxChars - 3)}…` : evidence,
    });
  }

  return out.sort((a, b) => a.criterionId - b.criterionId);
}

/** A score the model may have omitted, fumbled or put out of range. */
function clampScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Number(Math.min(10, Math.max(0, n)).toFixed(1));
}

/**
 * Question-and-answer pairs, read off the transcript.
 *
 * Derived rather than generated. The conversation is already recorded, so
 * asking the model to reproduce it would risk questions she never asked
 * appearing in the report as though she had - in the one section a hiring
 * manager reads precisely to check what was really said.
 *
 * A "question" is a Pratibha turn; the answer is the candidate turn that
 * followed it. Turns she takes without a reply (the greeting, the closing) have
 * no answer and are dropped: they are in the transcript, and section 2 is for
 * the questions.
 */
export function pairQuestionsAndAnswers(turns) {
  const pairs = [];

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    if (turn.speaker !== 'pratibha') continue;

    const answer = turns[i + 1];
    if (!answer || answer.speaker !== 'candidate') continue;

    pairs.push({
      question: turn.text,
      answer: answer.text,
      atMs: turn.atMs ?? 0,
    });
  }

  return pairs;
}

export class PostCallAnalyst {
  constructor(config, logger, deps = {}) {
    this.config = config;
    this.logger = logger;
    this.getTemplate = deps.getTemplate ?? (() => prisma.promptTemplate.findFirst({
      where: { key: 'report_generation', active: true },
      orderBy: { version: 'desc' },
    }));
    this.saveReport = deps.saveReport ?? createAssessmentReport;
    this.liveClient = liveAnthropicClient(config);
    this.clientOverride = null;
  }

  /** Rebuilt when the key or endpoint changes; tests may replace it. */
  get anthropic() {
    return this.clientOverride ?? this.liveClient();
  }

  set anthropic(client) {
    this.clientOverride = client;
  }

  async analyse(session) {
    const lines = (session.transcript?.entries ?? [])
      .filter(e => e.kind === 'caller' || e.kind === 'pratibha')
      .map(e => `${e.kind === 'caller' ? 'CANDIDATE' : 'PRATIBHA'}: ${e.text}`);

    if (!lines.length) return null;
    const transcript = lines.join('\n');

    const template = await this.getTemplate();

    const system = (template?.body ?? DEFAULT_SYSTEM)
      .replace(/\{\{tenantName\}\}/g, session.tenant?.name ?? 'the hiring team')
      .replace(/\{\{jobTitle\}\}/g, session.job?.title ?? '');

    const request = (client, target, extras) => client.messages.create({
      model: target.model,
      max_tokens: setting('ai.analysis_max_tokens'),
      ...extras,
      system,
      tools: [SCHEMA],
      tool_choice: { type: 'tool', name: 'submit_assessment' },
      messages: [{
        role: 'user',
        content: `ROLE: ${session.job?.title ?? ''}\n` +
          `JOB DESCRIPTION\n${session.latestApprovedJd?.bodyMd ?? session.job?.title ?? ''}\n\n` +
          `SCREENING CRITERIA\n${session.criteria.map(c => `[id ${c.id}] ${c.criterion} (weight ${c.weight}/${setting('screening.must_have_weight')}). ${c.evaluation_guidance ?? ''}`).join('\n')}\n\n` +
          `CANDIDATE CV SUMMARY\n${this.#cvSummary(session.candidate)}\n\n` +
          `TRANSCRIPT\n${transcript}`
      }]
    });

    let response;
    if (this.clientOverride) {
      const model = this.config.anthropic.analysisModel;
      response = await request(this.clientOverride, { model }, {
        ...samplingFor(model, setting('ai.analysis_temperature')), ...thinkingFor(model),
      });
    } else {
      const target = aiTargetFor(session, 'analysis');
      if (!target.model) target.model = this.config.anthropic.analysisModel;
      try {
        response = await request(aiClient(this.config, target), target, requestExtras(target, setting('ai.analysis_temperature')));
      } catch (err) {
        if (target.source !== 'tenant') throw err;
        // The workspace's own key failed: the report still gets written.
        session.aiOwnFailed = true;
        this.logger.warn({ sessionId: session.id, err: err.message }, 'Own AI model failed on the report; using the platform model');
        void noteOwnModelFailure(session.tenant?.id, err, { logger: this.logger });
        const platform = aiTargetFor(null, 'analysis');
        if (!platform.model) platform.model = this.config.anthropic.analysisModel;
        response = await request(aiClient(this.config, platform), platform, requestExtras(platform, setting('ai.analysis_temperature')));
      }
    }

    const block = response.content.find(c => c.type === 'tool_use');
    if (!block) {
      this.logger.error({ sessionId: session.id }, 'Analysis returned no assessment');
      return null;
    }

    const assessment = this.#validate(block.input, session, transcript);

    if (session.interviewCallId) {
      const overallScore = assessment.scores.length
        ? Number((assessment.scores.reduce((a, s) => a + s.score, 0) / assessment.scores.length).toFixed(2))
        : 0;

      // Question-and-answer pairs come from the transcript that was actually
      // recorded, not from the model. The conversation is already on record, and
      // asking for it back invites questions she never asked.
      const questionAnswers = pairQuestionsAndAnswers(session.transcript?.turns?.() ?? []);

      await this.saveReport({
        interviewCallId: session.interviewCallId,
        overallScore,
        recommendation: mapRecommendation(assessment.recommendation),
        dimensions: {
          scores: assessment.scores,
          notAssessed: assessment.not_assessed,
          recommendationReasoning: assessment.recommendation_reasoning,
          credibilityNotes: assessment.credibility_notes,
          flags: assessment.flags,
          // Per-requirement fit (J62). Kept in dimensions, so no schema change;
          // jdFitSummary below stays as the fallback for reports without it.
          requirementFit: assessment.requirement_fit,
          // I20: screener answers, as recorded during the call.
          ...(session.practicalDetails ? { practicalDetails: session.practicalDetails } : {}),
          ...(session.salaryMismatch ? { salaryMismatch: true } : {}),
        },
        strengths: assessment.strengths,
        // I21: an expectation above the band is always a concern, whatever
        // the model wrote, so it can never be missing from the report.
        concerns: [...salaryConcern(session), ...(assessment.gaps ?? [])],
        notableQuotes: {},

        // Falls back to the criterion mean when the model omits the score - but
        // only when there were scores. With every criterion dropped by the
        // evidence check the mean is 0, and publishing 0.0 asserts the worst
        // possible interview when the truth is that nothing could be assessed.
        // Null renders as "not recorded", which is what actually happened.
        interviewScore:
          clampScore(assessment.interview_score) ?? (assessment.scores.length ? overallScore : null),
        interviewScoreReasoning: assessment.interview_score_reasoning ?? null,
        jdFitSummary: assessment.jd_fit_summary ?? null,
        // No fallback: an invented overall verdict is worse than an absent one,
        // and the page says so rather than showing a number nothing produced.
        recommendationScore: clampScore(assessment.recommendation_score),
        recommendationVerdict: assessment.recommendation_verdict ?? null,
        questionAnswers,
      }).catch(err => this.logger.error({ err: err.message }, 'Assessment report save failed'));
    }

    return assessment;
  }

  #cvSummary(candidate) {
    if (!candidate) return '';
    const cv = candidate.cvParsed ?? {};
    const parts = [
      candidate.name ? `Name: ${candidate.name}` : '',
      cv.experience ? `Experience: ${cv.experience}` : '',
      cvList(cv.skills).length ? `Skills: ${cvList(cv.skills).join(', ')}` : '',
      cvList(cv.education).length ? `Education: ${cvList(cv.education).join('; ')}` : '',
      cvList(cv.employers).length ? `Employers: ${cvList(cv.employers).join(', ')}` : '',
      cv.rawPreview ? `Preview: ${cv.rawPreview.slice(0, 500)}` : '',
    ];
    return parts.filter(Boolean).join('\n') || JSON.stringify(candidate.cvParsed ?? {});
  }

  #validate(input, session, transcript) {
    const validIds = new Set(session.criteria.map(c => c.id));
    const haystack = normalise(transcript);

    const scores = [];
    const rejected = [];

    for (const score of input.scores ?? []) {
      const quote = normalise(score.evidence_quote);

      if (!validIds.has(score.criterion_id)) {
        rejected.push({ ...score, dropped_because: 'criterion is not on this job' });
      } else if (!quote || quote.length < 8) {
        rejected.push({ ...score, dropped_because: 'evidence quote missing or too short to verify' });
      } else if (!haystack.includes(quote)) {
        rejected.push({ ...score, dropped_because: 'evidence quote does not appear in the transcript' });
      } else if (!Number.isInteger(score.score) || score.score < 1 || score.score > 5) {
        rejected.push({ ...score, dropped_because: 'score outside 1-5' });
      } else {
        scores.push(score);
      }
    }

    if (rejected.length) {
      this.logger.warn({ sessionId: session.id, rejected }, 'Dropped scores that failed evidence checks');
    }

    const notAssessed = [
      ...(input.not_assessed ?? []).filter(n => validIds.has(n.criterion_id)),
      ...rejected.map(r => ({
        criterion_id: r.criterion_id,
        reason: `Not scored: ${r.dropped_because}.`
      })).filter(n => validIds.has(n.criterion_id))
    ];

    const recommendation = INTERNAL_RECOMMENDATIONS.includes(input.recommendation) ? input.recommendation : 'hold';

    return {
      scores,
      not_assessed: notAssessed,
      strengths: input.strengths ?? [],
      gaps: input.gaps ?? [],
      credibility_notes: input.credibility_notes ?? '',
      flags: input.flags ?? [],
      recommendation,
      recommendation_reasoning: input.recommendation_reasoning ?? '',

      // The report's four sections. These have to be listed here: this function
      // returns a fresh whitelisted object rather than a copy of the input, so
      // a field the model produced but this list omits is silently discarded -
      // which is exactly what happened to all five on the first live call after
      // they were added.
      interview_score: clampScore(input.interview_score),
      interview_score_reasoning: input.interview_score_reasoning ?? null,
      jd_fit_summary: input.jd_fit_summary ?? null,
      recommendation_score: clampScore(input.recommendation_score),
      recommendation_verdict: input.recommendation_verdict ?? null,
      requirement_fit: requirementFit(input.requirement_fit, session.criteria),

      dropped_scores: rejected.length
    };
  }
}

/** I21: the mismatch concern, worded from the recorded numbers. */
export function salaryConcern(session) {
  const m = session?.practicalDetails?.salaryMismatch;
  if (!session?.salaryMismatch || !m) return [];
  const expected = m.expectedAnnual ? formatRupeesSpoken(m.expectedAnnual) : 'their stated figure';
  const band = formatBandSpoken(session.job?.salaryMin ?? null, m.bandMax);
  const outcome = { note: 'Noted without raising it on the call.', check: 'They were told the band and asked whether they could work within it.', end: 'The interview was wrapped up early because of it.' }[m.action] ?? '';
  return [`Salary mismatch: expects about ${expected} a year, above the role's band of ${band}. ${outcome}`.trim()];
}

function mapRecommendation(internal) {
  switch (internal) {
    case 'pursue': return 'yes';
    case 'do_not_pursue': return 'no';
    case 'hold':
    default: return 'maybe';
  }
}
