import { afterEach, describe, expect, it, vi } from "vitest";
import {
  captureServerEvent,
  DEFAULT_POSTHOG_HOST,
  getSafeExecutionCtx,
} from "../worker/lib/analytics";

describe("captureServerEvent", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("no-ops immediately when POSTHOG_PROJECT_TOKEN is unset", () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const waitUntil = vi.fn();

    captureServerEvent(
      { POSTHOG_HOST: "https://us.i.posthog.com" },
      { waitUntil },
      { distinctId: "alice@example.com", event: "user_signed_up" },
      fetchSpy,
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("posts the exact expected payload to ${host}/capture/ via waitUntil", async () => {
    const fetchSpy = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ status: 1 }), { status: 200 }));
    let queued: Promise<unknown> | null = null;
    const waitUntil = vi.fn((promise: Promise<unknown>) => {
      queued = promise;
    });

    captureServerEvent(
      {
        POSTHOG_PROJECT_TOKEN: "phc_test_token",
        POSTHOG_HOST: "https://analytics.example.com/",
      },
      { waitUntil },
      {
        distinctId: "alice@example.com",
        event: "project_created",
        properties: { project_id: "prj_123" },
      },
      fetchSpy,
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(waitUntil).toHaveBeenCalledTimes(1);

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://analytics.example.com/capture/");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json",
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      api_key: "phc_test_token",
      event: "project_created",
      distinct_id: "alice@example.com",
      properties: {
        $lib: "declare-worker",
        project_id: "prj_123",
      },
    });

    await queued;
  });

  it("uses the default PostHog host when POSTHOG_HOST is unset", () => {
    const fetchSpy = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("ok", { status: 200 }));

    captureServerEvent(
      { POSTHOG_PROJECT_TOKEN: "phc_test_token" },
      undefined,
      { distinctId: "alice@example.com", event: "user_signed_in" },
      fetchSpy,
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe(`${DEFAULT_POSTHOG_HOST}/capture/`);
  });

  it("swallows async and sync fetch errors without throwing", async () => {
    let queued: Promise<unknown> | null = null;
    const rejectingFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("network down"));

    expect(() =>
      captureServerEvent(
        { POSTHOG_PROJECT_TOKEN: "phc_test_token" },
        { waitUntil: (p) => (queued = p) },
        { distinctId: "alice@example.com", event: "agent_connected" },
        rejectingFetch,
      ),
    ).not.toThrow();

    await expect(queued).resolves.toBeUndefined();

    const throwingFetch = vi.fn<typeof fetch>(() => {
      throw new Error("sync boom");
    });

    expect(() =>
      captureServerEvent(
        { POSTHOG_PROJECT_TOKEN: "phc_test_token" },
        undefined,
        { distinctId: "alice@example.com", event: "agent_wake_completed" },
        throwingFetch,
      ),
    ).not.toThrow();
  });

  it("getSafeExecutionCtx returns undefined when executionCtx getter throws", () => {
    const ctx = getSafeExecutionCtx({
      get executionCtx(): never {
        throw new Error("This context has no ExecutionContext");
      },
    });
    expect(ctx).toBeUndefined();
  });
});
