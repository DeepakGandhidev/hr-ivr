import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sealSecret } from "@pratibha/shared/crypto";
import { __resetSettingsRuntime, startSettings } from "@pratibha/shared/settings-runtime";
import { __resetDemoOtpReadiness, assertPhoneVerified, claimVerifiedOtp, sendDemoOtp, verifyDemoOtp } from "@/lib/demo-otp";

/** An in-memory demo_otps table, and the one demo_bookings lookup the code makes. */
const otps: Array<Record<string, any>> = [];
const completedPhones = new Set<string>();
const sent: Array<{ to: string; params: string[] }> = [];
let sendOk = true;

const matches = (row: Record<string, any>, where: Record<string, any>) =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("gte" in v) return row[k] && row[k] >= v.gte;
      if ("lt" in v) return row[k] < v.lt;
    }
    return v === null ? row[k] == null : row[k] === v;
  });
const newest = (rows: Array<Record<string, any>>) => [...rows].sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;

vi.mock("@pratibha/prisma", () => ({
  adminPrisma: {
    demoBooking: {
      findFirst: async ({ where }: any) => (completedPhones.has(where.phone) ? { id: "b1" } : null),
    },
    demoOtp: {
      findFirst: async ({ where }: any) => newest(otps.filter((r) => matches(r, where))),
      count: async ({ where }: any) => otps.filter((r) => matches(r, where)).length,
      create: async ({ data }: any) => {
        const row = { id: `o${otps.length + 1}`, attempts: 0, createdAt: new Date(), verifiedAt: null, usedAt: null, ...data };
        otps.push(row);
        return row;
      },
      delete: async ({ where }: any) => otps.splice(otps.findIndex((r) => r.id === where.id), 1)[0],
      update: async ({ where, data }: any) => Object.assign(otps.find((r) => r.id === where.id)!, data),
      updateMany: async ({ where, data }: any) => {
        const hit = otps.filter((r) => matches(r, where));
        for (const r of hit) {
          for (const [k, v] of Object.entries(data)) r[k] = (v as any)?.increment ? r[k] + (v as any).increment : v;
        }
        return { count: hit.length };
      },
    },
  },
}));
vi.mock("@/lib/whatsapp", () => ({
  sendWhatsApp: async (m: { to: string; params: string[] }) => {
    sent.push(m);
    return sendOk ? { ok: true, status: "sent" } : { ok: false, status: "failed", error: "template missing" };
  },
}));

// Meta's template list: what the demo asks about before it sends a code.
let metaStatus: string | null = "APPROVED";
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (init?.method === "POST") return new Response(JSON.stringify({ id: "9", status: "PENDING" }), { status: 200 });
  const data = metaStatus ? [{ name: "pratibha_demo_otp", status: metaStatus, language: "en" }] : [];
  return new Response(JSON.stringify({ data }), { status: 200 });
});
vi.stubGlobal("fetch", fetchMock);



beforeAll(() => {
  process.env.EMAIL_SECRET_KEY = "e".repeat(64);
});
beforeEach(() => {
  otps.length = 0;
  sent.length = 0;
  completedPhones.clear();
  sendOk = true;
  metaStatus = "APPROVED";
  fetchMock.mockClear();
  __resetDemoOtpReadiness();
});
afterEach(() => __resetSettingsRuntime());

async function settings(otpOn: boolean) {
  const rows = {
    "whatsapp.phone_number_id": "106540352242922",
    "whatsapp.waba_id": "102290129340398",
    "integrations.whatsapp_token": { sealed: sealSecret("EAAG-token"), last4: "oken" },
    "whatsapp.send.demo_otp": otpOn,
  };
  await startSettings({ app: "web", load: async () => Object.entries(rows).map(([key, value]) => ({ key, value })), intervalMs: 1e9 });
}

const lastCode = () => sent[sent.length - 1]!.params[0]!;

