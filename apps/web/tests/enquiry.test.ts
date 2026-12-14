import { beforeEach, describe, expect, it, vi } from "vitest";

const store: Array<Record<string, unknown>> = [];
const sent: Array<Record<string, unknown>> = [];
let mailOk = true;

vi.mock("@pratibha/prisma", () => ({
  adminPrisma: {
    enquiry: {
      count: async ({ where }: { where: { ip: string } }) => store.filter((e) => e.ip === where.ip).length,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `e${store.length + 1}`, notified: false, ...data };
        store.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) =>
        Object.assign(store.find((e) => e.id === where.id)!, data),
    },
  },
}));
vi.mock("@/lib/email", () => ({
  sendEmail: async (payload: Record<string, unknown>) => {
    sent.push(payload);
    return { ok: mailOk };
  },
}));

import { POST } from "@/app/api/public/enquiry/route";

function post(body: unknown, ip = "1.2.3.4") {
  return POST(
    new Request("https://pratibha.tech/api/public/enquiry", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": ip },
      body: JSON.stringify(body),
    }) as never
  );
}

const form = {
  name: "Asha Rao",
  workEmail: "asha@acme.in",
  companyName: "Acme",
  intent: "Book a live demo",
  hiresPerYear: "6–20",
  message: "We hire 10 sales people a quarter.",
};

describe("the website contact form", () => {
  beforeEach(() => {
    store.length = 0;
    sent.length = 0;
    mailOk = true;
  });

  it("keeps the enquiry and emails the team, with the sender as reply-to", async () => {
    const res = await post(form);
    expect(res.status).toBe(201);
    expect(store[0]).toMatchObject({ name: "Asha Rao", email: "asha@acme.in", company: "Acme", notified: true });
    expect(sent[0]).toMatchObject({ kind: "enquiry_received", to: "info@pratibha.tech", replyTo: "asha@acme.in" });
    expect(String(sent[0].body)).toContain("We hire 10 sales people a quarter.");
  });

  it("keeps the enquiry even when the email cannot go out", async () => {
    mailOk = false;
    expect((await post(form)).status).toBe(201);
    expect(store[0].notified).toBe(false);
  });

  it("quietly drops what a bot sends", async () => {
    expect((await post({ ...form, website: "http://spam" })).status).toBe(201);
    expect(store).toHaveLength(0);
  });

  it("refuses a bad email, and a sixth message from one connection in a day", async () => {
    expect((await post({ ...form, workEmail: "nope" })).status).toBe(400);
    for (let i = 0; i < 5; i++) await post(form, "9.9.9.9");
    expect((await post(form, "9.9.9.9")).status).toBe(429);
  });
});
