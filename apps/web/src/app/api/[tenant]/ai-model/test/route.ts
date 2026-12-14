import { NextRequest } from "next/server";
import { Action, ValidationError } from "@pratibha/shared";
import { openSecret } from "@pratibha/shared/crypto";
import { withTenantAuth } from "@/lib/authz";
import { handleApi } from "@/lib/api-errors";
import { checkChoice, redactAiConfig, runTest, targetOf } from "@/lib/ai-model-config";

export const runtime = "nodejs";

/** One live request to the provider, with the key typed in or the one saved. Nothing is switched on. */
export async function POST(request: NextRequest, { params }: { params: { tenant: string } }) {
  return handleApi(async () => {
    const body = await request.json().catch(() => ({}));
    const { provider, model } = checkChoice(body?.provider, body?.model);
    const typed = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";

    const existing = await withTenantAuth(params.tenant, Action.settingsUpdate, (ctx, tx) =>
      tx.tenantAiConfig.findUnique({ where: { tenantId: ctx.tenant.id } })
    );
    const savedFits = existing && existing.provider === provider;
    if (!typed && !savedFits) throw new ValidationError("Paste the API key for this provider first.");
    const apiKey = typed || openSecret(existing!.apiKeySealed);

    const test = await runTest(targetOf(provider, model, apiKey));
    let config = redactAiConfig(existing);
    // Recorded only when it tested exactly what is saved.
    if (existing && savedFits && !typed && existing.model === model) {
      config = await withTenantAuth(params.tenant, Action.settingsUpdate, async (ctx, tx) =>
        redactAiConfig(await tx.tenantAiConfig.update({
          where: { tenantId: ctx.tenant.id },
          data: { lastTestAt: new Date(), lastTestOk: test.ok, lastTestMs: test.latencyMs, lastError: test.ok ? null : test.error ?? null },
        }))
      );
    }
    return { test, config };
  });
}
