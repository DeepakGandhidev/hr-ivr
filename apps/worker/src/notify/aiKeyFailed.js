import { prisma } from '@pratibha/prisma';
import { deliverEmail } from '@pratibha/shared/mailer';
import { aiErrorText, aiProvider } from '@pratibha/shared/ai';
import { teamRecipients } from './recipients.js';
import { portalUrl, productName } from './text.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export function aiKeyFailedEmail({ companyName, providerLabel, model, error }, link) {
  return {
    subject: `Your ${providerLabel} key failed, so Pratibha used its own model`,
    text: [
      `Hello ${companyName} team,`,
      '',
      `Pratibha tried to use your own AI model (${providerLabel}, ${model}) and it failed with: ${error}`,
      '',
      "Nothing was lost: Pratibha switched to its own model straight away, so the candidate's call or screening carried on as normal.",
      '',
      'Please check the key still works and has credit, then use "Test" on the AI model page:',
      link,
      '',
      `${productName()}`,
    ].join('\n'),
  };
}

/**
 * The workspace's own model failed: note it on the row, and tell the owners
 * and admins, at most once a day. Never throws - the call carries on with the
 * platform's model whatever happens here.
 */
export async function noteOwnModelFailure(tenantId, err, { db = prisma, send = deliverEmail, logger = console, now = new Date() } = {}) {
  try {
    if (!tenantId) return { notified: 0 };
    const error = aiErrorText(err);
    const row = await db.tenantAiConfig.update({
      where: { tenantId },
      data: { lastError: error, lastFailedAt: now },
      select: { provider: true, model: true, failureNotifiedAt: true, tenant: { select: { name: true, slug: true } } },
    });
    if (row.failureNotifiedAt && now.getTime() - new Date(row.failureNotifiedAt).getTime() < DAY_MS) return { notified: 0 };
    await db.tenantAiConfig.update({ where: { tenantId }, data: { failureNotifiedAt: now } });

    const recipients = await teamRecipients(db, tenantId, 'ai_key_failed');
    const { subject, text } = aiKeyFailedEmail({
      companyName: row.tenant?.name ?? 'there',
      providerLabel: aiProvider(row.provider)?.label ?? row.provider,
      model: row.model,
      error,
    }, `${portalUrl()}/${row.tenant?.slug ?? ''}/settings/ai-model`);

    let notified = 0;
    for (const user of recipients) {
      const result = await send(db, {
        kind: 'ai_key_failed', tenantId, to: user.email, subject, text,
        dedupeKey: `ai_key_failed:${tenantId}:${now.toISOString().slice(0, 10)}:${user.id}`,
      });
      if (result.ok && result.status === 'sent') notified += 1;
    }
    return { notified };
  } catch (e) {
    logger.error?.({ err: e.message, tenantId }, 'Could not record own-model failure');
    return { notified: 0, error: e.message };
  }
}
