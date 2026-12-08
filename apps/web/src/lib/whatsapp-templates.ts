import { submitUtilityTemplate, templateFor, templateStatus, whatsappConfig } from "@pratibha/shared/whatsapp";
import { WHATSAPP_KINDS_BY_KEY } from "@pratibha/shared/whatsapp-kinds";

/**
 * Whether a utility kind's template is approved and can be sent, submitting
 * it to Meta the first time Meta has never heard of it. Same idea as the demo
 * code (lib/demo-otp.ts), for templates with Pratibha's own wording.
 *
 * Remembered per template for an hour once approved and for two minutes
 * otherwise, so a busy page does not ask Meta on every send; a submission is
 * tried at most once an hour per template.
 */

export type TemplateReadiness = "approved" | "waiting" | "rejected" | "unknown" | "not_configured";

const cache = new Map<string, { state: TemplateReadiness; until: number }>();
const submittedAt = new Map<string, number>();

export async function utilityTemplateReady(kind: string, examples: string[]): Promise<TemplateReadiness> {
  const config = whatsappConfig();
  if (!config) return "not_configured";
  const def = WHATSAPP_KINDS_BY_KEY[kind];
  if (!def) return "unknown";
  // Without a business account id there is nothing to ask; try sending.
  if (!config.wabaId) return "approved";

  const { name, language } = templateFor(kind);
  const key = `${config.wabaId}:${name}:${language}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.state;

  const status = await templateStatus(config, name, language);
  if (!status.ok) {
    console.error(`[whatsapp] could not ask Meta about ${name}: ${status.error}`);
    return "unknown";
  }

  if (status.data === null && now - (submittedAt.get(key) ?? 0) > 3_600_000) {
    submittedAt.set(key, now);
    const made = await submitUtilityTemplate(config, name, language, def.body, examples);
    console.log(made.ok ? `[whatsapp] submitted ${name} to Meta for approval` : `[whatsapp] Meta did not take ${name}: ${made.error}`);
  }

  const state: TemplateReadiness =
    status.data === "APPROVED" ? "approved" : status.data === "REJECTED" || status.data === "DISABLED" ? "rejected" : "waiting";
  cache.set(key, { state, until: now + (state === "approved" ? 3_600_000 : 120_000) });
  return state;
}
