import { NextRequest } from "next/server";
import { Action, ValidationError } from "@pratibha/shared";
import { openSecret, sealSecret } from "@pratibha/shared/crypto";
import { withTenantAuth } from "@/lib/authz";
import { handleApi } from "@/lib/api-errors";
import { checkChoice, platformSummary, publicProviders, redactAiConfig, runTest, targetOf } from "@/lib/ai-model-config";

export const runtime = "nodejs";

/** The workspace's own AI model, if any, and what it can choose from. */
export async function GET(_request: NextRequest, { params }: { params: { tenant: string } }) {
  return handleApi(() =>
    withTenantAuth(params.tenant, Action.settingsRead, async (ctx, tx) => {
      const row = await tx.tenantAiConfig.findUnique({ where: { tenantId: ctx.tenant.id } });
      return { config: redactAiConfig(row), providers: publicProviders(), platform: platformSummary() };
    })
  );
}

/**
 * Save the provider, model and (optionally new) key. Switching it on always
 * runs a live test first, so a workspace cannot turn on a key that does not
 * work: it would only ever reach the fallback.
 */
export async function PUT(request: NextRequest, { params }: { params: { tenant: string } }) {
  return handleApi(async () => {
    const body = await request.json().catch(() => ({}));
    const { provider, model } = checkChoice(body?.provider, body?.model);
    const newKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
    if (newKey && (newKey.length < 8 || newKey.length > 400 || /\s/.test(newKey))) {
      throw new ValidationError("That does not look like an API key. Paste the whole key, with no spaces.");
    }
    const enable = body?.enabled === true;

    // Read, then test outside any transaction (a provider can take seconds),
    // then write.
    const existing = await withTenantAuth(params.tenant, Action.settingsUpdate, (ctx, tx) =>
      tx.tenantAiConfig.findUnique({ where: { tenantId: ctx.tenant.id } })
    );
    // A saved key belongs to the provider it was saved for.
    const keepKey = !newKey && existing && existing.provider === provider;
    if (!newKey && !keepKey) throw new ValidationError("Paste the API key for this provider.");
    const apiKey = newKey || openSecret(existing!.apiKeySealed);

    const test = enable ? await runTest(targetOf(provider, model, apiKey)) : null;

    return withTenantAuth(params.tenant, Action.settingsUpdate, async (ctx, tx) => {
      const data = {
        provider,
        model,
        apiKeySealed: newKey ? sealSecret(newKey) : existing!.apiKeySealed,
        keyLast4: newKey ? newKey.slice(-4) : existing!.keyLast4,
        enabled: enable && Boolean(test?.ok),
        updatedById: ctx.user.id,
        ...(test ? { lastTestAt: new Date(), lastTestOk: test.ok, lastTestMs: test.latencyMs, lastError: test.ok ? null : test.error ?? null } : {}),
        ...(newKey || provider !== existing?.provider || model !== existing?.model ? { lastFailedAt: null, failureNotifiedAt: null } : {}),
      };
      const row = await tx.tenantAiConfig.upsert({
        where: { tenantId: ctx.tenant.id },
        create: { tenantId: ctx.tenant.id, ...data },
        update: data,
      });
      return { config: redactAiConfig(row), test };
    });
  });
}

/** Go back to Pratibha's own model and forget the key. */
export async function DELETE(_request: NextRequest, { params }: { params: { tenant: string } }) {
  return handleApi(() =>
    withTenantAuth(params.tenant, Action.settingsUpdate, async (ctx, tx) => {
      await tx.tenantAiConfig.deleteMany({ where: { tenantId: ctx.tenant.id } });
      return { config: null };
    })
  );
}
