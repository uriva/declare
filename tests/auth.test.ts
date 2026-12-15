import { describe, expect, it } from "vitest";
import {
  isProjectOwner,
  isValidEmail,
  normalizeEmail,
  sanitizeNextPath,
} from "../worker/lib/auth";

describe("auth helpers", () => {
  it("normalizes and validates email addresses", () => {
    expect(normalizeEmail("  Owner@Example.COM ")).toBe("owner@example.com");
    expect(isValidEmail("alice@domain.co")).toBe(true);
    expect(isValidEmail("bad-email")).toBe(false);
    expect(isValidEmail("alice@")).toBe(false);
    expect(isValidEmail("")).toBe(false);
  });

  it("sanitizes post-login redirect paths safely", () => {
    expect(sanitizeNextPath(undefined)).toBe("/");
    expect(sanitizeNextPath("/projects/acme-app/issues/5")).toBe(
      "/projects/acme-app/issues/5",
    );
    expect(
      sanitizeNextPath("/projects/acme-app/issues/5#comment-cmt_123"),
    ).toBe("/projects/acme-app/issues/5#comment-cmt_123");

    // Reject open redirects, protocol-relative, auth loops, and header injection
    expect(sanitizeNextPath("https://evil.example/phish")).toBe("/");
    expect(sanitizeNextPath("//evil.example/phish")).toBe("/");
    expect(sanitizeNextPath("/\\evil.example")).toBe("/");
    expect(sanitizeNextPath("/auth/magic?token=abc")).toBe("/");
    expect(sanitizeNextPath("/api/projects")).toBe("/");
    expect(sanitizeNextPath("/tools/claire/foo")).toBe("/");
    expect(sanitizeNextPath("/projects/a\r\nSet-Cookie: x=1")).toBe("/");
  });

  it("enforces case-insensitive project ownership checks", () => {
    expect(isProjectOwner("Owner@example.com", "owner@example.com")).toBe(
      true,
    );
    expect(isProjectOwner("owner@example.com", "other@example.com")).toBe(
      false,
    );
  });
});
