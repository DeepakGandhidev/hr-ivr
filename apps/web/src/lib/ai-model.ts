import { Anthropic } from "@anthropic-ai/sdk";
import { adminPrisma } from "@pratibha/prisma";
import { wantsNotification } from "@pratibha/shared";
import {
  aiErrorText,
  aiProvider,
  clientCache,
  platformTarget,
  requestExtras,
  tenantTarget,
  type AiTarget,
  type AiUse,
} from "@pratibha/shared/ai";
import { sendEmail } from "@/lib/email";
import { appUrl } from "@/lib/app-url";

const clients = clientCache(Anthropic);
const DAY_MS = 24 * 60 * 60 * 1000;

/** The workspace's own model, when it has one switched on. */
export async function tenantAiTarget(tenantId: string | null | undefined): Promise<AiTarget | null> {
  if (!tenantId) return null;
  const row = await adminPrisma.tenantAiConfig.findUnique({ where: { tenantId } }).catch(() => null);
  return tenantTarget(row);
}

export interface AiCompleteInput {
  tenantId?: string | null;
  use?: AiUse;
  maxTokens: number;
  temperature?: number;
  system?: string;
  messages: Anthropic.MessageParam[];
  tools?: Anthropic.Tool[];
  toolChoice?: Anthropic.MessageCreateParams["tool_choice"];
}

function request(target: AiTarget, input: AiCompleteInput): Promise<Anthropic.Message> {
  const extras = requestExtras(target, input.temperature ?? 0.3);
  if (input.temperature === undefined) delete extras.temperature;
  return clients(target).messages.create({
    model: target.model,
    max_tokens: input.maxTokens,
    ...extras,
    ...(input.system ? { system: input.system } : {}),
    messages: input.messages,
    ...(input.tools?.length ? { tools: input.tools } : {}),
    ...(input.toolChoice ? { tool_choice: input.toolChoice } : {}),
  });
}

/**
 * One model call for the portal: the workspace's own model if it brought one,
 * else the platform's. A failing workspace key never fails the job - the same
 * request goes to the platform's model and the workspace is told, once a day.
 */
export async function aiComplete(input: AiCompleteInput): Promise<{ response: Anthropic.Message; model: string; target: AiTarget }> {
  const use = input.use ?? "portal";
  const own = await tenantAiTarget(input.tenantId);
  if (own) {
    try {
      return { response: await request(own, input), model: own.model, target: own };
    } catch (err) {
      console.warn("[ai] own model failed; using the platform model", aiErrorText(err));
      void noteOwnModelFailure(input.tenantId!, err);
    }
  }
  const target = platformTarget(use);
  return { response: await request(target, input), model: target.model, target };
}

/** Record the failure on the row and email the owners and admins, at most once a day. */
export async function noteOwnModelFailure(tenantId: string, err: unknown, now = new Date()) {
  try {
    const error = aiErrorText(err);
    const row = await adminPrisma.tenantAiConfig.update({
      where: { tenantId },
      data: { lastError: error, lastFailedAt: now },
      select: { provider: true, model: true, failureNotifiedAt: true, tenant: { select: { name: true, slug: true } } },
    });
    if (row.failureNotifiedAt && now.getTime() - row.failureNotifiedAt.getTime() < DAY_MS) return;
    await adminPrisma.tenantAiConfig.update({ where: { tenantId }, data: { failureNotifiedAt: now } });

    const users = await adminPrisma.user.findMany({
      where: { tenantId, role: { in: ["owner", "admin"] }, removedAt: null },
      select: { id: true, email: true, notificationPrefs: true },
    });
    const label = aiProvider(row.provider)?.label ?? row.provider;
    const link = `${appUrl()}/${row.tenant.slug}/settings/ai-model`;
    const body = [
      `Hello ${row.tenant.name} team,`,
      "",
      `Pratibha tried to use your own AI model (${label}, ${row.model}) and it failed with: ${error}`,
      "",
      "Nothing was lost: Pratibha switched to its own model straight away, so the work carried on as normal.",
      "",
      'Please check the key still works and has credit, then use "Test" on the AI model page:',
      link,
    ].join("\n");
    for (const u of users) {
      if (!u.email || !wantsNotification(u.notificationPrefs, "ai_key_failed")) continue;
      await sendEmail({
        kind: "ai_key_failed",
        tenantId,
        to: u.email,
        subject: `Your ${label} key failed, so Pratibha used its own model`,
        body,
        dedupeKey: `ai_key_failed:${tenantId}:${now.toISOString().slice(0, 10)}:${u.id}`,
      }).catch(() => {});
    }
  } catch (e) {
    console.error("[ai] could not record own-model failure", e);
  }
}
