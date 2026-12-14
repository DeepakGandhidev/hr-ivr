import { randomBytes } from "node:crypto";
import { adminPrisma, withTenant, type Prisma } from "@pratibha/prisma";
import { AppError, buildDemoRecord, DEMO_CALL_SELECT, defaultProtocolInstruction, PLANS, ValidationError } from "@pratibha/shared";
import { setting, settingText } from "@pratibha/shared/settings-runtime";
import { normalizePhoneE164 } from "@pratibha/worker/src/ingestion/parser.js";
import { assertPhoneVerified, claimVerifiedOtp } from "@/lib/demo-otp";
import { currentPlan, currentTrial } from "@/lib/pricing";
import { ingestCvFile } from "@/lib/cv-intake";
import { screenCandidate } from "@/lib/screen-candidate";
import { extractText, isMockMode, renderTemplate } from "@/lib/llm";
import { aiComplete } from "@/lib/ai-model";
import { slugify } from "@/lib/slug";
import { sendEmail } from "@/lib/email";

/**
 * "Try a live demo" from the pratibha.tech homepage.
 *
 * A visitor gives their details and a role, Pratibha writes the JD, and a
 * throwaway workspace is made around it: one job with an approved JD, and the
 * visitor as its only candidate once they upload their CV. They then call
 * Pratibha's number from the phone they gave, and she interviews them like
 * any candidate; the wizard follows the call and shows the report.
 *
 * Pratibha only takes calls, never makes them, so nobody can use this to have
 * her ring a stranger: the interview starts only when the call comes from the
 * number on the booking, and with WhatsApp connected they prove they hold it
 * with a code before anything is made. What limits remain are on cost (model
 * calls, call minutes): one demo per phone and per email, a few per IP a day,
 * and a daily cap for the whole site.
 *
 * The workspace sends nothing to anyone (its only user is a removed
 * placeholder, so no team mail has a recipient, and candidates are never
 * messaged automatically) and is erased a day later. The booking stays, as the
 * sales lead, with a copy of how the interview went.
 */

export const DEMO_TTL_MS = 24 * 3_600_000;

function intEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** The demo's limits; environment overrides for a launch day or an abuse spike. */
export function demoLimits() {
  return {
    perIpPerDay: intEnv("DEMO_PER_IP_PER_DAY", 3),
    dailyCap: intEnv("DEMO_DAILY_CAP", 50),
  };
}

export function demoEnabled(): boolean {
  return process.env.DEMO_DISABLED !== "true";
}

/** Pratibha's interview line, as the wizard shows it. */
export function interviewNumber(): string {
  return setting<string>("calls.number") || "+918031705255";
}

// --- Skills -----------------------------------------------------------------

export interface SkillSuggestion {
  mustHaves: string[];
  goodToHaves: string[];
}

const cleanList = (v: unknown, max: number) =>
  (Array.isArray(v) ? v : [])
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.trim().replace(/\s+/g, " ").slice(0, 60))
    .filter(Boolean)
    .slice(0, max);

/**
 * Skills a hiring manager would ask for in this role, for the visitor to pick
 * from. A short structured answer from the model; anything malformed comes
 * back as empty lists, and the visitor types their own.
 */
export async function suggestSkills(role: string): Promise<SkillSuggestion> {
  if (isMockMode()) {
    return { mustHaves: ["Communication", "Problem solving", `${role} fundamentals`], goodToHaves: ["Team leadership"] };
  }
  const { response } = await aiComplete({
    maxTokens: 400,
    messages: [
      {
        role: "user",
        content:
          `A company in India is hiring for this role: "${role}".\n` +
          `List the skills a hiring manager would screen for. Reply with JSON only, no prose:\n` +
          `{"mustHaves": [5 to 6 short skill names], "goodToHaves": [3 to 4 short skill names]}\n` +
          `Each skill is 1 to 4 words. If the role text is not a real job title, reply {"mustHaves": [], "goodToHaves": []}.`,
      },
    ],
  });
  const text = extractText(response.content);
  try {
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    return { mustHaves: cleanList(json.mustHaves, 6), goodToHaves: cleanList(json.goodToHaves, 4) };
  } catch {
    return { mustHaves: [], goodToHaves: [] };
  }
}

// --- Booking ----------------------------------------------------------------

