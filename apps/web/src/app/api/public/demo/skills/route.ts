import { NextRequest, NextResponse } from "next/server";
import { AppError, ValidationError } from "@pratibha/shared";
import { handleApi } from "@/lib/api-errors";
import { clientIp, demoEnabled, suggestSkills } from "@/lib/demo";
import { z } from "zod";

export const runtime = "nodejs";

const schema = z.object({ role: z.string().trim().min(2).max(80) });

/** A few model calls per visitor is plenty; this keeps a loop from running up a bill. */
const recent = new Map<string, number[]>();
function allow(ip: string | null): boolean {
  const key = ip ?? "unknown";
  const now = Date.now();
  const hits = (recent.get(key) ?? []).filter((t) => now - t < 3_600_000);
  if (hits.length >= 20) return false;
  hits.push(now);
  recent.set(key, hits);
  return true;
}

/** Demo wizard, step 2: skills for the role the visitor typed. */
export async function POST(request: NextRequest) {
  return handleApi(async () => {
    if (!demoEnabled()) throw new AppError("DEMO_OFF", "Live demos are paused right now.", 503);
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ValidationError("Type the role you are hiring for.");
    if (!allow(clientIp(request.headers))) throw new AppError("DEMO_LIMIT", "Too many tries. Please wait a while.", 429);
    return NextResponse.json(await suggestSkills(parsed.data.role), { headers: { "cache-control": "no-store" } });
  });
}
