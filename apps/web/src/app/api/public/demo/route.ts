import { NextRequest, NextResponse } from "next/server";
import { ValidationError } from "@pratibha/shared";
import { handleApi } from "@/lib/api-errors";
import { clientIp, createDemo } from "@/lib/demo";
import { z } from "zod";

export const runtime = "nodejs";

const skills = z.array(z.string().trim().min(1).max(60)).max(8);
const schema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80),
  email: z.string().trim().email("Enter a valid email").max(120),
  phone: z.string().trim().min(10, "Enter your mobile number").max(20),
  company: z.string().trim().max(80).optional().nullable(),
  role: z.string().trim().min(2, "Type the role").max(80),
  mustHaves: skills.min(1, "Pick at least one must-have skill"),
  goodToHaves: skills.default([]),
});

/**
 * Demo wizard, step 3: write the JD and make the demo workspace around it.
 * Returns the token the wizard keeps for the rest of the demo.
 */
export async function POST(request: NextRequest) {
  return handleApi(async () => {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Check your details", parsed.error.flatten());
    }
    const demo = await createDemo(parsed.data, clientIp(request.headers));
    return NextResponse.json(demo, { status: 201, headers: { "cache-control": "no-store" } });
  });
}
