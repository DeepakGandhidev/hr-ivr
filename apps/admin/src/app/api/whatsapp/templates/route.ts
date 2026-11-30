import { type NextRequest } from "next/server";
import { z } from "zod";
import { handle, parseBody } from "@/lib/http";
import { requireAdmin } from "@/lib/auth/session";
import { createAuthTemplate } from "@/lib/whatsapp-admin";

export const runtime = "nodejs";

const body = z.object({ kind: z.string().trim().min(1).max(60) });

/** Submit the verification code template to Meta for approval. */
export async function POST(request: NextRequest) {
  return handle(request, async () => {
    await requireAdmin("settings.owner");
    const { kind } = await parseBody(request, body);
    return createAuthTemplate(kind);
  });
}
