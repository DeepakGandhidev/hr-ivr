import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { adminPrisma } from "@pratibha/prisma";
import { AppError, ValidationError } from "@pratibha/shared";
import { submitAuthTemplate, templateFor, templateStatus, whatsappConfig, whatsappKindEnabled } from "@pratibha/shared/whatsapp";
import { OTP_EXPIRY_MINUTES } from "@pratibha/shared/whatsapp-kinds";
import { normalizePhoneE164 } from "@pratibha/worker/src/ingestion/parser.js";
import { sendWhatsApp } from "@/lib/whatsapp";

/**
 * The live demo's WhatsApp code: proof that the visitor holds the mobile
 * number they book with, before any model call or workspace is spent on them.
 *
 * Required whenever WhatsApp is connected and "Live demo verification code"
 * is on in the admin panel: nobody gets past step 1 without typing the code
 * back. The template is submitted to Meta by the first demo that finds it
 * missing, so nobody has to make it by hand; until Meta approves it, visitors
 * are told verification is being set up rather than let through.
 *
 * The code is never stored, only a hash of it with the number. A code lasts
 * OTP_EXPIRY_MINUTES, survives a few wrong guesses, and lets one demo through
 * within half an hour of being typed in.
 */

const MAX_ATTEMPTS = 5;
const RESEND_AFTER_S = 60;
const PER_PHONE_PER_HOUR = 5;
const PER_IP_PER_HOUR = 10;
/** How long a verified number may take to finish booking its demo. */
const VERIFIED_FOR_MS = 30 * 60_000;

/** Whether demo visitors must verify their number. */
export function demoOtpRequired(): boolean {
  return whatsappConfig() !== null && whatsappKindEnabled("demo_otp");
}

/** Meta's answer is kept a while: an hour once approved, two minutes before. */
let readiness: { key: string; ready: boolean; until: number } | null = null;
let submittedAt = 0;

export function __resetDemoOtpReadiness() {
  readiness = null;
  submittedAt = 0;
}

/**
 * Whether Meta has approved the template, submitting it when Meta has none.
 * Without a business account ID there is nothing to ask, so it just tries.
 */
async function templateReady(): Promise<boolean> {
  const config = whatsappConfig();
  if (!config) return false;
  if (!config.wabaId) return true;
  const { name, language } = templateFor("demo_otp");
  const key = `${config.wabaId}:${name}:${language}`;
  const now = Date.now();
  if (readiness?.key === key && readiness.until > now) return readiness.ready;

  const status = await templateStatus(config, name, language);
  if (!status.ok) {
    // Meta not answering is no reason to stop demos: try sending anyway.
    console.error(`[demo] could not ask Meta about ${name}: ${status.error}`);
    return true;
  }
  if (status.data === null && now - submittedAt > 3_600_000) {
    submittedAt = now;
    const made = await submitAuthTemplate(config, name, language, OTP_EXPIRY_MINUTES);
    console.log(made.ok ? `[demo] submitted ${name} to Meta for approval` : `[demo] Meta did not take ${name}: ${made.error}`);
  }
  const ready = status.data === "APPROVED";
  readiness = { key, ready, until: now + (ready ? 3_600_000 : 120_000) };
  return ready;
}

const hashCode = (phone: string, code: string) => createHash("sha256").update(`${phone}:${code}`).digest("hex");

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}

function phoneOrThrow(raw: string): string {
  const phone = normalizePhoneE164(raw);
  if (!phone) throw new ValidationError("Enter a mobile number we can recognise, like 98765 43210.");
  return phone;
}

/**
 * Send a fresh code to the visitor's WhatsApp. Says whether one is needed at
 * all, so the wizard can skip the step when it is not.
 */
