import { describe, expect, it } from "vitest";
import type { Issue, ScheduledWakeup } from "../src/types";
import {
  collectUpcomingWakeups,
  formatNextWakeupChipText,
  formatNextWakeupRelative,
  formatNextWakeupTooltip,
  formatRecurrenceLabel,
  getNextProjectWakeup,
  summarizeScheduledTaskLabel,
  WAKEUP_GRACE_PAST_MS,
} from "../src/lib/wakeup";

const makeIssue = (
  overrides: Partial<
    Pick<
      Issue,
      "id" | "number" | "title" | "status" | "assigneeType" | "nextWakeAt"
    >
  > = {},
): Pick<
  Issue,
  "id" | "number" | "title" | "status" | "assigneeType" | "nextWakeAt"
> => ({
  id: "iss_1",
  number: 13,
  title: "Launch a profitable Meta video ad campaign",
  status: "open",
  assigneeType: "bot",
  nextWakeAt: null,
  ...overrides,
});

describe("scheduled wakeups", () => {
  it("merges open bot-assigned issues and scheduled tasks in chronological order", () => {
    const now = Date.UTC(2026, 11, 11, 12, 0, 0);
    const issues = [
      makeIssue({
        id: "iss_late",
        number: 13,
        title: "Check ad performance",
        nextWakeAt: now + 6 * 3600_000,
      }),
      makeIssue({
        id: "iss_closed",
        number: 9,
        status: "closed",
        nextWakeAt: now + 1 * 3600_000,
      }),
      makeIssue({
        id: "iss_human",
        number: 10,
        assigneeType: "human",
        nextWakeAt: now + 1 * 3600_000,
      }),
      makeIssue({
        id: "iss_stale",
        number: 11,
        nextWakeAt: now - WAKEUP_GRACE_PAST_MS - 60_000,
      }),
      makeIssue({
        id: "iss_due_now",
        number: 14,
        title: "Verify deploy finished",
        nextWakeAt: now - 30_000,
      }),
    ];
    const tasks: ScheduledWakeup[] = [
      {
        id: "task:1",
        at: now + 2 * 3600_000,
        source: "task",
        label: "Daily Meta Ads check",
        issueNumber: null,
        recurrence: "Daily",
      },
    ];

    const list = collectUpcomingWakeups(issues, tasks, now);
    expect(list.map((w) => w.id)).toEqual([
      "issue:iss_due_now",
      "task:1",
      "issue:iss_late",
    ]);

    const next = getNextProjectWakeup(issues, tasks, now);
    expect(next?.id).toBe("issue:iss_due_now");
    expect(formatNextWakeupRelative(next!.at, now)).toBe("soon");
    expect(formatNextWakeupChipText(next!, now)).toBe("Next wakeup soon");
  });

  it("picks an earlier scheduled task ahead of a later issue follow-up", () => {
    const now = Date.UTC(2026, 11, 11, 12, 0, 0);
    const issues = [
      makeIssue({
        id: "iss_12",
        number: 12,
        title: "Grow Berlin users",
        nextWakeAt: now + 24 * 3600_000,
      }),
    ];
    const tasks: ScheduledWakeup[] = [
      {
        id: "task:gsc",
        at: now + 3 * 3600_000,
        source: "task",
        label: "Daily Google Search Console check",
        issueNumber: null,
        recurrence: "Daily",
      },
    ];

    const next = getNextProjectWakeup(issues, tasks, now);
    expect(next?.source).toBe("task");
    expect(formatNextWakeupChipText(next!, now)).toBe("Next wakeup in 3 hours");
    expect(formatNextWakeupTooltip(next!, now)).toContain(
      "Daily Google Search Console check",
    );
  });

  it("sanitizes raw task descriptions into plain-English labels", () => {
    expect(
      summarizeScheduledTaskLabel(
        "[agent prj_0b96ac49008f4610] Daily social-listening scan across X and Reddit. Call read_project_state(prj_0b96ac49008f4610) first.",
        "daily",
      ),
    ).toBe("Daily social-listening scan across X and Reddit");

    expect(
      summarizeScheduledTaskLabel(
        "Daily Google Search Console check & integration for Acme App (prj_a79b2eea32c843ad, sc-domain:acme.example.com). Call read_project_state first.",
        "daily",
      ),
    ).toBe("Daily Google Search Console check & integration for Acme App");

    expect(summarizeScheduledTaskLabel("", "daily")).toBe(
      "Daily scheduled check",
    );
    expect(summarizeScheduledTaskLabel(null, "weekly")).toBe(
      "Weekly scheduled check",
    );
  });

  it("formats recurrence rules cleanly", () => {
    expect(formatRecurrenceLabel("daily")).toBe("Daily");
    expect(formatRecurrenceLabel("weekly")).toBe("Weekly");
    expect(formatRecurrenceLabel("RRULE:FREQ=WEEKLY;BYDAY=MO,TH")).toBe(
      "Mon & Thu",
    );
    expect(formatRecurrenceLabel(null)).toBeNull();
  });
});