describe("the live demo's WhatsApp code", () => {
  it("is not asked for until switched on in the admin panel", async () => {
    await settings(false);
    expect(await sendDemoOtp("98765 43210", "1.2.3.4")).toEqual({ required: false, phone: "+919876543210" });
    expect(sent).toHaveLength(0);
    await expect(claimVerifiedOtp("+919876543210")).resolves.toBeUndefined();
  });

  it("submits the template to Meta itself, and lets nobody past without a code meanwhile", async () => {
    await settings(true);
    metaStatus = null;
    await expect(sendDemoOtp("9876543210", null)).rejects.toThrow(/being set up/);
    const submitted = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(submitted?.[0]).toBe("https://graph.facebook.com/v23.0/102290129340398/message_templates");
    expect(JSON.parse(String(submitted?.[1]?.body))).toMatchObject({ name: "pratibha_demo_otp", category: "AUTHENTICATION" });
    expect(sent).toHaveLength(0);
    await expect(assertPhoneVerified("+919876543210")).rejects.toThrow(/verify your mobile/);

    __resetDemoOtpReadiness();
    metaStatus = "PENDING";
    await expect(sendDemoOtp("9876543210", null)).rejects.toThrow(/being set up/);

    __resetDemoOtpReadiness();
    metaStatus = "APPROVED";
    expect((await sendDemoOtp("9876543210", null)).required).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("sends a 6-digit code, stores only its hash, and lets exactly one demo through", async () => {
    await settings(true);
    const res = await sendDemoOtp("98765 43210", "1.2.3.4");
    expect(res).toMatchObject({ required: true, phone: "+919876543210", resendAfter: 60 });
    expect(lastCode()).toMatch(/^\d{6}$/);
    expect(JSON.stringify(otps)).not.toContain(lastCode());

    await expect(assertPhoneVerified("+919876543210")).rejects.toThrow(/verify your mobile/);
    await expect(verifyDemoOtp("+91 98765 43210", lastCode())).resolves.toEqual({ verified: true, phone: "+919876543210" });
    await expect(assertPhoneVerified("+919876543210")).resolves.toBeUndefined();
    await claimVerifiedOtp("+919876543210");
    await expect(claimVerifiedOtp("+919876543210")).rejects.toThrow(/verify your mobile/);
  });

  it("stops working after five wrong codes", async () => {
    await settings(true);
    await sendDemoOtp("9876543210", null);
    const wrong = lastCode() === "000000" ? "111111" : "000000";
    await expect(verifyDemoOtp("9876543210", wrong)).rejects.toThrow(/4 tries left/);
    for (let i = 0; i < 4; i++) await verifyDemoOtp("9876543210", wrong).catch(() => {});
    await expect(verifyDemoOtp("9876543210", lastCode())).rejects.toThrow(/Too many wrong tries/);
  });

  it("refuses an expired code", async () => {
    await settings(true);
    await sendDemoOtp("9876543210", null);
    otps[0]!.expiresAt = new Date(Date.now() - 1000);
    await expect(verifyDemoOtp("9876543210", lastCode())).rejects.toThrow(/expired/);
  });

  it("makes them wait a minute between codes", async () => {
    await settings(true);
    await sendDemoOtp("9876543210", null);
    await expect(sendDemoOtp("9876543210", null)).rejects.toThrow(/wait \d+ seconds/);
  });

  it("forgets a code WhatsApp could not deliver, so they can ask again at once", async () => {
    await settings(true);
    sendOk = false;
    await expect(sendDemoOtp("9876543210", null)).rejects.toThrow(/couldn't send the code/);
    expect(otps).toHaveLength(0);
  });

  it("turns away a number that already had its demo before sending anything", async () => {
    await settings(true);
    completedPhones.add("+919876543210");
    await expect(sendDemoOtp("9876543210", null)).rejects.toThrow(/already had a demo/);
    expect(sent).toHaveLength(0);
  });
});
