import { NextRequest, NextResponse } from "next/server";
import { ValidationError } from "@pratibha/shared";
import { handleApi } from "@/lib/api-errors";
import { attachCv } from "@/lib/demo";

export const runtime = "nodejs";

/** Demo wizard, step 4: the visitor's CV, as the demo job's candidate. */
export async function POST(request: NextRequest, { params }: { params: { token: string } }) {
  return handleApi(async () => {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new ValidationError("Choose your CV to upload.");
    return NextResponse.json(await attachCv(params.token, file), { headers: { "cache-control": "no-store" } });
  });
}
