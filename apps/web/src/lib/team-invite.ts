import { randomBytes } from "node:crypto";
import { adminPrisma } from "@pratibha/prisma";
import { AppError } from "@pratibha/shared";
import { settingText } from "@pratibha/shared/settings-runtime";
import { appUrl } from "@/lib/app-url";
import { copyText } from "@/lib/copy";
import { sendEmail } from "@/lib/email";
import { confirmUrl, createConfirmedUser, generateLink, gotrueUser, isEmailTaken } from "@/lib/gotrue-admin";
import { sendWhatsApp } from "@/lib/whatsapp";
import { utilityTemplateReady } from "@/lib/whatsapp-templates";

/**
 * Inviting a teammate.
 *
 * Until now an invite only added a row to Team: no email went out, and the
 * person had no way in (signing up with that address made them a separate
 * workspace). Now the invite gives them a login tied to this workspace's row
 * and emails a one-time link to set their password; following it signs them
 * in, and the workspace they land in is the one they were invited to.
 *
 * One login belongs to one workspace (users.auth_provider_id is unique), so
 * an address that already signs in to another workspace is refused with a
 * reason rather than moved.
 */

const ROLE_WORD: Record<string, string> = { owner: "an owner", admin: "an admin", reviewer: "a reviewer", viewer: "a viewer" };

export interface InviteOutcome {
  sent: boolean;
  /** Why the email did not go, when it did not. */
  error?: string;
  /**
   * The WhatsApp copy, when the member has a number: sent, waiting for Meta
   * to approve the template (submitted automatically), or failed and why.
   */
  whatsapp?: { status: "sent" | "waiting_approval" | "failed" | "off"; error?: string };
}

/** The login for this member: theirs already, created now, or a free one with their address. */
async function loginFor(member: { id: string; email: string; name: string | null; authProviderId: string | null }) {
  if (member.authProviderId) return member.authProviderId;

  let authId: string;
  try {
    // A random password nobody knows: the invite link is how they set theirs.
    authId = await createConfirmedUser(member.email, randomBytes(24).toString("base64url"), {
      name: member.name ?? "",
    });
  } catch (err) {
    if (!isEmailTaken(err)) throw err;
    // The address already has a login. Usable only if no live member holds it
    // (a removed member, an erased workspace): then it joins this one.
    const existing = await generateLink({ type: "recovery", email: member.email });
    if (!existing.userId) throw err;
    const holder = await adminPrisma.user.findFirst({
      where: { authProviderId: existing.userId, removedAt: null, id: { not: member.id } },
      select: { tenant: { select: { name: true } } },
    });
    if (holder) {
      throw new AppError(
        "EMAIL_IN_USE",
        `${member.email} already signs in to another ${settingText("brand.product_name", "Pratibha")} workspace (${holder.tenant.name}). Invite a different address, or ask them to leave that workspace first.`,
        409
      );
    }
    // A removed member's old row may still hold the login; free it.
    await adminPrisma.user.updateMany({ where: { authProviderId: existing.userId, id: { not: member.id } }, data: { authProviderId: null } });
    authId = existing.userId;
  }

  await adminPrisma.user.update({ where: { id: member.id }, data: { authProviderId: authId } });
  return authId;
}

/**
 * Give the member a login (if they have none) and email them the link to set
 * a password and join. Throws only when the login cannot be made; a mail that
 * fails to send comes back as { sent: false, error } so the invite still
 * stands and can be sent again.
 */
export async function sendTeamInvite(args: { memberId: string; inviterName: string; origin?: string }): Promise<InviteOutcome> {
  const member = await adminPrisma.user.findUnique({
    where: { id: args.memberId },
    select: { id: true, email: true, name: true, role: true, phoneE164: true, authProviderId: true, removedAt: true, tenant: { select: { id: true, name: true } } },
  });
  if (!member || member.removedAt) throw new AppError("NOT_FOUND", "That member is not in this workspace.", 404);

  await loginFor(member);

  const token = (await generateLink({ type: "recovery", email: member.email })).hashedToken;
  const link = confirmUrl(appUrl(args.origin), token, "recovery", "/reset-password");
  const product = settingText("brand.product_name", "Pratibha");
  const role = ROLE_WORD[member.role] ?? member.role;
  const greeting = member.name
    ? copyText("copy.email.account.greeting", { name: member.name })
    : copyText("copy.email.account.greeting_anonymous");

  // The same link goes on WhatsApp: a second link would cancel this one.
  const whatsapp = member.phoneE164
    ? await sendInviteOnWhatsApp({
        to: member.phoneE164,
        tenantId: member.tenant.id,
        params: [args.inviterName, member.tenant.name, role, link],
      })
    : undefined;

  const result = await sendEmail({
    kind: "auth_team_invite",
    tenantId: member.tenant.id,
    to: member.email,
    subject: copyText("copy.email.team_invite.subject", { inviter: args.inviterName, workspace: member.tenant.name, product }),
    body: `${greeting}\n\n${copyText("copy.email.team_invite.body", { inviter: args.inviterName, workspace: member.tenant.name, product, role, link })}\n`,
  });
  if (!result.ok) {
    console.error(`[team-invite] invite to ${member.email} not sent:`, result.error);
    return { sent: false, error: result.error ?? "The email could not be sent.", whatsapp };
  }
  return { sent: true, whatsapp };
}

/**
 * The invite on Pratibha's WhatsApp number. Business-started messages need a
 * template Meta has approved; the first invite submits it, and until Meta
 * approves it (minutes to a day) invites go by email only. Never throws.
 */
async function sendInviteOnWhatsApp(msg: { to: string; tenantId: string; params: string[] }): Promise<NonNullable<InviteOutcome["whatsapp"]>> {
  try {
    const ready = await utilityTemplateReady("team_invite", ["Anita Rao", "Acme Technologies", "a reviewer", "https://pratibha.tech/auth/confirm"]);
    if (ready === "not_configured") return { status: "off", error: "WhatsApp is not connected in the admin panel." };
    if (ready === "waiting") return { status: "waiting_approval" };
    if (ready === "rejected") return { status: "failed", error: "Meta rejected the invite template. See the admin panel's WhatsApp page." };
    const delivery = await sendWhatsApp({ kind: "team_invite", to: msg.to, params: msg.params, tenantId: msg.tenantId });
    if (delivery.ok) return { status: "sent" };
    if (delivery.status === "skipped") return { status: "off", error: delivery.error ?? "WhatsApp invites are switched off in the admin panel." };
    return { status: "failed", error: delivery.error ?? "WhatsApp did not accept the message." };
  } catch (err) {
    return { status: "failed", error: err instanceof Error ? err.message : "WhatsApp could not be reached." };
  }
}

/**
 * Which members have not signed in yet, for Team to offer "Send again".
 * A member with no login (invited before invites sent email) counts as
 * waiting too. One lookup per member: teams are small.
 */
export async function pendingMembers(members: Array<{ id: string; authProviderId: string | null }>): Promise<Set<string>> {
  const pending = new Set<string>();
  await Promise.all(
    members.map(async (m) => {
      if (!m.authProviderId) {
        pending.add(m.id);
        return;
      }
      const login = await gotrueUser(m.authProviderId).catch(() => null);
      if (login && !login.last_sign_in_at) pending.add(m.id);
    })
  );
  return pending;
}