export interface DemoInput {
  name: string;
  email: string;
  phone: string;
  company?: string | null;
  role: string;
  mustHaves: string[];
  goodToHaves: string[];
}

/** Enforce the cost limits. Throws a 429 the wizard shows as it stands. */
async function checkLimits(phone: string, email: string, ip: string | null) {
  const { perIpPerDay, dailyCap } = demoLimits();
  const dayAgo = new Date(Date.now() - 86_400_000);

  // One interview per person: a phone or email whose demo already reached a
  // completed interview is turned away. An abandoned booking is not held
  // against them; it is expired and they start again.
  const previous = await adminPrisma.demoBooking.findMany({
    where: { OR: [{ phone }, { email }] },
    select: { id: true, status: true },
  });
  if (previous.some((b) => b.status === "completed")) {
    throw new AppError("DEMO_USED", "You've already had a demo interview with this phone number or email. Write to us and we'll set up a proper trial.", 409);
  }

  const [fromIp, today] = await Promise.all([
    ip ? adminPrisma.demoBooking.count({ where: { ip, createdAt: { gte: dayAgo } } }) : 0,
    adminPrisma.demoBooking.count({ where: { createdAt: { gte: dayAgo } } }),
  ]);
  if (fromIp >= perIpPerDay) {
    throw new AppError("DEMO_LIMIT", "That's the most demos we can run from one connection today. Please try again tomorrow.", 429);
  }
  if (today >= dailyCap) {
    throw new AppError("DEMO_LIMIT", "Today's demo slots are all taken. Please try again tomorrow, or write to us for a walkthrough.", 429);
  }

  // Abandoned earlier attempts by the same person make way for this one.
  const stale = previous.filter((b) => b.status !== "completed" && b.status !== "expired").map((b) => b.id);
  if (stale.length) await expireBookings(stale);
}

async function draftJd(input: DemoInput): Promise<string> {
  const template = await adminPrisma.promptTemplate.findFirst({
    where: { key: "jd_generation" as never, active: true },
    orderBy: { version: "desc" },
  });
  const vars = {
    title: input.role,
    location: "Not specified",
    experienceRange: "Not specified",
    salaryBand: "",
    mustHaves: input.mustHaves.join(", ") || "None",
    goodToHaves: input.goodToHaves.join(", ") || "None",
    notes: input.company ? `The company is ${input.company}.` : "",
  };
  if (isMockMode() || !template) {
    return `## ${input.role}\n\n### Must-haves\n\n${input.mustHaves.map((s) => `- ${s}`).join("\n") || "- To be defined"}\n\n### Good to have\n\n${input.goodToHaves.map((s) => `- ${s}`).join("\n") || "- None"}`;
  }
  const { response } = await aiComplete({
    maxTokens: 2048,
    messages: [{ role: "user", content: renderTemplate(template.body, vars) }],
  });
  return extractText(response.content).trim();
}

/**
 * Make the demo: limits, the JD (the slow part, before any write), then the
 * workspace, job, approved JD and booking in one transaction.
 */
