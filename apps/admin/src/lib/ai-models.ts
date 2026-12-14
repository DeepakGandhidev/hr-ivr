import { Anthropic } from "@anthropic-ai/sdk";
import { AI_PROVIDERS, aiProvider, providerForBaseUrl, testAiTarget, type AiTarget, type AiUse } from "@pratibha/shared/ai";
import { openSecret } from "@pratibha/shared/crypto";
import { isStoredSecret } from "@pratibha/shared/settings-registry";
import { db } from "@/lib/db";
import { getSettings, runtimeSnapshots, savedSettingKeys, type SecretHint } from "@/lib/settings";

export const USES: { use: AiUse; label: string; hint: string; app: "worker" | "web" }[] = [
  { use: "call", label: "Live phone interviews", hint: "Speed matters most: it picks every next question while the candidate waits.", app: "worker" },
  { use: "analysis", label: "Interview reports", hint: "Runs after the call; a stronger, slower model is fine.", app: "worker" },
  { use: "portal", label: "Portal: CV screening and job descriptions", hint: "Also the website's live demo.", app: "web" },
];

const MODEL_KEY: Record<AiUse, string> = { call: "ai.call_model", analysis: "ai.analysis_model", portal: "ai.portal_model" };

export interface KeyStatus {
  providerId: string;
  saved: SecretHint;
  /** The original single key (Integrations), when it belongs to this provider. */
  legacy: SecretHint | null;
}

/** Everything the AI models page shows. */
export async function aiModelsView() {
  const [values, saved, runtime] = await Promise.all([getSettings(), savedSettingKeys(), runtimeSnapshots()]);
  const reported = (key: string, app: "worker" | "web") => runtime[app]?.values[key]?.value;
  const effective = (key: string, app: "worker" | "web") => (saved.has(key) ? values[key] : reported(key, app) ?? values[key]);

  const legacyUrl = String(effective("integrations.anthropic_base_url", "worker") ?? "");
  const legacyKey = (effective("integrations.anthropic_api_key", "worker") ?? { set: false }) as SecretHint;
  const legacyProvider = providerForBaseUrl(legacyUrl);

  const uses = USES.map((u) => ({
    ...u,
    provider: String(effective(`ai.${u.use}_provider`, u.app) ?? ""),
    model: String(effective(MODEL_KEY[u.use], u.app) ?? ""),
  }));

  const keys: KeyStatus[] = AI_PROVIDERS.map((p) => ({
    providerId: p.id,
    saved: (values[`integrations.ai_key_${p.id}`] ?? { set: false }) as SecretHint,
    legacy: legacyProvider?.id === p.id && legacyKey.set ? legacyKey : null,
  }));

  const tenants = await db.tenantAiConfig.findMany({
    orderBy: { updatedAt: "desc" },
    include: { tenant: { select: { id: true, name: true, slug: true } } },
  });

  return {
    uses,
    keys,
    legacy: { providerLabel: legacyProvider?.label ?? (legacyUrl || "Claude (Anthropic)"), url: legacyUrl, key: legacyKey },
    providers: AI_PROVIDERS.map((p) => ({ id: p.id, label: p.label, models: p.models, keyPlaceholder: p.keyPlaceholder, keysUrl: p.keysUrl, protocol: p.protocol })),
    tenants: tenants.map((t) => ({
      tenantId: t.tenantId,
      name: t.tenant.name,
      slug: t.tenant.slug,
      provider: aiProvider(t.provider)?.label ?? t.provider,
      model: t.model,
      enabled: t.enabled,
      keyLast4: t.keyLast4,
      lastTestAt: t.lastTestAt?.toISOString() ?? null,
      lastTestOk: t.lastTestOk,
      lastTestMs: t.lastTestMs,
      lastError: t.lastError,
      lastFailedAt: t.lastFailedAt?.toISOString() ?? null,
      updatedAt: t.updatedAt.toISOString(),
    })),
  };
}

/**
 * The key the admin server can test with: one saved on this page, or the
 * original Integrations key when it was saved in the panel too. A key that
 * only lives in the worker's .env cannot be read from here.
 */
export async function savedKeyFor(providerId: string): Promise<string> {
  const rows = await db.platformSetting.findMany({
    where: { key: { in: [`integrations.ai_key_${providerId}`, "integrations.anthropic_api_key", "integrations.anthropic_base_url"] } },
  });
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const open = (v: unknown) => {
    if (!isStoredSecret(v)) return "";
    try { return openSecret(v.sealed); } catch { return ""; }
  };
  const own = open(byKey.get(`integrations.ai_key_${providerId}`));
  if (own) return own;
  const url = (byKey.get("integrations.anthropic_base_url") as string | undefined) ?? process.env.ANTHROPIC_BASE_URL ?? "";
  if (providerForBaseUrl(url)?.id !== providerId) return "";
  return open(byKey.get("integrations.anthropic_api_key")) || (process.env.ANTHROPIC_API_KEY ?? "");
}

export function targetFor(providerId: string, model: string, apiKey: string): AiTarget | null {
  const p = aiProvider(providerId);
  if (!p) return null;
  return { providerId: p.id, protocol: p.protocol, baseUrl: p.baseUrl, apiKey, model, source: "platform" };
}

export function runTest(target: AiTarget) {
  return testAiTarget(target, Anthropic);
}
