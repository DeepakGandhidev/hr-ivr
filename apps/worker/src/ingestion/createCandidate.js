import { prisma } from '@pratibha/prisma';
import { normalizePhoneE164, parseCvText, parseCvAttachment } from './parser.js';
import { stripUnstorable } from './extractText.js';
import { keepableDocuments, storeCandidateFiles, MAX_FILES } from './fileStore.js';

/**
 * The documents to keep from this arrival: every PDF / Word attachment of an
 * email (the CV marked), or the one uploaded CV. Returns [] when there are none.
 */
function documentsOf(payload) {
  const { attachments, cvBuffer, cvFilename } = payload;
  if (Array.isArray(attachments) && attachments.length > 0) {
    return keepableDocuments(attachments).map((a) => ({ ...a, isCv: Boolean(cvBuffer) && a.content === cvBuffer }));
  }
  if (cvBuffer) return [{ content: cvBuffer, filename: cvFilename, isCv: true }];
  return [];
}

/** Earlier files first, then this arrival's, without repeating a key; at most MAX_FILES * 2 kept. */
function mergeFiles(earlier, added) {
  const list = [...(Array.isArray(earlier) ? earlier : []), ...added];
  const seen = new Set();
  return list.filter((f) => f?.key && !seen.has(f.key) && seen.add(f.key)).slice(-MAX_FILES * 2);
}

/**
 * Build the text we fall back to when a message has no readable attachment.
 * A large share of applications to an HR inbox put the whole pitch in the body
 * and attach nothing, or attach a scan we cannot read.
 */
function bodyContext(payload) {
  return [payload.subject, payload.fromName, payload.emailBody].filter(Boolean).join('\n');
}

/**
 * Header-derived values reach the database without passing through the CV text
 * parser, so they are sanitised separately. A NUL byte in a malformed Subject
 * would fail the insert exactly as one in a PDF does.
 */
function clean(value) {
  if (value === null || value === undefined) return value;
  const out = stripUnstorable(value).trim();
  return out.length > 0 ? out : null;
}

/**
 * Create (or update) a Candidate from an ingested CV, whatever brought it in.
 *
 * Dedupe runs in two stages, because the two cases mean different things:
 *   - same Message-ID  -> we already ingested this exact mail (a re-poll,
 *     a retried webhook). Nothing new to say; return what exists.
 *   - same phone/email -> a different mail from the same person, e.g. they
 *     re-applied with an updated CV. Merge into the existing row.
 *
 * `client` exists because there are two callers with incompatible database
 * access. The poller runs outside any request and uses the module client; the
 * web app must write through the caller's tenant transaction, or row-level
 * security scopes the write to no tenant and it silently affects nothing.
 * Everything else — parsing, dedupe, the merge rules — has to stay identical
 * between the two, which is why they share this function rather than each
 * growing their own copy.
 *
 * @param {string} tenantId
 * @param {object} payload
 * @param {{client?: object}} [options]
 */
