export interface VaultHostSuggestion {
  provider: string;
  hosts: string[];
}

interface PrefixRule {
  provider: string;
  hosts: string[];
  match: (token: string) => boolean;
}

const startsWithAny =
  (prefixes: string[], minLength = 0) =>
  (token: string): boolean =>
    token.length >= minLength && prefixes.some((p) => token.startsWith(p));

const PREFIX_RULES: PrefixRule[] = [
  {
    provider: "GitHub",
    hosts: ["api.github.com", "github.com"],
    match: startsWithAny(["github_pat_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_"]),
  },
  {
    provider: "Cloudflare",
    hosts: ["api.cloudflare.com"],
    match: startsWithAny(["cfat_"]),
  },
  {
    provider: "PostHog",
    hosts: ["us.posthog.com", "eu.posthog.com"],
    match: startsWithAny(["phx_", "phc_", "phs_"]),
  },
  {
    provider: "Stripe",
    hosts: ["api.stripe.com"],
    match: startsWithAny([
      "rk_live_",
      "rk_test_",
      "sk_live_",
      "sk_test_",
      "pk_live_",
      "pk_test_",
    ]),
  },
  {
    provider: "Anthropic",
    hosts: ["api.anthropic.com"],
    match: startsWithAny(["sk-ant-"]),
  },
  {
    provider: "OpenRouter",
    hosts: ["openrouter.ai"],
    match: startsWithAny(["sk-or-"]),
  },
  {
    provider: "OpenAI",
    hosts: ["api.openai.com"],
    match: (token) =>
      startsWithAny(["sk-proj-", "sk-svcacct-", "sk-admin-"])(token) ||
      (token.startsWith("sk-") &&
        !token.startsWith("sk-ant-") &&
        !token.startsWith("sk-or-") &&
        token.length >= 24),
  },
  {
    provider: "Google / Gemini",
    hosts: ["generativelanguage.googleapis.com"],
    match: startsWithAny(["AIza"], 20),
  },
  {
    provider: "xAI",
    hosts: ["api.x.ai"],
    match: startsWithAny(["xai-"]),
  },
  {
    provider: "Groq",
    hosts: ["api.groq.com"],
    match: startsWithAny(["gsk_"]),
  },
  {
    provider: "Replicate",
    hosts: ["api.replicate.com"],
    match: startsWithAny(["r8_"]),
  },
  {
    provider: "Hugging Face",
    hosts: ["huggingface.co", "api-inference.huggingface.co"],
    match: startsWithAny(["hf_"]),
  },
  {
    provider: "Slack",
    hosts: ["slack.com"],
    match: startsWithAny(["xoxb-", "xoxp-", "xoxa-", "xoxr-", "xapp-"]),
  },
  {
    provider: "Linear",
    hosts: ["api.linear.app"],
    match: startsWithAny(["lin_api_"]),
  },
  {
    provider: "GitLab",
    hosts: ["gitlab.com"],
    match: startsWithAny(["glpat-"]),
  },
  {
    provider: "Notion",
    hosts: ["api.notion.com"],
    match: startsWithAny(["ntn_"]),
  },
  {
    provider: "Resend",
    hosts: ["api.resend.com"],
    match: startsWithAny(["re_"], 20),
  },
  {
    provider: "SendGrid",
    hosts: ["api.sendgrid.com"],
    match: startsWithAny(["SG."], 24),
  },
  {
    provider: "Sentry",
    hosts: ["sentry.io"],
    match: startsWithAny(["sntrys_", "sntryu_"]),
  },
  {
    provider: "Render",
    hosts: ["api.render.com"],
    match: startsWithAny(["rnd_"]),
  },
  {
    provider: "Vercel",
    hosts: ["api.vercel.com"],
    match: startsWithAny(["vcp_", "vca_", "vck_"]),
  },
  {
    provider: "Supabase",
    hosts: ["api.supabase.com"],
    match: startsWithAny(["sbp_"]),
  },
  {
    provider: "DigitalOcean",
    hosts: ["api.digitalocean.com"],
    match: startsWithAny(["dop_v1_", "doo_v1_"]),
  },
  {
    provider: "npm",
    hosts: ["registry.npmjs.org"],
    match: startsWithAny(["npm_"]),
  },
  {
    provider: "Infisical",
    hosts: ["us.infisical.com", "app.infisical.com", "eu.infisical.com"],
    match: (token) => /^st\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/.test(token),
  },
  {
    provider: "Firecrawl",
    hosts: ["api.firecrawl.dev"],
    match: startsWithAny(["fc-"], 24),
  },
  {
    provider: "Tavily",
    hosts: ["api.tavily.com"],
    match: startsWithAny(["tvly-"]),
  },
  {
    provider: "Meta / Facebook",
    hosts: ["graph.facebook.com"],
    match: (token) => /^EAA[A-Za-z0-9]{25,}$/.test(token),
  },
  {
    provider: "X / Twitter",
    hosts: ["api.x.com", "ads-api.x.com", "upload.x.com"],
    match: (token) => /^AAAAA[A-Za-z0-9%_-]{25,}$/.test(token),
  },
];

