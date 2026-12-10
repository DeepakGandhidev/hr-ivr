import { describe, expect, it } from "vitest";
import { buildDemoRecord } from "@pratibha/shared";

describe("the kept record of a demo", () => {
  it("keeps the JD, a CV summary and every call with its transcript and report", () => {
    const record = buildDemoRecord(
      {
        jd: { bodyMd: "## Sales Executive" },
        candidate: { name: "Guransh", cvParsed: { skills: ["Sales"], experience: "8 years", rawPreview: "the whole CV text" } },
        calls: [
          {
            id: "c1",
            startedAt: new Date("2026-12-09T12:54:52Z"),
            endedAt: new Date("2026-12-09T13:02:20Z"),
            status: "completed",
            language: "hi",
            recognised: true,
            callerNumber: "918800000000",
            billableMinutes: 7,
            practicalDetails: { noticePeriod: "30 days" },
            salaryMismatch: false,
            transcript: [
              { speaker: "pratibha", text: "Hello Guransh", atMs: 9145 },
              { speaker: "candidate", text: "Hindi chalega", atMs: 28508 },
              { speaker: "candidate", text: "" },
            ],
            assessmentReport: {
              overallScore: 72, recommendation: "advance", recommendationScore: 74, recommendationVerdict: "Strong seller",
              jdFitSummary: "Fits", interviewScore: 70, interviewScoreReasoning: "Clear", strengths: ["Targets"], concerns: [],
              dimensions: [], questionAnswers: [{ question: "Q", answer: "A" }], notableQuotes: [],
            },
          },
        ],
      },
      new Date("2026-12-10T12:00:00Z")
    );

    expect(record.jd).toBe("## Sales Executive");
    expect(record.cv).toEqual({ name: "Guransh", skills: ["Sales"], experience: "8 years", employers: null, education: null });
    expect(JSON.stringify(record)).not.toContain("the whole CV text");
    expect(record.calls[0].durationSeconds).toBe(448);
    expect(record.calls[0].transcript).toEqual([
      { speaker: "pratibha", text: "Hello Guransh", atMs: 9145 },
      { speaker: "candidate", text: "Hindi chalega", atMs: 28508 },
    ]);
    expect(record.calls[0].report?.recommendationScore).toBe(74);
  });
});
