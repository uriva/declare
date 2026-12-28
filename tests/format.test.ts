import { describe, expect, it } from "vitest";
import {
  formatAssigneeLabel,
  formatDurationHours,
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../src/lib/format";

describe("formatUserHandle", () => {
  it("strips the domain from email addresses", () => {
    expect(formatUserHandle("owner@example.com")).toBe("owner");
    expect(formatUserHandle("  alice@example.org  ")).toBe("alice");
  });

  it("normalizes legacy coordinator label to claire while leaving other labels unchanged", () => {
    expect(formatUserHandle("coordinator")).toBe("claire");
    expect(formatUserHandle("Coordinator")).toBe("claire");
    expect(formatUserHandle("coordinator@example.com")).toBe("coordinator");
    expect(formatUserHandle("Claire")).toBe("Claire");
    expect(formatUserHandle("verifier")).toBe("verifier");
    expect(formatUserHandle("bot:infisical-secret-verify")).toBe(
      "bot:infisical-secret-verify",
    );
    expect(formatUserHandle("system")).toBe("system");
    expect(formatUserHandle("@handle")).toBe("@handle");
  });
});

describe("formatAssigneeLabel", () => {
  const now = 1_700_000_000_000;

  it("shows relative future wake time for Claire in minutes, hours, or days", () => {
    expect(formatDurationHours(0.5)).toBe("30m");
    expect(formatDurationHours(1)).toBe("1 hour");
    expect(formatDurationHours(6)).toBe("6 hours");
    expect(formatDurationHours(24)).toBe("24 hours");
    expect(formatDurationHours(72)).toBe("3 days");

    expect(
      formatAssigneeLabel("bot", "Claire", now + 30 * 60_000, now),
    ).toBe("Claire in 30m");
    expect(
      formatAssigneeLabel("bot", "Claire", now + 6 * 3600_000, now),
    ).toBe("Claire in 6 hours");
    expect(
      formatAssigneeLabel("bot", "Claire", now + 72 * 3600_000, now),
    ).toBe("Claire in 3 days");
  });

  it("shows plain assignee when no future wake is scheduled or assigned to human", () => {
    expect(formatAssigneeLabel("bot", "Claire", null, now)).toBe("Claire");
    expect(formatAssigneeLabel("bot", "Claire", now - 1000, now)).toBe("Claire");
    expect(
      formatAssigneeLabel("human", "owner@example.com", now + 3600_000, now),
    ).toBe("owner");
  });
});

describe("formatTimestamp", () => {
  it("shows time only on the same calendar day and adds date for earlier days", () => {
    const now = new Date(2026, 11, 9, 14, 30, 0).getTime();
    const earlierToday = new Date(2026, 11, 9, 9, 15, 0).getTime();
    const yesterday = new Date(2026, 11, 8, 19, 40, 0).getTime();
    const lastYear = new Date(2025, 11, 8, 19, 40, 0).getTime();

    const todayStr = formatTimestamp(earlierToday, now);
    const yesterdayStr = formatTimestamp(yesterday, now);
    const lastYearStr = formatTimestamp(lastYear, now);

    expect(todayStr).not.toContain("Dec");
    expect(yesterdayStr).toContain("Dec");
    expect(yesterdayStr).not.toContain("2026");
    expect(lastYearStr).toContain("2025");
    expect(formatFullTimestamp(earlierToday)).toContain("2026");
  });
});
