import { NextRequest, NextResponse } from "next/server";
import { ValidationError } from "@pratibha/shared";
import { z } from "zod";
import { handleApi } from "@/lib/api-errors";
import { clientIp } from "@/lib/demo";
import { createEnquiry } from "@/lib/enquiry";

export const runtime = "nodejs";

const schema = z.object({
  name: z.string().trim().min(2, "Please enter your name").max(100),
  workEmail: z.string().trim().email("Enter a valid email address").max(160),
  companyName: z.string().trim().min(2, "Please enter your company name").max(120),
  intent: z.string().trim().min(1).max(60),
  hiresPerYear: z.string().trim().min(1).max(20),
  message: z.string().max(600, "Keep it under 600 characters").optional().nullable(),
  /** A field people never see: bots fill it, and are told it went through. */
  website: z.string().optional(),
});

/** The pratibha.tech contact form. */
export async function POST(request: NextRequest) {
  return handleApi(async () => {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Check your details", parsed.error.flatten());
    }
    const { website, workEmail, companyName, ...rest } = parsed.data;
    if (website) return NextResponse.json({ ok: true }, { status: 201 });
    await createEnquiry({ ...rest, email: workEmail, company: companyName }, clientIp(request.headers));
    return NextResponse.json({ ok: true }, { status: 201, headers: { "cache-control": "no-store" } });
  });
}
