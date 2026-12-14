import { prisma, withTenant } from '@pratibha/prisma';
import { TRIAL_LIMITS, advanceCandidateStatus } from '@pratibha/shared';
import { setting } from '@pratibha/shared/settings-runtime';
import { LlmProvider } from './provider.js';
import { getOrCreateUsageMeter, incrementScreeningUsage } from '../db/index.js';
import { isTenantPaused } from '../lib/tenantStatus.js';

const DEFAULT_PROMPT = `You are a CV screening assistant for an inbound hiring pipeline.

JOB DESCRIPTION
{{jd}}

MUST-HAVES
{{mustHaves}}

GOOD-TO-HAVES
{{goodToHaves}}

CANDIDATE CV
{{cv}}

Screen the candidate. Return strict JSON with:
- score: integer 0-100
- verdict: either "shortlist" or "archive"
- matchedMustHaves: array of strings
- gaps: array of strings
- reasonSummary: one-line reasoning

Be concise. Do not explain outside JSON.`;

function renderTemplate(template, vars) {
  if (!template) return null;
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] ?? '');
}

function safeJsonParse(text) {
  try {
    const cleaned = text.replace(/^```json\s*|\s*```$/g, '').trim();
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

function estimateCostUsd(inputTokens, outputTokens) {
  // Approximate Anthropic Haiku-like blended rate for P0 cost tracking.
  return Number((inputTokens * 0.00000025 + outputTokens * 0.00000125).toFixed(6));
}

async function withinQuota(tenantId) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    include: { plan: true },
  });
  if (!tenant) return { ok: false, reason: 'tenant_not_found' };
  // Suspension pauses screenings along with everything else.
  if (isTenantPaused(tenant)) return { ok: false, reason: 'workspace_paused' };

  // The live trial, or the workspace's own plan version, as published in the
  // admin panel; plus any screenings bought or granted on top.
  const isTrial = tenant.status === 'trial';
  const trial = isTrial
    ? await prisma.trialConfig.findFirst({ where: { status: 'published' }, orderBy: { publishedAt: 'desc' } })
    : null;
  const planLimits = isTrial ? { screenings: trial?.screenings ?? TRIAL_LIMITS.screenings } : (tenant.plan?.limits ?? {});
  const sub = await prisma.subscription.findUnique({ where: { tenantId }, select: { topUpScreenings: true } });
  const meter = await getOrCreateUsageMeter(tenantId);

  const limit = Number(planLimits.screenings ?? Infinity) + (sub?.topUpScreenings ?? 0);
  if (meter.screeningsUsed >= limit) {
    return { ok: false, reason: 'screening_quota_exceeded', limit, used: meter.screeningsUsed };
  }
  return { ok: true, limit, used: meter.screeningsUsed };
}

/**
 * Run an asynchronous CV screening for a candidate.
 *
 * Enforces the tenant's screening quota before calling the model, persists a
 * Screening row with token/cost metadata, and creates a ShortlistItem when the
 * verdict is "shortlist".
 */
