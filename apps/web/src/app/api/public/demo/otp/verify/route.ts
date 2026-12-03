import { NextRequest, NextResponse } from "next/server";
import { ValidationError } from "@pratibha/shared";
import { handleApi } from "@/lib/api-errors";
import { verifyDemoOtp } from "@/lib/demo-otp";
import { z } from "zod";

export const runtime = "nodejs";

const schema = z.object({
  phone: z.string().trim().min(10, "Enter your mobile number").max(20),
  code: z.string().trim().min(4, "Enter the code from WhatsApp").max(12),
});

/** Demo wizard, step 1: the code they typed back. */
export async function POST(request: NextRequest) {
  return handleApi(async () => {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? "Enter the code from WhatsApp");
    const result = await verifyDemoOtp(parsed.data.phone, parsed.data.code);
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  });
}
