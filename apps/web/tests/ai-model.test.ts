import { beforeEach, describe, expect, it, vi } from "vitest";
import { sealSecret } from "@pratibha/shared/crypto";

process.env.EMAIL_SECRET_KEY = "b".repeat(64);

let row: Record<string, any> | null = null;
const sent: Array<Record<string, unknown>> = [];
const asked: string[] = [];

vi.mock("@pratibha/prisma", () => ({
  adminPrisma: {
    tenantAiConfig: {
      findUnique: async () => row,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(row!, data);
        return { ...row, tenant: { name: "Acme", slug: "acme" } };
      },
    },
    user: { findMany: async () => [{ id: "u1", email: "owner@example.com", notificationPrefs: null }] },
  },
}));
vi.mock("@/lib/email", () => ({ sendEmail: async (p: Record<string, unknown>) => { sent.push(p); return { ok: true }; } }));
vi.mock("@/lib/app-url", () => ({ appUrl: () => "https://pratibha.tech" }));
vi.mock("@pratibha/shared/ai", async (orig) => {
  const real = await orig<typeof import("@pratibha/shared/ai")>();
  return {
    ...real,
    clientCache: () => (target: { source: string; model: string }) => ({
      messages: {
        create: async () => {
          asked.push(`${target.source}:${target.model}`);
          if (target.source === "tenant") throw Object.assign(new Error("401 invalid x-api-key"), { status: 401 });
          return { content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } };
        },
      },
    }),
  };
});

const { aiComplete } = await import("@/lib/ai-model");

describe("portal AI with a workspace's own key", () => {
  beforeEach(() => {
    sent.length = 0;
    asked.length = 0;
    row = { provider: "gemini", model: "gemini-2.5-flash", apiKeySealed: sealSecret("AIzaTestKey123456"), enabled: true, failureNotifiedAt: null };
  });

  it("falls back to the platform model when the key fails, and emails once a day", async () => {
    const first = await aiComplete({ tenantId: "t1", maxTokens: 100, messages: [{ role: "user", content: "Write a JD" }] });
    expect(first.target.source).toBe("platform");
    expect(asked[0]).toBe("tenant:gemini-2.5-flash");
    expect(asked[1]).toMatch(/^platform:/);
    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toHaveLength(1);
    expect(String(sent[0].subject)).toContain("Google Gemini");
    expect(row!.lastError).toContain("401");

    await aiComplete({ tenantId: "t1", maxTokens: 100, messages: [{ role: "user", content: "Again" }] });
    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toHaveLength(1);
  });

  it("uses the platform model when the workspace switched its own off", async () => {
    row!.enabled = false;
    const out = await aiComplete({ tenantId: "t1", maxTokens: 100, messages: [{ role: "user", content: "x" }] });
    expect(out.target.source).toBe("platform");
    expect(asked).toHaveLength(1);
  });
});
