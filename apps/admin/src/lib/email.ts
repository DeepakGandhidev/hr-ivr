import { Resend } from "resend";
import { platformMailRoute, platformSenderName, sendPlatformMail } from "@pratibha/shared/platform-mail";
import { getSetting, savedSettingKeys } from "@/lib/settings";

/**
 * Mail from the panel: admin invites, and notices to a workspace owner when an
 * admin resets or removes one of their members. Never to a candidate.
 *
 * Sent through Pratibha's own mailbox (Emails and notifications → Platform
 * mailbox) when it is set up, else Resend. With neither, nothing is sent: the
 * message is logged and the caller is told, so a local or staging panel cannot
 * email a real customer by accident (the same default the portal uses).
 */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/**
 * team@ on the sending domain (Messages, Senders), named with the product.
 * Only when a domain is actually configured, in the panel or this server's
 * RESEND_FROM_DOMAIN: the registry's default domain is not proof that this
 * deployment may send from it.
 */
async function teamSender(): Promise<string | null> {
  const configured = Boolean(process.env.RESEND_FROM_DOMAIN) || (await savedSettingKeys()).has("messages.from_domain");
  if (!configured) return null;
  const [domain, product] = await Promise.all([getSetting("messages.from_domain"), getSetting("brand.product_name")]);
  return domain ? `${product || "Pratibha"} <team@${domain}>` : null;
}

export async function sendMail(mail: Mail): Promise<{ sent: boolean; error?: string }> {
  const key = process.env.RESEND_API_KEY;
  const route = platformMailRoute(Boolean(key));

  if (route === "smtp") {
    const result = await sendPlatformMail({ to: mail.to, subject: mail.subject, text: mail.text, fromName: platformSenderName() });
    if (!result.ok) console.error("[admin mail] platform mailbox send failed", result.error);
    return { sent: result.ok, error: result.error };
  }

  // Settings are only looked up when there is a key to send with.
  const from = route === "resend" ? (process.env.ADMIN_EMAIL_FROM ?? (await teamSender())) : null;
  if (!key || !from) {
    console.info(`[admin mail, not sent: no platform mailbox or RESEND_API_KEY]\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
    return { sent: false, error: "No sender is set up" };
  }

  const resend = new Resend(key);
  const { error } = await resend.emails.send({ from, to: mail.to, subject: mail.subject, text: mail.text });
  if (error) {
    console.error("[admin mail] send failed", error);
    return { sent: false, error: error.message };
  }
  return { sent: true };
}
