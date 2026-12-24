import { describe, expect, it } from "vitest";
import { detectTextDirection } from "../src/lib/bidi";

describe("detectTextDirection", () => {
  it("detects Hebrew text as rtl", () => {
    expect(detectTextDirection("שלום, אני לא מצליח להתחבר")).toBe("rtl");
  });

  it("skips leading quotes, punctuation, numbers, whitespace, and emojis before Hebrew", () => {
    expect(detectTextDirection('  "שלום עולם!"')).toBe("rtl");
    expect(detectTextDirection("“123 — אפשר עזרה עם Google?”")).toBe("rtl");
    expect(detectTextDirection("💬 היי, יש לי שאלה")).toBe("rtl");
  });

  it("detects English text (including with Hebrew words later or quoted at start) as ltr", () => {
    expect(detectTextDirection("User said: שלום")).toBe("ltr");
    expect(detectTextDirection('"Hello world!"')).toBe("ltr");
    expect(
      detectTextDirection('"פותח מכסה מנוע" is also an ai trope. rephrase plz'),
    ).toBe("ltr");
    expect(detectTextDirection("`פותח מכסה מנוע` sounds awkward")).toBe("ltr");
    expect(detectTextDirection("'שלום' means hello")).toBe("ltr");
  });

  it("keeps Hebrew sentences starting with a quoted English phrase or gershayim as rtl", () => {
    expect(detectTextDirection('"Google" הוא מנוע חיפוש')).toBe("rtl");
    expect(detectTextDirection('ד"ר כהן אמר "hello" היום')).toBe("rtl");
    expect(detectTextDirection("תבדוק את Google Search Console ו-PostHog")).toBe(
      "rtl",
    );
  });

  it("returns undefined for empty or neutral-only text", () => {
    expect(detectTextDirection("")).toBeUndefined();
    expect(detectTextDirection(null)).toBeUndefined();
    expect(detectTextDirection("   12345 !?()  ")).toBeUndefined();
  });
});
