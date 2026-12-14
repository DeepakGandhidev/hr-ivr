import { Anthropic } from "@anthropic-ai/sdk";
import { ValidationError } from "@pratibha/shared";
import { AI_PROVIDERS, aiProvider, platformTarget, testAiTarget, type AiTarget } from "@pratibha/shared/ai";

export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

/** What the portal may show: never the key, only its last four characters. */
export function redactAiConfig(row: any) {
  if (!row) return null;
  return {
    provider: row.provider,
    providerLabel: aiProvider(row.provider)?.label ?? row.provider,
    model: row.model,
    keyLast4: row.keyLast4,
    enabled: row.enabled,
    lastTestAt: row.lastTestAt,
    lastTestOk: row.lastTestOk,
    lastTestMs: row.lastTestMs,
    lastError: row.lastError,
    lastFailedAt: row.lastFailedAt,
    updatedAt: row.updatedAt,
  };
}

export function publicProviders() {
  return AI_PROVIDERS.map((p) => ({ id: p.id, label: p.label, models: p.models, keyPlaceholder: p.keyPlaceholder, keysUrl: p.keysUrl }));
}

export function platformSummary() {
  const t = platformTarget("call");
  return { providerLabel: aiProvider(t.providerId)?.label ?? "Pratibha's AI", model: t.model };
}

export function checkChoice(provider: unknown, model: unknown): { provider: string; model: string } {
  const p = aiProvider(typeof provider === "string" ? provider : "");
  if (!p) throw new ValidationError("Choose a provider from the list.");
  const m = typeof model === "string" ? model.trim() : "";
  if (!MODEL_ID.test(m)) throw new ValidationError("Enter the model name exactly as your provider writes it, for example " + p.models[0]?.id + ".");
  return { provider: p.id, model: m };
}

export function targetOf(provider: string, model: string, apiKey: string): AiTarget {
  const p = aiProvider(provider)!;
  return { providerId: p.id, protocol: p.protocol, baseUrl: p.baseUrl, apiKey, model, source: "tenant" };
}

export function runTest(target: AiTarget) {
  return testAiTarget(target, Anthropic);
}

/** Slower than this before the first word and candidates hear a pause after every answer. */
export const SLOW_MS = 4000;
