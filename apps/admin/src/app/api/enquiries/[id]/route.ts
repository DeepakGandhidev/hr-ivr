import { type NextRequest } from "next/server";
import { z } from "zod";
import { handle, parseBody } from "@/lib/http";
import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";

export const runtime = "nodejs";

const schema = z.object({ status: z.enum(["new", "replied", "closed"]) });

/** Mark a website enquiry replied, closed, or new again. */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  return handle(request, async () => {
    await requireAdmin("view");
    const { status } = await parseBody(request, schema);
    await db.enquiry.update({ where: { id: params.id }, data: { status, handledAt: status === "new" ? null : new Date() } });
    return { message: status === "new" ? "Marked as new." : `Marked as ${status}.` };
  });
}
