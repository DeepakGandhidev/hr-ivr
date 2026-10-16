import { type NextRequest } from "next/server";
import { platformMailRoute, platformSmtp, verifyPlatformMailbox } from "@pratibha/shared/platform-mail";
import { handle, badRequest } from "@/lib/http";
import { requireAdmin } from "@/lib/auth/session";
import { sendMail } from "@/lib/email";

export const runtime = "nodejs";

/**
 * Send a test email to the signed-in admin through whatever Pratibha's email
 * goes through right now (the platform mailbox, Resend, or nothing). Signs in
 * to the mailbox first, so a wrong password says so plainly instead of
 * failing somewhere inside a send.
 */
export async function POST(request: NextRequest) {
  return handle(request, async () => {
    const { admin } = await requireAdmin("settings.edit");
    const route = platformMailRoute(Boolean(process.env.RESEND_API_KEY));

    if (route === "log") {
      throw badRequest("No sender is set up yet: save the platform mailbox (address, and its password under API keys), or a Resend key.");
    }
    if (route === "smtp") {
      const login = await verifyPlatformMailbox();
      if (!login.ok) throw badRequest(`Could not sign in to ${platformSmtp()?.user ?? "the mailbox"}: ${login.error}`);
    }

    const result = await sendMail({
      to: admin.email,
      subject: "Pratibha test email",
      text: `Hello ${admin.name},\n\nThis is a test from the Pratibha admin panel. If you are reading it, Pratibha's email is working.\n\nSent through: ${route === "smtp" ? `the platform mailbox (${platformSmtp()?.user})` : "Resend"}.\n`,
    });
    if (!result.sent) throw badRequest(`The send failed: ${result.error ?? "unknown error"}`);
    return { message: `Sent to ${admin.email} through ${route === "smtp" ? platformSmtp()?.user : "Resend"}. Check that inbox (and spam).` };
  });
}
