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
