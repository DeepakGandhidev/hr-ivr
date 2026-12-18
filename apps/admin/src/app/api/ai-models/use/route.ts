import { type NextRequest } from "next/server";
import { z } from "zod";
import { aiProvider } from "@pratibha/shared/ai";
import { handle, parseBody, badRequest } from "@/lib/http";
import { requireAdmin } from "@/lib/auth/session";
import { saveSettings } from "@/lib/settings-admin";
import { runTest, savedKeyFor, targetFor } from "@/lib/ai-models";

export const runtime = "nodejs";

const MODEL_KEY = { call: "ai.call_model", analysis: "ai.analysis_model", portal: "ai.portal_model" } as const;

const body = z.object({
  use: z.enum(["call", "analysis", "portal"]),
  provider: z.string().max(40),
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/, "Enter the model name exactly as the provider writes it."),
});

/**
 * Switch the model for one use. A provider switch is tested live first: a
 * wrong key or model on live calls would fail every interview until noticed.
 */
export async function POST(request: NextRequest) {
  return handle(request, async () => {
    const { admin } = await requireAdmin("settings.edit");
    const { use, provider, model } = await parseBody(request, body);

    let test: Awaited<ReturnType<typeof runTest>> | null = null;
    if (provider) {
      if (!aiProvider(provider)) throw badRequest("Unknown provider.");
      const key = await savedKeyFor(provider);
      if (!key) throw badRequest(`Save a ${aiProvider(provider)!.label} key under "Provider keys" first, so it can be tested before calls use it.`);
      test = await runTest(targetFor(provider, model, key)!);
      if (!test.ok) throw badRequest(`Not switched: the test failed. ${test.error ?? ""}`.trim());
    }

    await saveSettings(admin, { set: { [`ai.${use}_provider`]: provider, [MODEL_KEY[use]]: model } });
    return { ok: true, test };
  });
}
