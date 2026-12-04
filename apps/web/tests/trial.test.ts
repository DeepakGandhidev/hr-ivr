import { describe, expect, it } from "vitest";
import { trialHasEnded } from "@/lib/trial";

const now = new Date("2026-12-04T10:00:00Z");
const ended = new Date("2026-12-04T09:59:00Z");
const running = new Date("2026-12-18T10:00:00Z");

describe("the free plan's end", () => {
  it("ends a trial whose last day has passed", () => {
    expect(trialHasEnded({ id: "t", status: "trial", trialEndsAt: ended }, now)).toBe(true);
  });

  it("leaves a trial with days left", () => {
    expect(trialHasEnded({ id: "t", status: "trial", trialEndsAt: running }, now)).toBe(false);
  });

  it("never ends a paying, paused or unpaid workspace", () => {
    for (const status of ["active", "past_due", "suspended", "pending_payment"]) {
      expect(trialHasEnded({ id: "t", status, trialEndsAt: ended }, now), status).toBe(false);
    }
  });

  it("leaves homepage demos to their own one-day cleanup", () => {
    expect(trialHasEnded({ id: "t", status: "trial", trialEndsAt: ended, isDemo: true }, now)).toBe(false);
  });

  it("leaves a trial with no end date alone", () => {
    expect(trialHasEnded({ id: "t", status: "trial", trialEndsAt: null }, now)).toBe(false);
  });
});
