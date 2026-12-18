import { type NextRequest } from "next/server";
import { z } from "zod";
import { handle, parseBody, badRequest } from "@/lib/http";
import { requireAdmin } from "@/lib/auth/session";
import { runTest, savedKeyFor, targetFor } from "@/lib/ai-models";

export const runtime = "nodejs";

const body = z.object({
  provider: z.string().max(40),
  model: z.string().min(1).max(100),
  apiKey: z.string().max(400).optional(),
});

/** One live request: the key typed in, or the one saved for that provider. Saves nothing. */
export async function POST(request: NextRequest) {
  return handle(request, async () => {
    await requireAdmin("settings.edit");
    const { provider, model, apiKey } = await parseBody(request, body);
    const key = apiKey?.trim() || (await savedKeyFor(provider));
    if (!key) throw badRequest("No key saved for this provider on this page. Paste one to test it (a key kept only in the server's .env cannot be read from the admin panel).");
    const target = targetFor(provider, model.trim(), key);
    if (!target) throw badRequest("Unknown provider.");
    return { test: await runTest(target) };
  });
}
