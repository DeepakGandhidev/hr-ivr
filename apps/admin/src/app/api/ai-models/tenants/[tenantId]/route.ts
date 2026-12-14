import { type NextRequest } from "next/server";
import { z } from "zod";
import { handle, parseBody, notFound } from "@/lib/http";
import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { recordActivity } from "@/lib/activity";

export const runtime = "nodejs";

const body = z.object({ enabled: z.literal(false), reason: z.string().max(300).optional() });

/** Switch a workspace's own model off (its key stays saved; the workspace can switch it back on). */
export async function POST(request: NextRequest, { params }: { params: { tenantId: string } }) {
  return handle(request, async () => {
    const { admin } = await requireAdmin("settings.edit");
    const { reason } = await parseBody(request, body);
    const row = await db.tenantAiConfig.findUnique({ where: { tenantId: params.tenantId }, include: { tenant: { select: { id: true, name: true } } } });
    if (!row) throw notFound("This workspace has no own AI model.");
    await db.tenantAiConfig.update({ where: { tenantId: params.tenantId }, data: { enabled: false } });
    await recordActivity({
      actor: admin,
      action: "workspace.ai_model_off",
      summary: `Switched off ${row.tenant.name}'s own AI model (${row.provider}, ${row.model})`,
      workspace: { id: row.tenant.id, name: row.tenant.name },
      reason: reason ?? null,
      before: { enabled: row.enabled },
      after: { enabled: false },
    });
    return { ok: true };
  });
}
