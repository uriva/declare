// Detects the base reading direction from the first strong directional character
// (skipping quotes, punctuation, numbers, whitespace, and emojis), matching HTML dir="auto"
// semantics without being blocked by nested elements that carry their own dir attribute.

const RTL_CHAR_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR_CHAR_RE = /[A-Za-z\u00C0-\u02B8\u0370-\u052F]/;

export type TextDirection = "rtl" | "ltr";

export const detectTextDirection = (
  text: string | null | undefined,
): TextDirection | undefined => {
  if (!text) return undefined;
  for (const ch of text) {
    if (RTL_CHAR_RE.test(ch)) return "rtl";
    if (LTR_CHAR_RE.test(ch)) return "ltr";
  }
  return undefined;
};