export async function upsertCandidate(tenantId, payload, options = {}) {
  const db = options.client ?? prisma;

  const {
    jobId,
    cvBuffer,
    cvFilename = '',
    cvFileRef,
    sourceEmailMsgId,
    routedBy = null,
    routingConfidence = null,
    /** How this CV arrived: 'email' (polled or forwarded), 'upload', 'manual'. */
    intake = 'email',
    /** User id when a person added this by hand; null for machine ingestion. */
    intakeBy = null,
  } = payload;

  if (!jobId) throw new Error('upsertCandidate requires a jobId');

  // Idempotency first: re-polling a mailbox must not create duplicate rows.
  if (sourceEmailMsgId) {
    const seen = await db.candidate.findUnique({ where: { sourceEmailMsgId } });
    if (seen) return { candidate: seen, created: false, deduped: true };
  }

  // The documents themselves, kept so a recruiter can open them from the
  // candidate page (not only the text Pratibha read out of the CV).
  const files = options.storeFiles === false ? [] : await storeCandidateFiles(tenantId, documentsOf(payload));
  const storedCvRef = cvFileRef ?? files.find((f) => f.isCv)?.key ?? null;

  const fallback = bodyContext(payload);

  let parsed;
  let extraction = null;
  if (cvBuffer) {
    const result = await parseCvAttachment(cvBuffer, cvFilename, fallback);
    parsed = result.parsed;
    extraction = result.extraction;
  } else if (payload.parsed) {
    parsed = payload.parsed;
  } else {
    parsed = { ...parseCvText(fallback), source: 'email_body' };
  }

  // The From header is more reliable than anything scraped out of a CV body,
  // so it wins when both are present.
  const email = clean(payload.from ?? parsed.email);
  const phoneE164 = normalizePhoneE164(parsed.phone) ?? null;
  // PL90: the CV text first, the sender's display name second, the subject
  // line last, recording which one won. A CV that could not be read falls
  // back to the mail text, whose first line is usually the subject, so a name
  // found there is not treated as coming from the CV.
  const typedByPerson = Boolean(payload.parsed) && !cvBuffer;
  const cvName = typedByPerson ? null : extraction?.ok ? clean(parsed.name) : null;
  const senderName = clean(payload.fromName && !payload.fromName.includes('@') ? payload.fromName : null);
  const subjectName = clean(payload.subject);
  let name;
  let nameSource;
  if (typedByPerson) {
    name = clean(parsed.name);
    nameSource = null;
  } else if (cvName) {
    name = cvName;
    nameSource = 'cv';
  } else if (senderName) {
    name = senderName;
    nameSource = 'sender';
  } else if (subjectName) {
    name = subjectName;
    nameSource = 'subject';
  } else {
    name = null;
    nameSource = null;
  }

  // "Parsed" means we got something a recruiter or the interviewer can use.
  // An unreadable scan with no body text is a failure worth surfacing, not a
  // blank candidate row that looks successfully ingested.
  const parseFailed = !name && !email && !phoneE164;

  const cvParsed = {
    ...parsed,
    ...(extraction && {
      extraction: {
        kind: extraction.kind,
        ok: extraction.ok,
        pages: extraction.pages,
        needsOcr: extraction.needsOcr,
        reason: extraction.reason,
        filename: cvFilename || null,
      },
    }),
    ...(payload.subject && { emailSubject: clean(payload.subject) }),
    ...(files.length > 0 && { files }),
    // Provenance travels with the parsed blob so a recruiter looking at a row
    // can tell a hand-added candidate from one the mailbox found.
    intake: { via: intake, by: intakeBy, at: new Date().toISOString() },
  };

  const existing = await db.candidate.findFirst({
    where: {
      tenantId,
      jobId,
      OR: [
        ...(phoneE164 ? [{ phoneE164 }] : []),
        ...(email ? [{ email }] : []),
      ],
    },
  });

  if (existing) {
    const candidate = await db.candidate.update({
      where: { id: existing.id },
      data: {
        // A re-application replaces what was read, but keeps the files the
        // earlier mail brought: the old certificate is still that person's.
        cvParsed: (() => {
          const kept = mergeFiles(existing.cvParsed?.files, files);
          return kept.length > 0 ? { ...cvParsed, files: kept } : cvParsed;
        })(),
        parseFailed,
        noPhone: !phoneE164 && !existing.phoneE164,
        ...(storedCvRef && { cvFileRef: storedCvRef }),
        // sourceEmailMsgId is globally unique, so it is only claimed when the
        // existing row has none — overwriting would collide with the row that
        // already owns the other id.
        ...(sourceEmailMsgId && !existing.sourceEmailMsgId && { sourceEmailMsgId }),
        ...(name && !existing.name && { name, nameSource }),
        ...(phoneE164 && !existing.phoneE164 && { phoneE164 }),
        ...(email && !existing.email && { email }),
      },
    });
    return { candidate, created: false, deduped: false };
  }

  // Auto mode (PL10): a matched arrival joins the screening queue at once; in
  // manual mode it waits as "Awaiting screen" for a person to ask.
  const tenant = db.tenant ? await db.tenant.findUnique({ where: { id: tenantId }, select: { screeningMode: true } }) : null;
  const queue = tenant?.screeningMode === 'auto' && routedBy !== 'fallback' && !parseFailed;

  const candidate = await db.candidate.create({
    data: {
      tenantId,
      jobId,
      name,
      nameSource,
      screeningQueuedAt: queue ? new Date() : null,
      email,
      phoneE164,
      cvFileRef: storedCvRef,
      cvParsed,
      routedBy,
      routingConfidence,
      sourceEmailMsgId: sourceEmailMsgId ?? null,
      parseFailed,
      noPhone: !phoneE164,
    },
  });
  return { candidate, created: true, deduped: false };
}

/**
 * Email ingestion entry point. Returns the Candidate row itself, which is what
 * the poller and the forward webhook have always consumed.
 */
export async function createCandidateFromEmail(tenantId, payload) {
  const { candidate } = await upsertCandidate(tenantId, { ...payload, intake: 'email' });
  return candidate;
}
