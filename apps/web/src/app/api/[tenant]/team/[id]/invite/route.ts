import { NextRequest, NextResponse } from "next/server";
import { Action, AppError } from "@pratibha/shared";
import { withTenantAuth } from "@/lib/authz";
import { handleApi } from "@/lib/api-errors";
import { pendingMembers, sendTeamInvite } from "@/lib/team-invite";

export const runtime = "nodejs";

/**
 * Team: send an invite again, to a member who has not signed in yet (the
 * link expired, the mail went to spam, or they were invited before invites
 * sent email at all).
 */
export async function POST(request: NextRequest, { params }: { params: { tenant: string; id: string } }) {
  return handleApi(async () => {
    const { member, inviterName } = await withTenantAuth(params.tenant, Action.teamManage, async (ctx, tx) => {
      const member = await tx.user.findFirst({
        where: { id: params.id, removedAt: null },
        select: { id: true, authProviderId: true },
      });
      return { member, inviterName: ctx.user.name || ctx.user.email };
    });
    if (!member) throw new AppError("NOT_FOUND", "That member is not in this workspace.", 404);
    if (!(await pendingMembers([member])).has(member.id)) {
      throw new AppError("CONFLICT", "They have already joined. If they forgot their password, they can use \"Forgot password?\" on the log-in page.", 409);
    }
    const invite = await sendTeamInvite({ memberId: member.id, inviterName, origin: request.nextUrl.origin });
    return NextResponse.json({ invite });
  });
}