export async function createDemo(input: DemoInput, ip: string | null) {
  if (!demoEnabled()) throw new AppError("DEMO_OFF", "Live demos are paused right now. Please write to us for a walkthrough.", 503);

  const phone = normalizePhoneE164(input.phone);
  if (!phone) throw new ValidationError("Enter a mobile number we can recognise, like 98765 43210.");
  const email = input.email.trim().toLowerCase();

  await checkLimits(phone, email, ip);
  // The number's WhatsApp code, when the admin panel asks for one: checked
  // before the model writes anything, used up once it has.
  await assertPhoneVerified(phone);

  const bodyMd = await draftJd(input);
  await claimVerifiedOtp(phone);
  const starter = await currentPlan("starter");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + DEMO_TTL_MS);
  const token = randomBytes(24).toString("hex");
  const tag = randomBytes(4).toString("hex");

  const booking = await adminPrisma.$transaction(async (db) => {
    const tenant = await db.tenant.create({
      data: {
        name: input.company?.trim() || "Pratibha demo",
        slug: `demo-${tag}`,
        planId: starter?.id ?? PLANS.starter.id,
        status: "trial",
        // The trial's own allowances cover one interview and one screening.
        trialEndsAt: expiresAt,
        isDemo: true,
      },
    });

    // A job needs an author, and team mail needs a recipient. This user is
    // the first and, being removed and unreachable, never the second.
    const owner = await db.user.create({
      data: {
        tenantId: tenant.id,
        email: `demo-${tag}@demo.pratibha.invalid`,
        name: "Pratibha demo",
        role: "owner",
        removedAt: now,
      },
    });

    await db.interviewProtocol.create({
      data: { tenantId: tenant.id, jobId: null, instructionText: defaultProtocolInstruction(settingText), version: 1 },
    });
    await db.usageMeter.create({
      data: {
        tenantId: tenant.id,
        period: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
        interviewsUsed: 0,
        screeningsUsed: 0,
      },
    });

    // No call windows: open around the clock, inside the line's own hours.
    const job = await db.job.create({
      data: {
        tenantId: tenant.id,
        slug: slugify(input.role) || "role",
        title: input.role,
        status: "open",
        mustHaves: input.mustHaves,
        goodToHaves: input.goodToHaves,
        createdBy: owner.id,
      },
    });
    // Approved on creation: the call needs an approved JD, and the visitor
    // has seen this one before they upload their CV.
    await db.jobDescription.create({
      data: { jobId: job.id, version: 1, bodyMd, generatedBy: "ai", approvedBy: owner.id, approvedAt: now },
    });

    return db.demoBooking.create({
      data: {
        token,
        name: input.name.trim(),
        email,
        phone,
        company: input.company?.trim() || null,
        roleTitle: input.role.trim(),
        mustHaves: input.mustHaves,
        goodToHaves: input.goodToHaves,
        ip,
        tenantId: tenant.id,
        jobId: job.id,
        expiresAt,
      },
    });
  });

  // The team hears of every booking, as with the contact form. Never blocks
  // the visitor: the booking is saved and shown in the admin panel regardless.
  void notifyDemoBooked(booking);

  return { token: booking.token, role: booking.roleTitle, jd: bodyMd };
}

async function notifyDemoBooked(b: { id: string; name: string; email: string; phone: string; company: string | null; roleTitle: string; mustHaves: unknown; goodToHaves: unknown }) {
  const list = (v: unknown) => (Array.isArray(v) && v.length ? v.map(String).join(", ") : "None");
  const body = [
    "Someone booked a live demo call on pratibha.tech.",
    "",
    `Name: ${b.name}`,
    `Email: ${b.email}`,
    `Phone: ${b.phone}`,
    `Company: ${b.company ?? "-"}`,
    `Role they are hiring for: ${b.roleTitle}`,
    `Must-haves: ${list(b.mustHaves)}`,
    `Good to have: ${list(b.goodToHaves)}`,
    "",
    "The call, transcript and report appear under Demos in the admin panel.",
  ].join("\n");
  await sendEmail({
    kind: "demo_booked",
    to: settingText("brand.forms_email", "info@pratibha.tech"),
    subject: `Live demo booked: ${b.name}${b.company ? ` · ${b.company}` : ""} · ${b.roleTitle}`,
    body,
    replyTo: b.email,
    dedupeKey: `demo_booked:${b.id}`,
  }).catch((err) => console.error("[demo] could not email the team", err));
}

async function bookingByToken(token: string) {
  if (!/^[a-f0-9]{48}$/.test(token)) return null;
  return adminPrisma.demoBooking.findUnique({ where: { token } });
}

/**
 * The visitor's CV, as the demo job's one candidate. The phone, email and
 * name are the booking's, not whatever the CV says: Pratibha recognises them
 * by the number they call from, then confirms the email.
 */
