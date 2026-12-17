import type { OAuthTokenAuthMethod } from "../types";

export interface OAuthProviderPreset {
  id: string;
  label: string;
  authorizeUrl: string;
  tokenUrl: string;
  defaultHosts: string[];
  defaultScopes: string[];
  usePkce: boolean;
  defaultRequireClientSecret: boolean;
  tokenAuthMethod: OAuthTokenAuthMethod;
  extraAuthParams?: Record<string, string>;
  defaultSecretName: string;
}

export const OAUTH_PROVIDER_PRESETS: OAuthProviderPreset[] = [
  {
    id: "x",
    label: "X",
    authorizeUrl: "https://x.com/i/oauth2/authorize",
    tokenUrl: "https://api.x.com/2/oauth2/token",
    defaultHosts: ["ads-api.x.com", "api.x.com", "upload.x.com"],
    defaultScopes: ["ads.read", "ads.write", "media", "offline.access"],
    usePkce: true,
    defaultRequireClientSecret: false,
    tokenAuthMethod: "auto",
    defaultSecretName: "X_OAUTH",
  },
  {
    id: "google",
    label: "Google",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    defaultHosts: ["googleapis.com", "*.googleapis.com"],
    defaultScopes: [],
    usePkce: true,
    defaultRequireClientSecret: true,
    tokenAuthMethod: "body",
    extraAuthParams: { access_type: "offline", prompt: "consent" },
    defaultSecretName: "GOOGLE_OAUTH",
  },
  {
    id: "meta",
    label: "Meta",
    authorizeUrl: "https://www.facebook.com/v21.0/dialog/oauth",
    tokenUrl: "https://graph.facebook.com/v21.0/oauth/access_token",
    defaultHosts: ["graph.facebook.com"],
    defaultScopes: ["ads_management", "ads_read"],
    usePkce: false,
    defaultRequireClientSecret: true,
    tokenAuthMethod: "body",
    defaultSecretName: "META_OAUTH",
  },
  {
    id: "reddit",
    label: "Reddit",
    authorizeUrl: "https://www.reddit.com/api/v1/authorize",
    tokenUrl: "https://www.reddit.com/api/v1/access_token",
    defaultHosts: ["oauth.reddit.com", "ads-api.reddit.com"],
    defaultScopes: ["read"],
    usePkce: false,
    defaultRequireClientSecret: true,
    tokenAuthMethod: "basic",
    extraAuthParams: { duration: "permanent" },
    defaultSecretName: "REDDIT_OAUTH",
  },
  {
    id: "github",
    label: "GitHub",
    authorizeUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    defaultHosts: ["api.github.com", "github.com"],
    defaultScopes: ["repo"],
    usePkce: false,
    defaultRequireClientSecret: true,
    tokenAuthMethod: "body",
    defaultSecretName: "GITHUB_OAUTH",
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    authorizeUrl: "https://www.linkedin.com/oauth/v2/authorization",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
    defaultHosts: ["api.linkedin.com"],
    defaultScopes: ["openid", "profile"],
    usePkce: false,
    defaultRequireClientSecret: true,
    tokenAuthMethod: "body",
    defaultSecretName: "LINKEDIN_OAUTH",
  },
  {
    id: "custom",
    label: "Custom OAuth 2.0",
    authorizeUrl: "",
    tokenUrl: "",
    defaultHosts: [],
    defaultScopes: [],
    usePkce: true,
    defaultRequireClientSecret: false,
    tokenAuthMethod: "auto",
    defaultSecretName: "OAUTH_TOKEN",
  },
];

const PRESET_ALIASES: Record<string, string> = {
  x: "x",
  twitter: "x",
  x_ads: "x",
  "x-ads": "x",
  xads: "x",
  twitter_ads: "x",
  "twitter-ads": "x",
  google: "google",
  google_ads: "google",
  "google-ads": "google",
  googleads: "google",
  youtube: "google",
  ga4: "google",
  meta: "meta",
  facebook: "meta",
  fb: "meta",
  meta_ads: "meta",
  "meta-ads": "meta",
  instagram: "meta",
  reddit: "reddit",
  reddit_ads: "reddit",
  "reddit-ads": "reddit",
  github: "github",
  gh: "github",
  linkedin: "linkedin",
  linkedin_ads: "linkedin",
  "linkedin-ads": "linkedin",
  custom: "custom",
};

export const getOAuthProviderPreset = (
  id?: string | null,
): OAuthProviderPreset | null => {
  if (!id) return null;
  const key = id.trim().toLowerCase().replace(/\s+/g, "_");
  if (!key) return null;
  const canonical = PRESET_ALIASES[key] ?? key;
  return OAUTH_PROVIDER_PRESETS.find((p) => p.id === canonical) ?? null;
};

export const parseOAuthScopes = (raw: string | string[]): string[] => {
  const parts = Array.isArray(raw) ? raw : raw.split(/[\s,]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const cleaned = String(part ?? "").trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
};
