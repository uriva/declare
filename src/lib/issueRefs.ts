// Rewrites standalone declare issue references like #3 into markdown links (#issue-ref:3)
// while strictly ignoring external refs (github#3, owner/repo#517, PR #519, GitHub issue #517),
// URLs, code blocks, inline code, existing markdown links, and hex colors.

const PROTECTED_RE =
  /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\[[^\]]*\]\([^)]+\)|https?:\/\/[^\s)<>]+)/g;

const EXTERNAL_PREFIX_RE =
  /(?:^|[\s([{"'—–-])(?:github(?:\s+(?:issue|pr|pull(?:\s+request)?))?|gh|pr|pull(?:\s+request)?|commit)\s*$/i;

const ISSUE_NUM_RE = /#(\d+)\b/g;

export const rewriteIssueRefs = (
  markdown: string,
  validIssueNumbers?: ReadonlySet<number>,
): string => {
  if (!markdown || !markdown.includes("#")) return markdown;

  const segments = markdown.split(PROTECTED_RE);
  return segments
    .map((segment, idx) => {
      // Odd indices are protected regions (code, links, URLs)
      if (idx % 2 === 1) return segment;

      return segment.replace(ISSUE_NUM_RE, (match, digits: string, offset: number) => {
        const num = Number(digits);
        if (!Number.isInteger(num) || num <= 0) return match;

        // Must not be attached to an identifier, path, hash, or dash (e.g. github#3, repo#517, ##3)
        if (offset > 0) {
          const prevChar = segment[offset - 1];
          if (/[A-Za-z0-9_/.#-]/.test(prevChar)) {
            return match;
          }
          // Skip external tracker prefixes like "PR #519", "GitHub #517", "GitHub issue #517", "GH #3"
          const lookback = segment.slice(Math.max(0, offset - 32), offset);
          if (EXTERNAL_PREFIX_RE.test(lookback)) {
            return match;
          }
        }

        // If the project's known issue numbers were supplied, only link real project issues
        if (validIssueNumbers && !validIssueNumbers.has(num)) {
          return match;
        }

        return `[#${num}](#issue-ref:${num})`;
      });
    })
    .join("");
};
