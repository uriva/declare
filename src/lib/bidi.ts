// Detects the base reading direction from the first strong directional character
// of the outer sentence (skipping quoted/code spans when surrounding text exists,
// plus leading punctuation, numbers, whitespace, and emojis). This avoids flipping
// an English sentence to RTL just because it starts with a quoted Hebrew phrase
// (e.g. `"פותח מכסה מנוע" is also an ai trope`), while still detecting standalone
// quoted Hebrew/Arabic sentences as RTL.

const RTL_CHAR_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR_CHAR_RE = /[A-Za-z\u00C0-\u02B8\u0370-\u052F]/;

// Matches balanced quoted phrases and inline code spans at token boundaries
// (avoiding mid-word apostrophes like `don't` or Hebrew gershayim like `ד"ר`).
const QUOTED_OR_CODE_SPAN_RE =
  /`[^`\n]+`|“[^”\n]+”|‘[^’\n]+’|(^|[\s([{-])"[^"\n]+"(?=$|[\s.,;:!?)\]}—–-])|(^|[\s([{-])'[^'\n]+'(?=$|[\s.,;:!?)\]}—–-])/g;

export type TextDirection = "rtl" | "ltr";

const firstStrongDirection = (text: string): TextDirection | undefined => {
  for (const ch of text) {
    if (RTL_CHAR_RE.test(ch)) return "rtl";
    if (LTR_CHAR_RE.test(ch)) return "ltr";
  }
  return undefined;
};

export const detectTextDirection = (
  text: string | null | undefined,
): TextDirection | undefined => {
  if (!text) return undefined;
  const unquoted = text.replace(QUOTED_OR_CODE_SPAN_RE, " ");
  return firstStrongDirection(unquoted) ?? firstStrongDirection(text);
};
