import { NextRequest, NextResponse } from "next/server";
import { Action, ValidationError, UserRole } from "@pratibha/shared";
import { withTenantAuth } from "@/lib/authz";
import { handleApi } from "@/lib/api-errors";
import { adminPrisma } from "@pratibha/prisma";
import { normalizePhoneE164 } from "@pratibha/worker/src/ingestion/parser.js";
import { assertWithinPlanLimit, planLimit } from "@/lib/plan-features";
import { pendingMembers, sendTeamInvite } from "@/lib/team-invite";
import { z } from "zod";

const inviteSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(120).optional(),
  role: z.nativeEnum(UserRole),
  /** Optional: the invite also goes to this number on WhatsApp. */
  phone: z.string().trim().max(20).optional().nullable(),
});

export async function GET(
  request: NextRequest,
  { params }: { params: { tenant: string } }
) {
  const { tenant } = params;
  return handleApi(() =>
    withTenantAuth(tenant, Action.teamManage, async (ctx, tx) => {
      const users = await tx.user.findMany({
        // Members an admin removed keep their row (their jobs and notes point
        // at it) but are no longer part of the team.
        where: { removedAt: null },
        orderBy: { createdAt: "desc" },
        select: { id: true, email: true, name: true, role: true, createdAt: true, authProviderId: true },
      });
      // Who has not signed in yet, so Team can offer to send the invite again.
      const pending = await pendingMembers(users);
      // The plan's member limit (null is unlimited), for the Team page to show.
      return {
        users: users.map(({ authProviderId: _login, ...u }) => ({ ...u, invitePending: pending.has(u.id) })),
        memberLimit: planLimit(ctx.tenant, "members"),
      };
    })
  );
}

export async function POST(
  request: NextRequest,
  { params }: { params: { tenant: string } }
) {
  const { tenant } = params;
  return handleApi(async () => {
    const body = await request.json();
    const parsed = inviteSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError("Invalid invite payload", parsed.error.flatten());
    }

    const phone = parsed.data.phone ? normalizePhoneE164(parsed.data.phone) : null;
    if (parsed.data.phone && !phone) {
      throw new ValidationError("Enter a WhatsApp number we can recognise, like 98765 43210, or leave it empty.");
    }

    const created = await withTenantAuth(tenant, Action.teamManage, async (ctx, tx) => {
      const existing = await tx.user.findUnique({
        where: { tenantId_email: { tenantId: ctx.tenant.id, email: parsed.data.email } },
      });
      if (existing) {
        throw new ValidationError("User already exists in this workspace");
      }

      const members = await tx.user.count({ where: { removedAt: null } });
      assertWithinPlanLimit(ctx.tenant, "members", members, 1, (max) =>
        `Your plan allows ${max} team ${max === 1 ? "member" : "members"}, and the workspace has ${members}. Remove someone or upgrade your plan to invite more.`
      );

      const user = await tx.user.create({
        data: {
          tenantId: ctx.tenant.id,
          email: parsed.data.email.trim().toLowerCase(),
          name: parsed.data.name,
          role: parsed.data.role,
          phoneE164: phone,
        },
        select: { id: true, email: true, name: true, role: true, createdAt: true },
      });
      return { user, inviterName: ctx.user.name || ctx.user.email };
    });

    // After the row commits: the login and the email (lib/team-invite.ts). An
    // address that already belongs to another workspace undoes the invite.
    let invite;
    try {
      invite = await sendTeamInvite({
        memberId: created.user.id,
        inviterName: created.inviterName,
        origin: request.nextUrl.origin,
      });
    } catch (err) {
      await adminPrisma.user.delete({ where: { id: created.user.id } }).catch(() => undefined);
      throw err;
    }
    return NextResponse.json({ user: { ...created.user, invitePending: true }, invite }, { status: 201 });
  });
}