export const inferHostsFromSecretValue = (
  rawValue: string,
): VaultHostSuggestion | null => {
  const token = rawValue.trim();
  if (!token) return null;
  for (const rule of PREFIX_RULES) {
    if (rule.match(token)) {
      return { provider: rule.provider, hosts: [...rule.hosts] };
    }
  }
  return null;
};

const tokenizeSecretName = (rawName: string): string[] =>
  rawName
    .trim()
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);

export const isLikelyWebhookSecretName = (rawName: string): boolean => {
  const tokens = tokenizeSecretName(rawName);
  if (tokens.length === 0) return false;
  const normalized = tokens.join("_");
  if (
    /(?:^|_)(?:WEBHOOK_SECRET|SIGNING_SECRET|HMAC_SECRET|WEBHOOK_SIGNING_KEY|WHSEC)$/.test(
      normalized,
    )
  ) {
    return true;
  }
  return tokens.includes("WEBHOOK") && tokens.includes("SECRET");
};

interface NamePrefixRule {
  prefixes: string[][];
  provider: string;
  hosts: string[];
}

// Ordered from most-specific multi-token prefixes to single-token prefixes.
const NAME_PREFIX_RULES: NamePrefixRule[] = [
  {
    prefixes: [["X", "ADS"], ["TWITTER", "ADS"]],
    provider: "X Ads",
    hosts: ["ads-api.x.com", "api.x.com", "upload.x.com"],
  },
  {
    prefixes: [
      ["TWITTER"],
      ["X", "API"],
      ["X", "BEARER"],
      ["X", "CONSUMER"],
      ["X", "OAUTH"],
      ["X", "CLIENT"],
      ["X", "ACCESS"],
    ],
    provider: "X / Twitter",
    hosts: ["api.x.com", "ads-api.x.com", "upload.x.com"],
  },
  {
    prefixes: [["GOOGLE", "ADS"]],
    provider: "Google Ads",
    hosts: ["googleads.googleapis.com"],
  },
  {
    prefixes: [["GOOGLE", "AI"], ["GEMINI"]],
    provider: "Google / Gemini",
    hosts: ["generativelanguage.googleapis.com"],
  },
  {
    prefixes: [["REDDIT", "ADS"]],
    provider: "Reddit Ads",
    hosts: ["ads-api.reddit.com", "oauth.reddit.com"],
  },
  {
    prefixes: [["REDDIT"]],
    provider: "Reddit",
    hosts: ["oauth.reddit.com", "www.reddit.com"],
  },
  {
    prefixes: [["VIEW", "CHAT"], ["VIEWCHAT"]],
    provider: "View Chat",
    hosts: ["api.view-chat.com"],
  },
  {
    prefixes: [["GITHUB"], ["GH"]],
    provider: "GitHub",
    hosts: ["api.github.com", "github.com"],
  },
  {
    prefixes: [["GITLAB"]],
    provider: "GitLab",
    hosts: ["gitlab.com"],
  },
  {
    prefixes: [["CLOUDFLARE"], ["CF"]],
    provider: "Cloudflare",
    hosts: ["api.cloudflare.com"],
  },
  {
    prefixes: [["POSTHOG"]],
    provider: "PostHog",
    hosts: ["us.posthog.com", "eu.posthog.com"],
  },
  {
    prefixes: [["STRIPE"]],
    provider: "Stripe",
    hosts: ["api.stripe.com"],
  },
  {
    prefixes: [["OPENAI"]],
    provider: "OpenAI",
    hosts: ["api.openai.com"],
  },
  {
    prefixes: [["ANTHROPIC"], ["CLAUDE"]],
    provider: "Anthropic",
    hosts: ["api.anthropic.com"],
  },
  {
    prefixes: [["META"], ["FACEBOOK"], ["FB"], ["INSTAGRAM"]],
    provider: "Meta / Facebook",
    hosts: ["graph.facebook.com"],
  },
  {
    prefixes: [["SLACK"]],
    provider: "Slack",
    hosts: ["slack.com"],
  },
  {
    prefixes: [["LINEAR"]],
    provider: "Linear",
    hosts: ["api.linear.app"],
  },
  {
    prefixes: [["NOTION"]],
    provider: "Notion",
    hosts: ["api.notion.com"],
  },
  {
    prefixes: [["RESEND"]],
    provider: "Resend",
    hosts: ["api.resend.com"],
  },
  {
    prefixes: [["SENDGRID"]],
    provider: "SendGrid",
    hosts: ["api.sendgrid.com"],
  },
  {
    prefixes: [["SENTRY"]],
    provider: "Sentry",
    hosts: ["sentry.io"],
  },
  {
    prefixes: [["RENDER"]],
    provider: "Render",
    hosts: ["api.render.com"],
  },
  {
    prefixes: [["VERCEL"]],
    provider: "Vercel",
    hosts: ["api.vercel.com"],
  },
  {
    prefixes: [["SUPABASE"]],
    provider: "Supabase",
    hosts: ["api.supabase.com"],
  },
  {
    prefixes: [["DIGITALOCEAN"]],
    provider: "DigitalOcean",
    hosts: ["api.digitalocean.com"],
  },
  {
    prefixes: [["OPENROUTER"]],
    provider: "OpenRouter",
    hosts: ["openrouter.ai"],
  },
  {
    prefixes: [["GROQ"]],
    provider: "Groq",
    hosts: ["api.groq.com"],
  },
  {
    prefixes: [["XAI"]],
    provider: "xAI",
    hosts: ["api.x.ai"],
  },
  {
    prefixes: [["REPLICATE"]],
    provider: "Replicate",
    hosts: ["api.replicate.com"],
  },
  {
    prefixes: [["HUGGINGFACE"], ["HF"]],
    provider: "Hugging Face",
    hosts: ["huggingface.co", "api-inference.huggingface.co"],
  },
  {
    prefixes: [["FIRECRAWL"]],
    provider: "Firecrawl",
    hosts: ["api.firecrawl.dev"],
  },
  {
    prefixes: [["TAVILY"]],
    provider: "Tavily",
    hosts: ["api.tavily.com"],
  },
  {
    prefixes: [["LINKEDIN"]],
    provider: "LinkedIn",
    hosts: ["api.linkedin.com"],
  },
  {
    prefixes: [["TELEGRAM"]],
    provider: "Telegram",
    hosts: ["api.telegram.org"],
  },
  {
    prefixes: [["SUPERGREEN"]],
    provider: "Supergreen",
    hosts: ["api.supergreen.cc"],
  },
  {
    prefixes: [["NPM"]],
    provider: "npm",
    hosts: ["registry.npmjs.org"],
  },
  {
    prefixes: [["INFISICAL"]],
    provider: "Infisical",
    hosts: ["us.infisical.com", "app.infisical.com", "eu.infisical.com"],
  },
  {
    prefixes: [["DISCORD"]],
    provider: "Discord",
    hosts: ["discord.com"],
  },
  {
    prefixes: [["TIKTOK"]],
    provider: "TikTok",
    hosts: ["business-api.tiktok.com", "open.tiktokapis.com"],
  },
];

