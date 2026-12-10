import { AppError } from "@pratibha/shared";
import { settingText } from "@pratibha/shared/settings-runtime";
import { adminPrisma } from "@pratibha/prisma";
import { sendEmail } from "@/lib/email";

/**
 * The pratibha.tech contact form. Each message is kept (admin panel:
 * Enquiries) and a copy goes to the team inbox, so a lead survives even when
 * the mailbox is down.
 */

export interface EnquiryInput {
  name: string;
  email: string;
  company: string;
  intent: string;
  hiresPerYear: string;
  message?: string | null;
}

/** At most this many messages from one connection a day: a form, not a mail relay. */
export const ENQUIRIES_PER_IP_PER_DAY = 5;

export async function createEnquiry(input: EnquiryInput, ip: string | null) {
  if (ip) {
    const recent = await adminPrisma.enquiry.count({
      where: { ip, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
    });
    if (recent >= ENQUIRIES_PER_IP_PER_DAY) {
      throw new AppError("ENQUIRY_LIMIT", "We've got your messages already. We'll reply soon, or write to us directly.", 429);
    }
  }

  const enquiry = await adminPrisma.enquiry.create({
    data: { ...input, message: input.message?.trim() || null, ip },
  });

  const to = settingText("brand.support_email", "info@pratibha.tech");
  const body = [
    `New enquiry from the pratibha.tech contact form.`,
    ``,
    `Name: ${input.name}`,
    `Email: ${input.email}`,
    `Company: ${input.company}`,
    `Looking for: ${input.intent}`,
    `Hires per year: ${input.hiresPerYear}`,
    ``,
    input.message?.trim() ? `Message:\n${input.message.trim()}` : `No message.`,
    ``,
    `Reply to this email to answer them. All enquiries: admin panel → Enquiries.`,
  ].join("\n");
  const sent = await sendEmail({
    kind: "enquiry_received",
    to,
    subject: `Website enquiry: ${input.intent} · ${input.company}`,
    body,
    replyTo: input.email,
    dedupeKey: `enquiry:${enquiry.id}`,
  }).catch((err) => {
    console.error("[enquiry] could not email the team", err);
    return { ok: false };
  });
  if (sent.ok) await adminPrisma.enquiry.update({ where: { id: enquiry.id }, data: { notified: true } });

  return { id: enquiry.id };
}
