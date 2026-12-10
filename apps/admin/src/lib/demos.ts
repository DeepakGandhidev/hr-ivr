import { buildDemoRecord, DEMO_CALL_SELECT, type DemoRecord } from "@pratibha/shared";
import { db } from "@/lib/db";

/**
 * One homepage demo, in full: the booking (the lead), and what happened on
 * it. While the demo workspace still exists the record is read live from it;
 * once it has been erased (a day after the demo) the copy the portal kept on
 * the booking stands in. Demos erased before that copy existed have only the
 * score and summary on the booking.
 */
export async function demoDetail(id: string) {
  const booking = await db.demoBooking.findUnique({ where: { id } });
  if (!booking) return null;

  let record: DemoRecord | null = null;
  let live = false;
  const tenant = booking.tenantId
    ? await db.tenant.findUnique({ where: { id: booking.tenantId }, select: { status: true } })
    : null;
  if (tenant && tenant.status !== "deleted") {
    const [jd, candidate, calls] = await Promise.all([
      booking.jobId
        ? db.jobDescription.findFirst({ where: { jobId: booking.jobId }, orderBy: { version: "desc" }, select: { bodyMd: true } })
        : null,
      booking.candidateId ? db.candidate.findUnique({ where: { id: booking.candidateId }, select: { name: true, cvParsed: true } }) : null,
      booking.candidateId
        ? db.interviewCall.findMany({ where: { candidateId: booking.candidateId }, orderBy: { startedAt: "asc" }, select: DEMO_CALL_SELECT })
        : [],
    ]);
    if (jd || candidate || calls.length) {
      record = buildDemoRecord({ jd, candidate, calls: calls as never });
      live = true;
    }
  }
  if (!record && booking.record) record = booking.record as unknown as DemoRecord;

  return { booking, record, live, workspaceErased: !tenant || tenant.status === "deleted" || tenant.status === "deleted_pending" };
}
