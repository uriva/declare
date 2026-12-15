import { describe, expect, it } from "vitest";
import { buildDirectWakePayload } from "../worker/lib/orchestrator";

describe("buildDirectWakePayload", () => {
  it("builds a manual ping payload when prompt is empty or whitespace", () => {
    const res = buildDirectWakePayload({
      actorEmail: "owner@example.com",
      prompt: "   \n  ",
    });
    expect(res.reason).toBe("Manual ping");
    expect(res.taskDescription).toContain("Manual ping from owner@example.com");
    expect(res.eventMetadata).toEqual({ requestedBy: "owner@example.com" });
  });

  it("frames direct user requests cleanly and preserves full multiline text", () => {
    const prompt = "Check #11 status\n\nAnd add a conversion funnel widget.";
    const res = buildDirectWakePayload({
      actorEmail: "alice@example.com",
      prompt,
    });
    expect(res.reason).toBe(
      "Request: Check #11 status And add a conversion funnel widget.",
    );
    expect(res.taskDescription).toContain(
      "Direct request from alice@example.com",
    );
    expect(res.taskDescription).toContain(prompt);
    expect(res.eventMetadata).toEqual({
      requestedBy: "alice@example.com",
      prompt,
    });
  });

  it("truncates long single-line reasons while keeping the full prompt intact", () => {
    const longPrompt = "A".repeat(250);
    const res = buildDirectWakePayload({
      actorEmail: "owner@example.com",
      prompt: longPrompt,
    });
    expect(res.reason.length).toBeLessThanOrEqual(140);
    expect(res.reason.endsWith("...")).toBe(true);
    expect(res.taskDescription).toContain(longPrompt);
    expect(res.eventMetadata.prompt).toBe(longPrompt);
  });
});
