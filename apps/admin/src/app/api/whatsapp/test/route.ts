import { type NextRequest } from "next/server";
import { z } from "zod";
import { handle, parseBody } from "@/lib/http";
import { requireAdmin } from "@/lib/auth/session";
import { sendWhatsAppTest } from "@/lib/whatsapp-admin";

export const runtime = "nodejs";

const body = z.object({ phone: z.string().trim().min(1).max(40) });

/** Send Meta's hello_world template to the number typed in. */
export async function POST(request: NextRequest) {
  return handle(request, async () => {
    await requireAdmin("settings.edit");
    return sendWhatsAppTest((await parseBody(request, body)).phone);
  });
}