const hasTokenPrefix = (tokens: string[], prefix: string[]): boolean => {
  if (tokens.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (tokens[i] !== prefix[i]) return false;
  }
  return true;
};

export const inferHostsFromSecretName = (
  rawName: string,
): VaultHostSuggestion | null => {
  if (isLikelyWebhookSecretName(rawName)) return null;
  const tokens = tokenizeSecretName(rawName);
  if (tokens.length === 0) return null;
  for (const rule of NAME_PREFIX_RULES) {
    if (rule.prefixes.some((p) => hasTokenPrefix(tokens, p))) {
      return { provider: rule.provider, hosts: [...rule.hosts] };
    }
  }
  return null;
};

const GENERIC_PREFIX_STOPWORDS = new Set([
  "API",
  "AUTH",
  "APP",
  "MY",
  "PROD",
  "PRODUCTION",
  "STAGING",
  "DEV",
  "TEST",
  "LOCAL",
  "SECRET",
  "TOKEN",
  "KEY",
  "OAUTH",
  "CLIENT",
  "ACCESS",
  "PUBLIC",
  "PRIVATE",
  "WEBHOOK",
  "SERVICE",
  "ADMIN",
  "DEFAULT",
  "CUSTOM",
  "PRIMARY",
  "SECONDARY",
]);