export async function runScreening(candidateId, config, logger = console) {
  const candidate = await prisma.candidate.findUnique({
    where: { id: candidateId },
    include: { job: { include: { descriptions: { where: { approvedAt: { not: null } }, orderBy: { approvedAt: 'desc' }, take: 1 } } }, tenant: { include: { plan: true } } },
  });

  if (!candidate) throw new Error(`Candidate ${candidateId} not found`);
  if (!candidate.cvParsed) throw new Error(`Candidate ${candidateId} has no parsed CV`);

  const tenantId = candidate.tenantId;
  const quota = await withinQuota(tenantId);
  if (!quota.ok) {
    logger.warn({ candidateId, tenantId, reason: quota.reason }, 'Screening blocked by quota');
    return { ran: false, reason: quota.reason };
  }

  const jd = candidate.job.descriptions[0]?.bodyMd ?? candidate.job.title ?? '';
  const mustHaves = Array.isArray(candidate.job.mustHaves)
    ? candidate.job.mustHaves.join('\n')
    : String(candidate.job.mustHaves ?? '');
  const goodToHaves = Array.isArray(candidate.job.goodToHaves)
    ? candidate.job.goodToHaves.join('\n')
    : String(candidate.job.goodToHaves ?? '');
  const cv = typeof candidate.cvParsed === 'string'
    ? candidate.cvParsed
    : JSON.stringify(candidate.cvParsed, null, 2);

  const template = await prisma.promptTemplate.findFirst({
    where: { key: 'cv_screening', active: true },
    orderBy: { version: 'desc' },
  });

  const system = renderTemplate(template?.body ?? DEFAULT_PROMPT, {
    jd,
    mustHaves,
    goodToHaves,
    cv,
    candidateName: candidate.name ?? '',
    jobTitle: candidate.job.title ?? '',
  });

  const provider = new LlmProvider(config, logger);
  const tenantId = candidate.tenantId ?? candidate.job?.tenantId ?? null;
  const aiConfig = tenantId ? await prisma.tenantAiConfig.findUnique({ where: { tenantId } }).catch(() => null) : null;
  const result = await provider.complete({
    aiConfig,
    tenantId,
    system,
    messages: [{ role: 'user', content: 'Screen this candidate and return JSON only.' }],
    maxTokens: setting('ai.screening_max_tokens'),
    temperature: setting('ai.screening_temperature'),
  });

  const parsed = result.content
    .map((c) => (c.type === 'text' ? c.text : ''))
    .join('\n');

  const assessment = safeJsonParse(parsed);
  if (!assessment) {
    logger.error({ candidateId, raw: parsed }, 'Could not parse screening JSON');
    throw new Error('screening response was not valid JSON');
  }

  const inputTokens = result.usage.inputTokens;
  const outputTokens = result.usage.outputTokens;
  const costUsd = estimateCostUsd(inputTokens, outputTokens);

  const screening = await withTenant(tenantId, async (tx) => {
    const created = await tx.screening.create({
      data: {
        candidateId,
        score: Number(assessment.score ?? 0),
        matchedMustHaves: assessment.matchedMustHaves ?? [],
        gaps: assessment.gaps ?? [],
        model: result.model,
        tokensIn: inputTokens,
        tokensOut: outputTokens,
        costUsd,
        verdict: assessment.verdict === 'shortlist' ? 'shortlist' : 'archive',
        reasonSummary: assessment.reasonSummary ?? '',
        failed: false,
      },
    });

    if (created.verdict === 'shortlist') {
      let shortlist = await tx.shortlist.findFirst({ where: { jobId: candidate.jobId } });
      if (!shortlist) {
        shortlist = await tx.shortlist.create({ data: { jobId: candidate.jobId, status: 'draft' } });
      }
      await tx.shortlistItem.upsert({
        where: { shortlistId_candidateId: { shortlistId: shortlist.id, candidateId } },
        update: {},
        create: { shortlistId: shortlist.id, candidateId, addedBy: 'ai' },
      });
    }

    // Same progression as the recruiter-triggered screen in the web app, kept
    // in the shared helper so the two paths cannot drift: forward only, and a
    // manual judgement is never overwritten.
    await advanceCandidateStatus(tx, {
      tenantId,
      candidateId,
      to: 'screened',
      reason: 'CV screening completed',
    });

    if (created.verdict === 'shortlist') {
      await advanceCandidateStatus(tx, {
        tenantId,
        candidateId,
        to: 'shortlisted',
        reason: 'Screening verdict placed them on the draft shortlist',
      });
    }

    return created;
  });

  await incrementScreeningUsage(tenantId);

  return {
    ran: true,
    screening,
    verdict: assessment.verdict,
    score: assessment.score,
    costUsd,
  };
}
