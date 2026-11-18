import { NextRequest, NextResponse } from "next/server";
import { NotFoundError } from "@pratibha/shared";
import { handleApi } from "@/lib/api-errors";
import { demoStatus } from "@/lib/demo";

export const runtime = "nodejs";

/** Demo wizard, step 5: polled while the visitor is on the call, then the report. */
export async function GET(_request: NextRequest, { params }: { params: { token: string } }) {
  return handleApi(async () => {
    const status = await demoStatus(params.token);
    if (!status) throw new NotFoundError("This demo was not found.");
    return NextResponse.json(status, { headers: { "cache-control": "no-store" } });
  });
}