export async function attachCv(token: string, file: File) {
  const booking = await bookingByToken(token);
  if (!booking || !booking.tenantId || !booking.jobId) throw new AppError("NOT_FOUND", "This demo was not found. Start a new one from the homepage.", 404);
  if (booking.status === "expired" || booking.expiresAt <= new Date()) {
    throw new AppError("DEMO_EXPIRED", "This demo has expired. Start a new one from the homepage.", 410);
  }
  if (booking.candidateId) throw new AppError("CONFLICT", "Your CV is already in. Call Pratibha now.", 409);

  const tenantId = booking.tenantId;
  const tx = <T,>(cb: (db: never) => Promise<T>) => withTenant(tenantId, cb as never) as Promise<T>;
  const owner = await adminPrisma.user.findFirst({ where: { tenantId }, select: { id: true } });
  const result = await ingestCvFile(tenantId, booking.jobId, file, owner?.id ?? "demo", tx as never);
  if (result.status === "failed" || !result.candidateId) {
    throw new ValidationError(result.error ?? "We could not read that file. Try a PDF or Word document.");
  }

  await adminPrisma.$transaction([
    adminPrisma.candidate.update({
      where: { id: result.candidateId },
      data: { phoneE164: booking.phone, email: booking.email, name: booking.name },
    }),
    adminPrisma.demoBooking.update({ where: { id: booking.id }, data: { candidateId: result.candidateId, status: "cv_uploaded" } }),
  ]);

  // Screening gives Pratibha the gaps to probe on the call. Not awaited: the
  // visitor can dial straight away, and an interview without it still works.
  void screenDemoCandidate(tenantId, result.candidateId).catch((err) =>
    console.error("[demo] screening failed", err instanceof Error ? err.message : err)
  );

  return { number: interviewNumber(), phone: booking.phone };
}

async function screenDemoCandidate(tenantId: string, candidateId: string) {
  const tenant = await adminPrisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, include: { plan: true } });
  const trial = await currentTrial();
  await screenCandidate({
    tenant: { ...tenant, trial } as never,
    candidateId,
    actorId: "ai",
    tx: (<T,>(cb: (db: never) => Promise<T>) => withTenant(tenantId, cb as never) as Promise<T>) as never,
  });
}

// --- Status and report --------------------------------------------------------

type Stage = "details" | "awaiting_cv" | "awaiting_call" | "on_call" | "scoring" | "done" | "call_ended" | "expired";

interface ReportView {
  score: number | null;
  recommendation: string | null;
  verdict: string | null;
  summary: string | null;
  strengths: string[];
  concerns: string[];
  questions: Array<{ question: string; answer: string }>;
}

function reportView(report: {
  overallScore: number;
  recommendation: string;
  recommendationScore: number | null;
  recommendationVerdict: string | null;
  jdFitSummary: string | null;
  strengths: string[];
  concerns: string[];
  questionAnswers: Prisma.JsonValue | null;
}): ReportView {
  const qa = Array.isArray(report.questionAnswers) ? report.questionAnswers : [];
  return {
    score: report.recommendationScore ?? report.overallScore,
    recommendation: report.recommendation,
    verdict: report.recommendationVerdict,
    summary: report.jdFitSummary,
    strengths: report.strengths.slice(0, 6),
    concerns: report.concerns.slice(0, 6),
    // The interview's question and answer pairs, as the portal's report shows them.
    questions: qa
      .slice(0, 8)
      .map((q) => {
        const row = (q ?? {}) as Record<string, unknown>;
        return { question: String(row.question ?? "").slice(0, 300), answer: String(row.answer ?? "").slice(0, 600) };
      })
      .filter((q) => q.question),
  };
}

/**
 * Where the visitor's demo stands, for the wizard to poll. Reaching a report
 * copies it onto the booking, so the lead keeps it after the workspace goes.
 */
export async function demoStatus(token: string) {
  const booking = await bookingByToken(token);
  if (!booking) return null;
  const base = { role: booking.roleTitle, number: interviewNumber(), phone: booking.phone };

  if (booking.report) {
    return { ...base, stage: "done" as Stage, report: booking.report as unknown as ReportView };
  }
  if (booking.status === "expired" || !booking.tenantId) return { ...base, stage: "expired" as Stage };
  if (!booking.candidateId) return { ...base, stage: "awaiting_cv" as Stage };

  const call = await adminPrisma.interviewCall.findFirst({
    where: { candidateId: booking.candidateId },
    orderBy: { startedAt: "desc" },
    include: { assessmentReport: true },
  });
  if (!call) return { ...base, stage: "awaiting_call" as Stage };
  if (!call.endedAt) return { ...base, stage: "on_call" as Stage };

  if (call.assessmentReport) {
    const report = reportView(call.assessmentReport);
    await adminPrisma.demoBooking.update({
      where: { id: booking.id },
      data: {
        status: "completed",
        callStatus: call.status,
        record: ((await demoRecord(booking)) ?? undefined) as Prisma.InputJsonValue | undefined,
        score: report.score,
        recommendation: report.recommendation,
        report: report as unknown as Prisma.InputJsonValue,
      },
    });
    return { ...base, stage: "done" as Stage, report };
  }
  if (call.status === "completed") return { ...base, stage: "scoring" as Stage };

  // Dropped, declined, out of hours: they can simply call again.
  if (booking.callStatus !== call.status) {
    await adminPrisma.demoBooking.update({ where: { id: booking.id }, data: { callStatus: call.status } });
  }
  return { ...base, stage: "call_ended" as Stage, callStatus: call.status };
}