export async function sendDemoOtp(rawPhone: string, ip: string | null) {
  const phone = phoneOrThrow(rawPhone);
  if (!demoOtpRequired()) return { required: false, phone };
  if (!(await templateReady())) {
    throw new AppError("OTP_SETUP", "WhatsApp verification is being set up. Please try again in a few minutes.", 503);
  }

  // Worth telling them before they wait for a code they cannot use.
  if (await adminPrisma.demoBooking.findFirst({ where: { phone, status: "completed" }, select: { id: true } })) {
    throw new AppError("DEMO_USED", "You've already had a demo interview with this phone number. Write to us and we'll set up a proper trial.", 409);
  }

  const now = Date.now();
  const hourAgo = new Date(now - 3_600_000);
  const [last, fromPhone, fromIp] = await Promise.all([
    adminPrisma.demoOtp.findFirst({ where: { phone }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    adminPrisma.demoOtp.count({ where: { phone, createdAt: { gte: hourAgo } } }),
    ip ? adminPrisma.demoOtp.count({ where: { ip, createdAt: { gte: hourAgo } } }) : 0,
  ]);
  const wait = last ? Math.ceil(RESEND_AFTER_S - (now - last.createdAt.getTime()) / 1000) : 0;
  if (wait > 0) throw new AppError("OTP_WAIT", `Please wait ${wait} seconds before asking for another code.`, 429);
  if (fromPhone >= PER_PHONE_PER_HOUR || fromIp >= PER_IP_PER_HOUR) {
    throw new AppError("OTP_LIMIT", "Too many codes asked for. Please try again in an hour.", 429);
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const otp = await adminPrisma.demoOtp.create({
    data: { phone, codeHash: hashCode(phone, code), ip, expiresAt: new Date(now + OTP_EXPIRY_MINUTES * 60_000) },
  });

  const sent = await sendWhatsApp({ kind: "demo_otp", to: phone, params: [code] });
  if (!sent.ok) {
    // Ask Meta again next time: the template may have been paused or removed.
    if (sent.status !== "skipped") readiness = null;
    // An unsent code must not count against their resend wait.
    await adminPrisma.demoOtp.delete({ where: { id: otp.id } }).catch(() => {});
    throw new AppError(
      "OTP_NOT_SENT",
      sent.status === "skipped"
        ? "We can't message this number on WhatsApp. Send START to Pratibha's WhatsApp number, then try again."
        : "We couldn't send the code on WhatsApp. Check the number is on WhatsApp and try again.",
      502
    );
  }
  return { required: true, phone, resendAfter: RESEND_AFTER_S, expiresInMinutes: OTP_EXPIRY_MINUTES };
}

/** Check the code they typed against the latest one sent to that number. */
export async function verifyDemoOtp(rawPhone: string, rawCode: string) {
  const phone = phoneOrThrow(rawPhone);
  const code = rawCode.replace(/\D/g, "");
  if (code.length !== 6) throw new ValidationError("Enter the 6-digit code from WhatsApp.");

  const otp = await adminPrisma.demoOtp.findFirst({ where: { phone }, orderBy: { createdAt: "desc" } });
  if (!otp || otp.usedAt || otp.expiresAt <= new Date()) {
    throw new AppError("OTP_EXPIRED", "That code has expired. Ask for a new one.", 410);
  }
  if (otp.verifiedAt) return { verified: true, phone };
  if (otp.attempts >= MAX_ATTEMPTS) {
    throw new AppError("OTP_LOCKED", "Too many wrong tries. Ask for a new code.", 429);
  }

  if (!sameHash(otp.codeHash, hashCode(phone, code))) {
    const left = MAX_ATTEMPTS - otp.attempts - 1;
    // Counted atomically, so parallel guesses cannot slip past the limit.
    const { count } = await adminPrisma.demoOtp.updateMany({
      where: { id: otp.id, attempts: { lt: MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    throw new ValidationError(
      count && left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong tries. Ask for a new code."
    );
  }

  await adminPrisma.demoOtp.update({ where: { id: otp.id }, data: { verifiedAt: new Date() } });
  return { verified: true, phone };
}

const verifiedCode = (phone: string) => ({
  phone,
  verifiedAt: { gte: new Date(Date.now() - VERIFIED_FOR_MS) },
  usedAt: null,
});

const notVerified = () => new AppError("OTP_REQUIRED", "Please verify your mobile number with the WhatsApp code first.", 403);

/** Before booking: the number has a verified code nobody has used yet. */
export async function assertPhoneVerified(phone: string): Promise<void> {
  if (!demoOtpRequired()) return;
  if (!(await adminPrisma.demoOtp.findFirst({ where: verifiedCode(phone), select: { id: true } }))) throw notVerified();
}

/** At booking: use the code up, so it books one demo only. */
export async function claimVerifiedOtp(phone: string): Promise<void> {
  if (!demoOtpRequired()) return;
  const { count } = await adminPrisma.demoOtp.updateMany({ where: verifiedCode(phone), data: { usedAt: new Date() } });
  if (!count) throw notVerified();
}