const sharedPrefixLength = (a: string[], b: string[]): number => {
  const max = Math.min(a.length, b.length);
  let len = 0;
  while (len < max && a[len] === b[len]) {
    len += 1;
  }
  return len;
};

export const inferHostsFromSiblingSecrets = (
  rawName: string,
  existingSecrets: Array<{ name: string; hosts: string[] }>,
): VaultHostSuggestion | null => {
  const targetTokens = tokenizeSecretName(rawName);
  if (targetTokens.length === 0) return null;
  const targetKey = targetTokens.join("_");

  interface Candidate {
    name: string;
    hosts: string[];
    prefixLen: number;
    prefixTokens: string[];
  }

  const candidates: Candidate[] = [];
  for (const sec of existingSecrets) {
    if (!sec.hosts || sec.hosts.length === 0) continue;
    const siblingTokens = tokenizeSecretName(sec.name);
    if (siblingTokens.length === 0) continue;
    if (siblingTokens.join("_") === targetKey) continue;

    const len = sharedPrefixLength(targetTokens, siblingTokens);
    if (len >= 2) {
      candidates.push({
        name: sec.name,
        hosts: sec.hosts,
        prefixLen: len,
        prefixTokens: targetTokens.slice(0, len),
      });
    } else if (
      len === 1 &&
      targetTokens[0].length >= 2 &&
      !GENERIC_PREFIX_STOPWORDS.has(targetTokens[0])
    ) {
      candidates.push({
        name: sec.name,
        hosts: sec.hosts,
        prefixLen: 1,
        prefixTokens: targetTokens.slice(0, 1),
      });
    }
  }

  if (candidates.length === 0) return null;
  const maxLen = Math.max(...candidates.map((c) => c.prefixLen));
  const best = candidates.filter((c) => c.prefixLen === maxLen);

  const seenHosts = new Set<string>();
  const mergedHosts: string[] = [];
  for (const c of best) {
    for (const h of c.hosts) {
      const cleaned = h.trim();
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (seenHosts.has(lower)) continue;
      seenHosts.add(lower);
      mergedHosts.push(cleaned);
    }
  }
  if (mergedHosts.length === 0) return null;

  const provider =
    best.length === 1
      ? best[0].name
      : `${best[0].prefixTokens.join("_")}_* secrets`;

  return { provider, hosts: mergedHosts };
};

export type VaultHostSuggestionSource = "sibling" | "value" | "name";

export interface VaultHostInferenceResult extends VaultHostSuggestion {
  source: VaultHostSuggestionSource;
}

export const inferVaultHostSuggestion = (input: {
  name?: string;
  value?: string;
  existingSecrets?: Array<{ name: string; hosts: string[] }>;
}): VaultHostInferenceResult | null => {
  const name = input.name ?? "";
  const value = input.value ?? "";
  const existing = input.existingSecrets ?? [];

  if (name.trim() && existing.length > 0) {
    const fromSibling = inferHostsFromSiblingSecrets(name, existing);
    if (fromSibling) return { ...fromSibling, source: "sibling" };
  }
  if (value.trim()) {
    const fromValue = inferHostsFromSecretValue(value);
    if (fromValue) return { ...fromValue, source: "value" };
  }
  if (name.trim()) {
    const fromName = inferHostsFromSecretName(name);
    if (fromName) return { ...fromName, source: "name" };
  }
  return null;
};

export const parseVaultHosts = (hostsText: string): string[] =>
  hostsText
    .split(/[,\s]+/)
    .map((h) => h.trim())
    .filter(Boolean);

export const appendSuggestedHost = (
  currentHostsText: string,
  host: string,
): string => {
  const target = host.trim();
  if (!target) return currentHostsText;
  const existing = parseVaultHosts(currentHostsText);
  if (existing.some((h) => h.toLowerCase() === target.toLowerCase())) {
    return currentHostsText;
  }
  return [...existing, target].join(", ");
};
