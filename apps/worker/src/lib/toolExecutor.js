import { STATES, TERMINAL, TOOLS_BY_STATE, isVerified } from './states.js';
import { lookupCandidateByEmail, recordInterviewCall, updateInterviewCall } from '../db/index.js';
import { isTenantPaused } from './tenantStatus.js';
import { emailsMatch } from './emailMatch.js';
import { SUPPORTED_LANGUAGES, fillBlock, formatBandSpoken, interviewOptionsFrom, parseCtc, salaryVerdict } from '@pratibha/shared';
import { setting, settingText } from '@pratibha/shared/settings-runtime';
import { SETTINGS_BY_KEY } from '@pratibha/shared/settings-registry';

/**
 * Fill {placeholders} in an AI step instruction. Only the names in `vars` are
 * replaced (a missing value becomes empty); any other {word} an admin typed is
 * passed on as written.
 */
export function fillStep(text, vars = {}) {
  return String(text).replace(/\{(\w+)\}/g, (whole, name) =>
    Object.hasOwn(vars, name) ? String(vars[name] ?? '') : whole
  );
}

/**
 * One of the AI's step instructions (group ai_steps), as configured right now:
 * the admin panel's text, else the shipped default, with placeholders filled.
 * Read at the moment of use so a change reaches the next call without a restart.
 */
export function aiStep(key, vars) {
  const fallback = SETTINGS_BY_KEY[key]?.default;
  if (typeof fallback !== 'string') throw new Error(`Unknown AI step ${key}`);
  return fillStep(settingText(key, fallback), vars);
}

const LANGUAGE_NAMES = { en: 'English', hi: 'Hindi', hinglish: 'Hinglish' };

/** Interview languages offered on calls (ai_steps.languages), unknown codes dropped. */
export function offeredLanguages() {
  const saved = setting('ai_steps.languages');
  const codes = (Array.isArray(saved) ? saved : [])
    .map(c => String(c).trim().toLowerCase())
    .filter(c => SUPPORTED_LANGUAGES.includes(c));
  const unique = [...new Set(codes)];
  return unique.length ? unique : [...SUPPORTED_LANGUAGES];
}

