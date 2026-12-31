import { describe, expect, it, vi } from "vitest";

describe("Cloudflare Worker global-scope safety", () => {
  it("does not invoke crypto.randomUUID() or load @uriv/chaff when importing webhookDecision or worker/index", async () => {
    vi.resetModules();
    vi.doMock("@uriv/chaff", () => {
      throw new Error(
        "Disallowed global-scope import: @uriv/chaff must be loaded lazily inside a request handler",
      );
    });
    const randomUuidSpy = vi
      .spyOn(globalThis.crypto, "randomUUID")
      .mockImplementation(() => {
        throw new Error(
          "Disallowed operation called within global scope: crypto.randomUUID()",
        );
      });

    try {
      const webhookDecision = await import("../worker/lib/webhookDecision");
      expect(webhookDecision.DEFAULT_WEBHOOK_DECISION_THRESHOLD).toBe(0.65);

      const workerMod = await import("../worker/index");
      expect(typeof workerMod.default.fetch).toBe("function");
      expect(randomUuidSpy).not.toHaveBeenCalled();
    } finally {
      randomUuidSpy.mockRestore();
      vi.doUnmock("@uriv/chaff");
      vi.resetModules();
    }
  });
});
