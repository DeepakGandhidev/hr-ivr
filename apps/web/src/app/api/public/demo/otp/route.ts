import { NextRequest, NextResponse } from "next/server";
import { AppError, ValidationError } from "@pratibha/shared";
import { handleApi } from "@/lib/api-errors";
import { clientIp, demoEnabled } from "@/lib/demo";
import { sendDemoOtp } from "@/lib/demo-otp";
import { z } from "zod";

export const runtime = "nodejs";

const schema = z.object({ phone: z.string().trim().min(10, "Enter your mobile number").max(20) });

/**
 * Demo wizard, step 1: send the visitor a code on WhatsApp. Answers
 * { required: false } when the admin panel asks for none; the wizard then
 * moves straight on.
 */
export async function POST(request: NextRequest) {
  return handleApi(async () => {
    if (!demoEnabled()) throw new AppError("DEMO_OFF", "Live demos are paused right now. Please write to us for a walkthrough.", 503);
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? "Enter your mobile number");
    const result = await sendDemoOtp(parsed.data.phone, clientIp(request.headers));
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  });
}