/** The offered languages as she would say them: "English, Hindi, or Hinglish". */
export function languagesSpoken(codes = offeredLanguages()) {
  const names = codes.map(c => LANGUAGE_NAMES[c] ?? c);
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} or ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, or ${names.at(-1)}`;
}

/** This call's interview length in minutes: the job's, else the platform default. */
export function interviewMinutes(session) {
  return Number(session?.interviewProtocol?.durationMinutes) || setting('calls.default_duration_minutes');
}

/** Screener answers as stored on the call (I20). Field → record key. */
const DETAIL_FIELDS = {
  notice_period: 'noticePeriod',
  current_ctc: 'currentCtc',
  expected_ctc: 'expectedCtc',
  reason_for_leaving: 'reasonForLeaving',
  gap_explanation: 'gapExplanation',
  location: 'location',
  work_mode: 'workMode',
  travel: 'travel',
  reference_name: 'referenceName',
  reference_phone: 'referencePhone',
  reference_relation: 'referenceRelation',
  band_answer: 'bandAnswer',
};

function deriveCriteria(job) {
  const mustHaves = Array.isArray(job?.mustHaves) ? job.mustHaves : [];
  const goodToHaves = Array.isArray(job?.goodToHaves) ? job.goodToHaves : [];
  const mustWeight = setting('screening.must_have_weight');
  const niceWeight = setting('screening.nice_to_have_weight');
  return [
    ...mustHaves.map((text, i) => ({
      id: i + 1,
      criterion: text,
      weight: mustWeight,
      evaluation_guidance: aiStep('ai_steps.criteria.must_have_guidance')
    })),
    ...goodToHaves.map((text, i) => ({
      id: mustHaves.length + i + 1,
      criterion: text,
      weight: niceWeight,
      evaluation_guidance: aiStep('ai_steps.criteria.nice_to_have_guidance')
    }))
  ];
}

function timesSaid(n) {
  return n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;
}

function attachCandidate(session, lookup) {
    // The workspace's own AI model, if it brought one. Kept off session.tenant
    // so the sealed key never rides along wherever the tenant is logged.
    session.aiConfig = lookup.tenant?.aiConfig ?? null;
    if (lookup.tenant) delete lookup.tenant.aiConfig;
  session.candidate = lookup.candidate;
  session.job = lookup.job;
  session.tenant = lookup.tenant;
  session.latestApprovedJd = lookup.latestApprovedJd;
  session.interviewProtocol = lookup.interviewProtocol;
  session.screeningGaps = lookup.screeningGaps ?? [];
  if (lookup.promptBlocks) session.promptBlocks = lookup.promptBlocks;
  session.approved = lookup.approved;
  session.alreadyInterviewed = lookup.hasCompleted;
  session.criteria = deriveCriteria(lookup.job);
}

// The built-in wording for each escalation. The spoken line is the matching
// scripts.escalate_* setting; these stand in whenever one is empty, so an
// escalation always says something before the line drops.
const ESCALATION_LINES = {
  asked_for_human:
    "Of course, that's no problem at all. I'll pass that on to the team and someone will be in touch with you by email. Thanks very much for your time today.",
  hostile_or_distressed:
    "I think it's best we leave it there for today. I'll pass this on to the team and someone will be in touch by email. Thank you for your time.",
  line_quality:
    "I'm sorry, the line isn't clear enough for me to do this properly. Please call back on a better connection. Thanks for your patience.",
  identity_mismatch:
    "I'm sorry, I'm not able to continue with this call. I'll pass it on to the team and they'll follow up by email. Thank you.",
  not_engaging:
    "Okay, I think we'll stop here for today. Thank you for your time, and the team will be in touch by email if there's a next step. Bye!",
  other:
    "I'm sorry, I'm not able to continue with this call. I'll pass it on to the team and someone will be in touch by email. Thank you for your time."
};

const ESCALATION_SETTINGS = {
  asked_for_human: 'scripts.escalate_human',
  hostile_or_distressed: 'scripts.escalate_hostile',
  line_quality: 'scripts.escalate_line',
  identity_mismatch: 'scripts.escalate_identity',
  not_engaging: 'scripts.escalate_not_engaging',
  other: 'scripts.escalate_other',
};

/**
 * A script line in the call's language: the `_hi` or `_hinglish` version of
 * the setting on a Hindi or Hinglish call (any other Indian language counts as
 * Hinglish, as the rest of the call does), the English one otherwise or when
 * that version has been emptied.
 */
export function scriptLine(key, language, fallback) {
  const english = settingText(key, fallback);
  const lang = language === 'hi' ? 'hi' : language && language !== 'en' ? 'hinglish' : null;
  if (!lang || !SETTINGS_BY_KEY[`${key}_${lang}`]) return english;
  return settingText(`${key}_${lang}`, '').trim() || english;
}

/** What she says on an escalation of this category, as configured now, in the call's language. */
export function escalationLine(category, language = null) {
  const known = Object.hasOwn(ESCALATION_LINES, category) ? category : 'other';
  return scriptLine(ESCALATION_SETTINGS[known], language, ESCALATION_LINES[known]);
}

export const TOOL_DEFINITIONS = {
  provide_email: {
    name: 'provide_email',
    description: 'The caller has given their email address to identify themselves. Look it up against the applications on file and continue if it matches.',
    input_schema: {
      type: 'object',
      properties: {
        email: { type: 'string', description: 'Email address exactly as the caller said it' }
      },
      required: ['email']
    }
  },
  confirm_email: {
    name: 'confirm_email',
    description: 'The caller was recognised by phone number. Check the email address they just said against the one on their application before the interview begins.',
    input_schema: {
      type: 'object',
      properties: {
        email: { type: 'string', description: 'Email address exactly as the caller said it, including any "at the rate" or "dot"' }
      },
      required: ['email']
    }
  },
  select_language: {
    name: 'select_language',
    description: 'Record the language the caller wants for the interview: English, Hindi, or Hinglish.',
    input_schema: {
      type: 'object',
      properties: {
        language: { type: 'string', enum: ['en', 'hi', 'hinglish'] }
      },
      required: ['language']
    }
  },
  record_time_consent: {
    name: 'record_time_consent',
    description: 'Record whether the candidate can talk right now. Call with proceed=false if they are busy or want to call back, or with withdrawn=true if they are no longer interested in the role.',
    input_schema: {
      type: 'object',
      properties: {
        proceed: { type: 'boolean', description: 'True if now is a good time' },
        withdrawn: { type: 'boolean', description: 'True only if they say they are no longer interested' },
        reason: { type: 'string' }
      },
      required: ['proceed']
    }
  },
  record_recording_consent: {
    name: 'record_recording_consent',
    description: 'Record the candidate\'s answer on recording the call. Declining is completely fine and the conversation continues either way - never end the call over it.',
    input_schema: {
      type: 'object',
      properties: {
        granted: { type: 'boolean' }
      },
      required: ['granted']
    }
  },
  record_detail: {
    name: 'record_detail',
    description: 'Record the candidate\'s answer to one of the practical questions, in their own words. For salaries, pass the figure exactly as they said it; it is converted to an annual figure for you. Follow any instruction or say_exactly in the result.',
    input_schema: {
      type: 'object',
      properties: {
        field: { type: 'string', enum: Object.keys(DETAIL_FIELDS) },
        value: { type: 'string', description: 'What they said, in their words' }
      },
      required: ['field', 'value']
    }
  },
  finish_screening: {
    name: 'finish_screening',
    description: 'Call when you have covered the screening criteria and are ready to invite the candidate\'s own questions. List which criteria you actually reached and which you did not, with the reason.',
    input_schema: {
      type: 'object',
      properties: {
        criteria_covered: {
          type: 'array',
          description: 'Ids of criteria you asked about',
          items: { type: 'integer' }
        },
        criteria_not_covered: {
          type: 'array',
          description: 'Criteria you could not reach, each with why',
          items: {
            type: 'object',
            properties: {
              criterion_id: { type: 'integer' },
              reason: { type: 'string' }
            },
            required: ['criterion_id', 'reason']
          }
        }
      },
      required: ['criteria_covered']
    }
  },
  escalate: {
    name: 'escalate',
    description: 'Flag this call for a human on the team and end it politely. Use when the candidate asks to speak to a person, becomes hostile or distressed, or the line is too poor to continue. Also use it, with category not_engaging, when the candidate is not taking the interview seriously: if you have already steered them back to the question once and they again answer with nonsense, jokes, abuse, or talk that has nothing to do with the question, do not ask more questions - end the call. A short, nervous, weak or wrong answer is still a real answer: never end the call for that. A human will follow up by email - you must never promise a call back.',
    input_schema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['asked_for_human', 'hostile_or_distressed', 'line_quality', 'identity_mismatch', 'not_engaging', 'other']
        },
        reason: { type: 'string' }
      },
      required: ['category', 'reason']
    }
  },
  end_call: {
    name: 'end_call',
    description: 'End the call once you have closed it off. Use outcome "completed" after a normal screening.',
    input_schema: {
      type: 'object',
      properties: {
        outcome: { type: 'string', enum: ['completed', 'call_back_later'] }
      },
      required: ['outcome']
    }
  }
};

/**
 * A tool as offered to the model right now. Only the description is editable
 * (ai_steps.tool.*); the name and input schema are fixed, apart from
 * select_language's choices, which are the languages currently offered.
 */
export function toolDefinition(name) {
  const def = TOOL_DEFINITIONS[name];
  if (!def) return null;
  const description = aiStep(`ai_steps.tool.${name}`, { languages: languagesSpoken() });
  if (name !== 'select_language') return { ...def, description };
  return {
    ...def,
    description,
    input_schema: {
      ...def.input_schema,
      properties: { language: { ...def.input_schema.properties.language, enum: offeredLanguages() } }
    }
  };
}

export class ToolExecutor {
  constructor(config, logger) {
    this.config = config;
    this.logger = logger;
  }

  definitionsFor(state) {
    return (TOOLS_BY_STATE[state] ?? []).map(toolDefinition).filter(Boolean);
  }

  async execute(name, input, session) {
    if (!(TOOLS_BY_STATE[session.state] ?? []).includes(name)) {
      return { error: `${name} is not available right now.` };
    }

    switch (name) {
      case 'provide_email': return this.#provideEmail(input, session);
      case 'confirm_email': return this.#confirmEmail(input, session);
      case 'select_language': return this.#selectLanguage(input, session);
      case 'record_time_consent': return this.#timeConsent(input, session);
      case 'record_recording_consent': return this.#recordingConsent(input, session);
      case 'record_detail': return this.#recordDetail(input, session);
      case 'finish_screening': return this.#finishScreening(input, session);
      case 'escalate': return this.#escalate(input, session);
      case 'end_call': return this.#endCall(input, session);
      default: return { error: 'unknown tool' };
    }
  }

  /**
   * Identity check for a caller already recognised by phone number.
   *
   * Caller ID alone is weak: numbers get reassigned, phones get shared, and
   * spoofing an inbound CLI is not hard. Confirming the address on their
   * application before any interview question is asked closes that gap.
   *
   * Two attempts by default (calls.email_verify_attempts), because the
   * recogniser mangles spoken addresses far more often than a real candidate
   * forgets their own email. After that the call ends rather than
   * interviewing someone unverified — and it is logged, since a repeated
   * failure is exactly what an impostor looks like.
   */
  async #confirmEmail({ email }, session) {
    const onFile = session.candidate?.email;

    // Nothing to check against. Refusing here would punish the candidate for a
    // gap in our own data, so the interview proceeds and the gap is recorded.
    if (!onFile) {
      session.emailVerified = false;
      session.setState(STATES.LANGUAGE_SELECT);
      return {
        verified: null,
        instruction: aiStep('ai_steps.confirm_email.no_email_on_file', { languages: languagesSpoken() })
      };
    }

    if (emailsMatch(email, onFile)) {
      session.emailVerified = true;
      session.transcript?.record('identity.verified', { heard: email });
      session.setState(STATES.LANGUAGE_SELECT);
      // The name is released here and not before: this is the first moment the
      // caller has proved they are the person it belongs to.
      return {
        verified: true,
        candidate_name: session.candidate?.name ?? null,
        instruction: aiStep('ai_steps.confirm_email.verified', {
          name: session.candidate?.name,
          languages: languagesSpoken()
        })
      };
    }

    // The address does not belong to the candidate this phone is registered to.
    // Before treating that as a failure, check whether it belongs to a
    // different approved candidate: a number identifies a handset, not a
    // person. Borrowed phones, shared family numbers and reassigned SIMs are
    // ordinary, and someone who can produce an approved candidate's own email
    // is exactly as identified as one calling in from an unknown number — the
    // IDENTIFY path already admits them on that basis alone.
    const other = await lookupCandidateByEmail(email);

    if (other?.candidate && other.candidate.id !== session.candidate?.id && other.approved) {
      if (other.hasCompleted) {
        session.finish(TERMINAL.ALREADY_INTERVIEWED);
        return {
          verified: true,
          already_interviewed: true,
          instruction: aiStep('ai_steps.identity.already_interviewed')
        };
      }

      session.transcript?.record('identity.reassigned', {
        heard: email,
        from_candidate: session.candidate?.id ?? null,
        to_candidate: other.candidate.id
      });

      attachCandidate(session, other);
      session.recognised = true;
      session.emailVerified = true;
      await this.#ensureInterviewCall(session);
      session.setState(STATES.LANGUAGE_SELECT);

      return {
        verified: true,
        candidate_name: other.candidate.name ?? null,
        job_title: other.job?.title ?? null,
        instruction: aiStep('ai_steps.confirm_email.other_candidate', {
          name: other.candidate.name,
          job_title: other.job?.title,
          languages: languagesSpoken()
        })
      };
    }

    session.emailAttempts = (session.emailAttempts ?? 0) + 1;
    session.transcript?.record('identity.mismatch', { heard: email, attempt: session.emailAttempts });

    const allowed = setting('calls.email_verify_attempts');
    if (session.emailAttempts >= allowed) {
      session.emailVerified = false;
      session.unknownReason = {
        reasonCode: 'identity_failed',
        reason: `The number matched a candidate, but the email check failed ${timesSaid(session.emailAttempts)}`,
      };
      session.finish(TERMINAL.UNKNOWN_CALLER);
      return {
        verified: false,
        attempts_exhausted: true,
        instruction: aiStep('ai_steps.confirm_email.attempts_exhausted')
      };
    }

    return {
      verified: false,
      attempts_remaining: allowed - session.emailAttempts,
      instruction: aiStep('ai_steps.confirm_email.retry', { attempts_left: allowed - session.emailAttempts })
    };
  }

  async #provideEmail({ email }, session) {
    const lookup = await lookupCandidateByEmail(email);

    if (!lookup?.candidate) {
      session.unknownReason = {
        reasonCode: 'email_no_match',
        reason: 'No invitation on this number, and the email given matched no application',
      };
      session.finish(TERMINAL.UNKNOWN_CALLER);
      return {
        recognised: false,
        instruction: aiStep('ai_steps.provide_email.not_found')
      };
    }

    // A workspace an admin has paused takes no interviews, however the caller
    // was identified.
    if (isTenantPaused(lookup.tenant)) {
      session.unknownReason = {
        reasonCode: 'workspace_paused',
        reason: `Matched ${lookup.tenant.name}, which is paused, so the caller heard the polite refusal`,
        tenantId: lookup.tenant.id,
        candidateId: lookup.candidate.id,
      };
      session.finish(TERMINAL.UNKNOWN_CALLER);
      return {
        recognised: false,
        instruction: aiStep('ai_steps.provide_email.paused')
      };
    }

    attachCandidate(session, lookup);
    session.emailVerified = true;
    session.transcript?.record('identity.verified', { heard: email, via: 'email' });

    if (this.config?.requireShortlistApproval && !lookup.approved) {
      session.unknownReason = {
        reasonCode: 'not_approved',
        reason: `Matched ${lookup.tenant?.name ?? 'a workspace'}, but the candidate is not on an approved shortlist`,
      };
      session.finish(TERMINAL.UNKNOWN_CALLER);
      return {
        recognised: true,
        approved: false,
        instruction: aiStep('ai_steps.provide_email.not_shortlisted')
      };
    }

    if (lookup.hasCompleted) {
      session.finish(TERMINAL.ALREADY_INTERVIEWED);
      return {
        recognised: true,
        approved: true,
        already_interviewed: true,
        instruction: aiStep('ai_steps.identity.already_interviewed')
      };
    }

    await this.#ensureInterviewCall(session);
    session.setState(STATES.LANGUAGE_SELECT);
    return {
      recognised: true,
      candidate_name: lookup.candidate.name,
      job_title: lookup.job.title,
      instruction: aiStep('ai_steps.provide_email.found', {
        name: lookup.candidate.name,
        job_title: lookup.job.title,
        languages: languagesSpoken()
      })
    };
  }

  async #selectLanguage({ language }, session) {
    const offered = offeredLanguages();
    if (!offered.includes(language)) {
      return { error: `${language} is not offered. Offer only: ${languagesSpoken(offered)}.` };
    }
    session.language = language;
    session.setState(STATES.CONSENT_TIME);
    await this.#patch(session, { language });
    return {
      language,
      // The real length of this interview, not a fixed "ten to fifteen".
      instruction: aiStep('ai_steps.select_language.chosen', {
        minutes: interviewMinutes(session),
        language: LANGUAGE_NAMES[language] ?? language
      })
    };
  }

  async #timeConsent({ proceed, withdrawn, reason }, session) {
    if (withdrawn) {
      session.timeConsent = 'withdrew';
      session.finish(TERMINAL.DECLINED_CONSENT);
      await this.#patch(session, { status: 'declined_consent' });
      return { instruction: aiStep('ai_steps.time_consent.withdrawn') };
    }

    if (!proceed) {
      session.timeConsent = 'later';
      session.finish(TERMINAL.CALL_BACK_LATER);
      return {
        say_exactly:
          `No problem at all. You can call this same number back any time ${this.config.operatingHours.label}, India time. ` +
          `Thanks for your time, and we'll speak soon.`,
        ended: true,
        reason
      };
    }

    session.timeConsent = 'now';
    session.setState(STATES.CONSENT_RECORDING);
    return { instruction: aiStep('ai_steps.time_consent.proceed') };
  }

  async #recordingConsent({ granted }, session) {
    session.recordingConsent = granted ? 'granted' : 'declined';
    session.recordingStarted = Boolean(granted);
    // The clock starts when questioning does, not when the phone was answered:
    // greeting, identity and consent should not eat into the interview.
    const minutes = interviewMinutes(session);
    session.deadlineAt = Date.now() + minutes * 60_000;
    session.transcript?.record('interview.started', { durationMinutes: minutes });

    session.setState(STATES.SCREEN);

    await this.#patch(session, { recordingConsent: session.recordingConsent });

    return granted
      ? { recording: true, instruction: aiStep('ai_steps.recording_consent.granted', { minutes }) }
      : { recording: false, instruction: aiStep('ai_steps.recording_consent.declined', { minutes }) };
  }

  /**
   * I12 / I20. One screener answer onto the call record. Salaries are parsed
   * to an annual figure here, not by the model, and the mismatch policy is
   * applied here too: what she says about a band is a fixed line from the
   * block library, so she can state it but never negotiate it.
   */
  async #recordDetail({ field, value }, session) {
    const key = DETAIL_FIELDS[field];
    if (!key) return { error: `Unknown field ${field}` };
    const details = (session.practicalDetails ??= {});
    const said = String(value ?? '').trim().slice(0, 500);

    if (field === 'current_ctc' || field === 'expected_ctc') {
      details[key] = { said, annual: parseCtc(said) };
    } else {
      details[key] = said;
    }

    let result = { recorded: true, instruction: aiStep('ai_steps.record_detail.recorded') };

    if (field === 'expected_ctc') {
      const options = interviewOptionsFrom(session.interviewProtocol);
      const bandMax = session.job?.salaryMax ?? null;
      const verdict = salaryVerdict(details.expectedCtc.annual, bandMax);
      if (verdict === 'above') {
        session.salaryMismatch = true;
        details.salaryMismatch = { expectedAnnual: details.expectedCtc.annual, bandMax, action: options.mismatchAction };
        session.transcript?.record('salary.mismatch', { expected: details.expectedCtc.annual, bandMax, action: options.mismatchAction });
        const band = formatBandSpoken(session.job?.salaryMin ?? null, bandMax);
        const line = (name) => fillBlock(session.promptBlocks?.blocks?.[name] ?? '', { band });

        if (options.mismatchAction === 'check' && line('line_salary_check')) {
          result = { recorded: true, say_exactly: line('line_salary_check'), instruction: aiStep('ai_steps.record_detail.salary_check_followup') };
        } else if (options.mismatchAction === 'end' && line('line_salary_end')) {
          // Wrapped up, not cut off: the call still counts as completed, and
          // the report is written with the mismatch on it.
          session.screeningFinished = true;
          session.finish(TERMINAL.COMPLETED);
          result = { recorded: true, say_exactly: line('line_salary_end'), ended: true };
        } else {
          result = { recorded: true, instruction: aiStep('ai_steps.record_detail.salary_noted') };
        }
      }
    }

    await this.#patch(session, {
      practicalDetails: details,
      ...(session.salaryMismatch ? { salaryMismatch: true } : {}),
    });
    return result;
  }

  async #finishScreening({ criteria_covered = [], criteria_not_covered = [] }, session) {
    session.criteriaCovered = criteria_covered;
    session.criteriaNotCovered = criteria_not_covered;
    session.screeningFinished = true;
    session.setState(STATES.CANDIDATE_QA);
    const options = interviewOptionsFrom(session.interviewProtocol);
    return options.candidateQuestions
      ? { instruction: aiStep('ai_steps.finish_screening.with_questions') }
      : { instruction: aiStep('ai_steps.finish_screening.without_questions') };
  }

  async #escalate({ category, reason }, session) {
    this.logger.warn({ sessionId: session.id, category, reason }, 'Call escalated');
    session.escalation = { category, reason };
    // A candidate who would not take the interview seriously has still been
    // interviewed, as far as it went: the call ends as completed, so the
    // report is written (from the transcript, which shows why it stopped) and
    // the same number cannot simply call in again. Every other escalation is
    // a call that could not happen, and ends as escalated.
    if (category === 'not_engaging') {
      session.endedEarly = { reason: 'not_engaging', detail: reason };
      session.transcript?.record('interview.ended_early', { reason: 'not_engaging', detail: reason, questionsAsked: session.questionsAsked });
      session.finish(TERMINAL.COMPLETED);
    } else {
      session.finish(TERMINAL.ESCALATED);
    }
    return {
      say_exactly: escalationLine(category, session.language),
      ended: true
    };
  }

  async #endCall({ outcome }, session) {
    if (outcome === 'completed' && !isVerified(session, { requireApproval: this.config?.requireShortlistApproval })) {
      session.unknownReason = session.unknownReason ?? {
        reasonCode: 'not_verified',
        reason: 'The call ended before the caller was verified',
      };
      session.finish(TERMINAL.UNKNOWN_CALLER);
      return { ended: true };
    }
    session.finish(outcome ?? TERMINAL.COMPLETED);
    return { ended: true };
  }

  async #ensureInterviewCall(session) {
    if (session.interviewCallId) return;
    const call = await recordInterviewCall({
      candidateId: session.candidate.id,
      callerNumber: session.callerNumber,
      recognised: true,
      status: 'unknown_caller',
    });
    session.interviewCallId = call.id;
  }

  async #patch(session, body) {
    if (!session.interviewCallId) return;
    await updateInterviewCall(session.interviewCallId, body)
      .catch(err => this.logger.warn({ err: err.message }, 'call patch failed'));
  }
}
