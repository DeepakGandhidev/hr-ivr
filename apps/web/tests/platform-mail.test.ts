import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sealSecret } from "@pratibha/shared/crypto";
import { __resetSettingsRuntime, startSettings } from "@pratibha/shared/settings-runtime";
import { __resetPlatformMail, displayNameOf, platformMailRoute, sendPlatformMail } from "@pratibha/shared/platform-mail";
import { sendEmail } from "@/lib/email";

// vi.mock is hoisted above these imports, so the mail helper gets the fake transport.

const sent: Record<string, unknown>[] = [];
vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({
      sendMail: async (msg: Record<string, unknown>) => {
        sent.push(msg);
        return { messageId: "<m1@pratibha.tech>", response: "250 OK queued" };
      },
      verify: async () => true,
      close: () => {},
      on: () => {},
    }),
  },
}));

beforeAll(() => {
  process.env.EMAIL_SECRET_KEY = "d".repeat(64);
});
afterEach(() => {
  __resetSettingsRuntime();
  __resetPlatformMail();
  sent.length = 0;
  delete process.env.RESEND_API_KEY;
});

async function withMailbox(extra: Record<string, unknown> = {}) {
  const rows = {
    "messages.smtp_user": "info@pratibha.tech",
    "integrations.smtp_password": { sealed: sealSecret("mailbox-password"), last4: "word" },
    ...extra,
  };
  await startSettings({ app: "web", load: async () => Object.entries(rows).map(([key, value]) => ({ key, value })), intervalMs: 1e9 });
}

describe("which way Pratibha's email goes", () => {
  it("keeps today's behaviour until the mailbox is set up", () => {
    expect(platformMailRoute(false)).toBe("log");
    expect(platformMailRoute(true)).toBe("resend");
  });

  it("uses the mailbox once address and password are saved (Automatic)", async () => {
    await withMailbox();
    expect(platformMailRoute(true)).toBe("smtp");
  });

  it("honours an explicit choice", async () => {
    await withMailbox({ "messages.provider": "resend" });
    expect(platformMailRoute(true)).toBe("resend");
  });

  it("never sends through a half set-up mailbox", async () => {
    await startSettings({ app: "web", load: async () => [{ key: "messages.smtp_user", value: "info@pratibha.tech" }], intervalMs: 1e9 });
    expect(platformMailRoute(false)).toBe("log");
  });
});

describe("sending", () => {
  it("always sends from the mailbox, keeping the workspace's display name", async () => {
    await withMailbox();
    const result = await sendEmail({
      to: "candidate@example.com",
      subject: "Interview invite",
      body: "Hello",
      from: "Acme via Pratibha <acme@mail.pratibha.tech>",
      replyTo: "hr@acme.in",
    });
    expect(result).toMatchObject({ ok: true, route: "smtp", smtpResponse: "250 OK queued" });
    expect(sent[0]).toMatchObject({
      from: { name: "Acme via Pratibha", address: "info@pratibha.tech" },
      to: "candidate@example.com",
      replyTo: "hr@acme.in",
      text: "Hello",
    });
  });

  it("system email carries the product name", async () => {
    await withMailbox();
    await sendPlatformMail({ to: "a@b.com", subject: "s", text: "t" });
    expect(sent[0]!.from).toEqual({ name: "Pratibha", address: "info@pratibha.tech" });
  });

  it("a display name cannot inject header characters", async () => {
    await withMailbox();
    await sendPlatformMail({ to: "a@b.com", subject: "s", text: "t", fromName: 'Evil"\r\nBcc: x@y.com <' });
    expect(String((sent[0]!.from as { name: string }).name)).not.toMatch(/[\r\n"<>]/);
  });

  it("reads display names the way mail headers write them", () => {
    expect(displayNameOf("Acme via Pratibha <a@b.c>")).toBe("Acme via Pratibha");
    expect(displayNameOf('"Quoted, Name" <a@b.c>')).toBe("Quoted, Name");
    expect(displayNameOf("a@b.c")).toBeNull();
    expect(displayNameOf(undefined)).toBeNull();
  });
});