// --- The record ---------------------------------------------------------------

/**
 * Everything the demo produced, for the admin panel's demo page: the JD, the
 * CV summary and every call with its transcript, answers and report
 * (@pratibha/shared demoRecord). Null once the workspace is already gone.
 */
export async function demoRecord(b: { tenantId: string | null; jobId: string | null; candidateId: string | null }) {
  if (!b.tenantId) return null;
  const [jd, candidate, calls] = await Promise.all([
    b.jobId
      ? adminPrisma.jobDescription.findFirst({ where: { jobId: b.jobId }, orderBy: { version: "desc" }, select: { bodyMd: true } })
      : null,
    b.candidateId ? adminPrisma.candidate.findUnique({ where: { id: b.candidateId }, select: { name: true, cvParsed: true } }) : null,
    b.candidateId
      ? adminPrisma.interviewCall.findMany({ where: { candidateId: b.candidateId }, orderBy: { startedAt: "asc" }, select: DEMO_CALL_SELECT })
      : [],
  ]);
  if (!jd && !candidate && !calls.length) return null;
  return buildDemoRecord({ jd, candidate, calls: calls as never });
}

// --- Cleanup ------------------------------------------------------------------

/**
 * Close bookings and hand their workspaces to the admin panel's hourly
 * erasure: status deleted_pending with the hold already up. That also stops
 * any further call, since a held workspace is paused.
 */
async function expireBookings(ids: string[]) {
  const bookings = await adminPrisma.demoBooking.findMany({ where: { id: { in: ids } } });
  for (const b of bookings) {
    // One last look for a report, so the lead keeps it.
    if (b.status !== "completed" && b.candidateId) await demoStatus(b.token).catch(() => null);
    // And the whole demo, calls and transcripts included, before it is erased.
    const record = await demoRecord(b).catch((err) => {
      console.error(`[demo] could not keep the record of ${b.id}`, err);
      return null;
    });
    if (record) await adminPrisma.demoBooking.update({ where: { id: b.id }, data: { record: record as unknown as Prisma.InputJsonValue } });
    if (b.tenantId) {
      await adminPrisma.tenant.updateMany({
        where: { id: b.tenantId, isDemo: true, status: { notIn: ["deleted_pending", "deleted"] } },
        data: { status: "deleted_pending", deletionHoldUntil: new Date(), statusChangedBy: "system", statusChangedAt: new Date() },
      });
    }
  }
  await adminPrisma.demoBooking.updateMany({
    where: { id: { in: ids }, status: { not: "completed" } },
    data: { status: "expired" },
  });
}

let sweeping = false;

/** Hourly: demos older than a day are closed and their workspaces erased. */
export async function runDemoCleanup(now: Date = new Date()): Promise<number> {
  if (sweeping) return 0;
  sweeping = true;
  try {
    const due = await adminPrisma.demoBooking.findMany({
      where: { expiresAt: { lte: now }, tenantId: { not: null } },
      select: { id: true, tenantId: true },
      take: 100,
    });
    const live = await adminPrisma.tenant.findMany({
      where: { id: { in: due.map((d) => d.tenantId!) }, status: { notIn: ["deleted_pending", "deleted"] } },
      select: { id: true },
    });
    const ids = due.filter((d) => live.some((t) => t.id === d.tenantId)).map((d) => d.id);
    if (ids.length) await expireBookings(ids);
    return ids.length;
  } finally {
    sweeping = false;
  }
}

/** The caller's address, from the proxy in front of the portal. */
export function clientIp(headers: Headers): string | null {
  const real = headers.get("x-real-ip");
  if (real) return real.trim();
  const fwd = headers.get("x-forwarded-for");
  return fwd ? fwd.split(",")[0].trim() : null;
}

