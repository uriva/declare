#!/usr/bin/env bun
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { cpus, freemem, homedir, hostname, tmpdir, totalmem } from "node:os";
import { basename, dirname, join, posix, resolve, win32 } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

export const CLI_VERSION = "0.3.1";
export const CLI_COMMIT = "dev";
export const DEFAULT_DECLARE_PUBLIC_URL = "https://declare.uriv.me";
const LOGIN_SIGN_IN_URL = `${DEFAULT_DECLARE_PUBLIC_URL}/#sign-in`;
const LOGIN_ONBOARDING_HINT = `Sign in at ${LOGIN_SIGN_IN_URL} to create a token, then run: dcl login`;

export const formatDeclarePublicHost = (url?: string | null): string => {
  const raw = (url ?? "").trim() || DEFAULT_DECLARE_PUBLIC_URL;
  try {
    return new URL(raw).host;
  } catch {
    return raw.replace(/^https?:\/\//i, "").replace(/\/.*$/, "") || "declare.uriv.me";
  }
};

export const formatExternalAttributionSignature = (opts?: {
  agentName?: string | null;
  displayName?: string | null;
  harness?: string | null;
  serverUrl?: string | null;
}): string => {
  const rawHarness = (opts?.harness ?? "").trim().toLowerCase();
  const harnessAgent =
    rawHarness === "agy"
      ? "antigravity"
      : rawHarness || "";
  const rawAgent = (opts?.agentName ?? "").trim().toLowerCase();
  const displayAgent = harnessAgent
    ? harnessAgent
    : opts?.displayName?.trim()
      ? opts.displayName.trim()
      : rawAgent === "agy"
        ? "antigravity"
        : rawAgent.replace(/^@+/, "") || "agent";
  const host = formatDeclarePublicHost(opts?.serverUrl);
  return `- ${displayAgent} via ${host} on behalf of the user`;
};

export const formatCliVersion = (
  version = CLI_VERSION,
  commit = CLI_COMMIT,
): string => (commit && commit !== "dev" ? `${version} (${commit})` : version);

interface CliConfig {
  url: string;
  token: string;
  defaultProjectId?: string;
  lastHarness?: SupportedHarness;
  lastModels?: Record<string, string>;
  lastAgentNames?: Record<string, string>;
  lastProjectScope?: "all" | "selected";
  lastProjectIds?: string[];
}

export interface WatchProjectState {
  harness?: SupportedHarness;
  model?: string;
  threadId?: string;
  lastEventId: number;
  threadTurns?: number;
  lastTurnAt?: number;
  agentHandle?: string;
  agentToken?: string;
}

export type WatchStateMap = Record<string, WatchProjectState>;

const CONFIG_DIR = join(homedir(), ".config", "declare");
const CONFIG_PATH = join(CONFIG_DIR, "config.json");
const WATCH_STATE_PATH = join(CONFIG_DIR, "watch-state.json");
export const DEFAULT_MAX_CONTEXT_TOKENS = 150_000;
export const DEFAULT_MAX_IDLE_MINUTES = 30;
export const DEFAULT_MAX_TURNS = 12;
export const DEFAULT_STALL_WARN_MS = 3 * 60_000;
export const DEFAULT_STALL_TIMEOUT_MINUTES = 15;
export const DEFAULT_NON_STREAMING_TURN_TIMEOUT_MINUTES = 20;
export const DEFAULT_ACTIVITY_HEARTBEAT_MS = 3_000;
export const DEFAULT_CLAIM_LEASE_SECONDS = 180;
export const DEFAULT_CLAIM_HEARTBEAT_INTERVAL_MS = 45_000;
export const DEFAULT_POLL_INTERVAL_MS = 5_000;

const loadConfig = (configPath = CONFIG_PATH): Partial<CliConfig> => {
  try {
    if (!existsSync(configPath)) return {};
    return JSON.parse(readFileSync(configPath, "utf8")) as Partial<CliConfig>;
  } catch {
    return {};
  }
};

const saveConfig = (cfg: CliConfig, configPath = CONFIG_PATH): void => {
  mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
  writeFileSync(configPath, `${JSON.stringify(cfg, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    chmodSync(configPath, 0o600);
  } catch {
    // ignore on platforms without POSIX chmod
  }
};

export interface VerifiedLoginInfo {
  email: string | null;
  tokenScope: "agent" | "human" | null;
  tokenProjectId: string | null;
  authType: string | null;
}

export interface LoginResult {
  saved: boolean;
  verified: boolean;
  configPath: string;
  email: string | null;
  tokenScope: "agent" | "human" | null;
  messages: string[];
  warnings: string[];
}

export const verifyLoginCredentials = async (
  url: string,
  token: string,
  options?: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  },
): Promise<VerifiedLoginInfo> => {
  const cleanUrl = url.trim().replace(/\/+$/, "");
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(cleanUrl);
  } catch {
    throw new Error(
      `Invalid declare server URL "${url}". Include http:// or https:// (for example, https://declare.example.com).`,
    );
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error(
      `Invalid declare server URL "${url}". Only http:// and https:// URLs are supported.`,
    );
  }

  const endpoint = `${cleanUrl}/api/auth/me`;
  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  let res: Response;
  try {
    res = await fetchFn(endpoint, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === "AbortError") ||
      controller.signal.aborted;
    const reason = isAbort
      ? "request timed out"
      : err instanceof Error
        ? err.message
        : String(err);
    throw new Error(
      `Could not reach ${endpoint} (${reason}). Check --url and your network connection, or pass --skip-verify to save without checking.`,
    );
  } finally {
    clearTimeout(timer);
  }

  const rawText = await res.text().catch(() => "");
  let parsed: Record<string, unknown> | null = null;
  try {
    const value = JSON.parse(rawText);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      parsed = value as Record<string, unknown>;
    }
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const serverError =
      parsed && typeof parsed.error === "string" ? parsed.error.trim() : "";
    if (res.status === 401) {
      throw new Error(
        `Login failed: ${serverError || "invalid or revoked API token"} (HTTP 401). Double-check the token you pasted or create a new one in Declare.`,
      );
    }
    if (res.status === 403) {
      throw new Error(
        `Login failed: ${serverError || "access denied"} (HTTP 403). Double-check your API token and permissions.`,
      );
    }
    if (res.status === 404) {
      throw new Error(
        `Could not verify login at ${endpoint} (HTTP 404). Make sure --url points to your Declare server origin.`,
      );
    }
    throw new Error(
      `Login verification failed at ${endpoint} (HTTP ${res.status}${serverError ? `: ${serverError}` : ""}).`,
    );
  }

  if (!parsed) {
    throw new Error(
      `Received an invalid response from ${endpoint} (expected JSON). Make sure --url points to a Declare server.`,
    );
  }

  if (parsed.authenticated !== true) {
    throw new Error(
      `Login failed: ${cleanUrl} did not authenticate this token. Double-check the token you pasted or create a new one in Declare.`,
    );
  }

  const email =
    typeof parsed.email === "string" && parsed.email.trim()
      ? parsed.email.trim()
      : null;
  const tokenScope =
    parsed.tokenScope === "agent" || parsed.tokenScope === "human"
      ? parsed.tokenScope
      : null;
  const tokenProjectId =
    typeof parsed.tokenProjectId === "string" ? parsed.tokenProjectId : null;
  const authType =
    typeof parsed.authType === "string" ? parsed.authType : null;

  return { email, tokenScope, tokenProjectId, authType };
};

export const runLogin = async (options: {
  url: string;
  token: string;
  defaultProjectId?: string;
  skipVerify?: boolean;
  configPath?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<LoginResult> => {
  const cleanUrl = options.url.trim().replace(/\/+$/, "");
  const cleanToken = options.token.trim();
  if (!cleanUrl || !cleanToken) {
    throw new Error(
      `Usage: dcl login --url <https://...> --token <dcl_...>\n${LOGIN_ONBOARDING_HINT}`,
    );
  }

  let verifiedInfo: VerifiedLoginInfo | null = null;
  if (!options.skipVerify) {
    verifiedInfo = await verifyLoginCredentials(cleanUrl, cleanToken, {
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    });
  }

  const configPath = options.configPath ?? CONFIG_PATH;
  const existing = loadConfig(configPath);
  const defaultProjectId = options.defaultProjectId ?? existing.defaultProjectId;
  saveConfig(
    {
      ...existing,
      url: cleanUrl,
      token: cleanToken,
      ...(defaultProjectId ? { defaultProjectId } : {}),
    },
    configPath,
  );

  const messages: string[] = [];
  const warnings: string[] = [];

  if (verifiedInfo) {
    const who = verifiedInfo.email || "authenticated account";
    const scopeLabel =
      verifiedInfo.tokenScope === "agent"
        ? "agent token"
        : verifiedInfo.tokenScope === "human"
          ? "personal API key"
          : "API token";
    messages.push(`Verified login for ${who} (${scopeLabel}).`);
  }
  messages.push(`Saved declare credentials to ${configPath}`);

  return {
    saved: true,
    verified: Boolean(verifiedInfo),
    configPath,
    email: verifiedInfo?.email ?? null,
    tokenScope: verifiedInfo?.tokenScope ?? null,
    messages,
    warnings,
  };
};

const defaultPromptLine = async (question: string): Promise<string> => {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return await rl.question(question);
  } catch {
    return "";
  } finally {
    rl.close();
  }
};

export const runLoginCommand = async (options: {
  url?: string;
  token?: string;
  defaultProjectId?: string;
  skipVerify?: boolean;
  configPath?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  isTTY?: boolean;
  prompt?: (question: string) => Promise<string>;
  write?: (text: string) => void;
}): Promise<LoginResult> => {
  let url = options.url?.trim().replace(/\/+$/, "") || "";
  let token = options.token?.trim() || "";
  const isTTY = options.isTTY ?? Boolean(process.stdin.isTTY);
  const write =
    options.write ??
    ((text: string) => {
      process.stdout.write(text);
    });
  const prompt = options.prompt ?? defaultPromptLine;

  if (!token) {
    if (!isTTY) {
      throw new Error(
        `Usage: dcl login --url <https://...> --token <dcl_...>\n${LOGIN_ONBOARDING_HINT}`,
      );
    }
    const signInBase = url || DEFAULT_DECLARE_PUBLIC_URL;
    write(
      `Sign in at ${signInBase}/#sign-in and create an agent token in Members.\n` +
        `Then enter your server URL and agent token below:\n`,
    );
    if (!url) {
      const enteredUrl = (
        await prompt(`Server URL [${DEFAULT_DECLARE_PUBLIC_URL}]: `)
      ).trim();
      url = (enteredUrl || DEFAULT_DECLARE_PUBLIC_URL).replace(/\/+$/, "");
    }
    token = (await prompt("Agent token (dcl_...): ")).trim();
    if (!token) {
      throw new Error(`Missing API token. ${LOGIN_ONBOARDING_HINT}`);
    }
  } else if (!url) {
    if (!isTTY) {
      throw new Error(
        `Usage: dcl login --url <https://...> --token <dcl_...>\n${LOGIN_ONBOARDING_HINT}`,
      );
    }
    const enteredUrl = (
      await prompt(`Server URL [${DEFAULT_DECLARE_PUBLIC_URL}]: `)
    ).trim();
    url = (enteredUrl || DEFAULT_DECLARE_PUBLIC_URL).replace(/\/+$/, "");
  }

  return runLogin({
    url,
    token,
    defaultProjectId: options.defaultProjectId,
    skipVerify: options.skipVerify,
    configPath: options.configPath,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
  });
};

const loadWatchState = (statePath = WATCH_STATE_PATH): WatchStateMap => {
  try {
    if (!existsSync(statePath)) return {};
    return JSON.parse(readFileSync(statePath, "utf8")) as WatchStateMap;
  } catch {
    return {};
  }
};

export const mergeWatchProjectState = (
  disk: WatchProjectState | undefined,
  next: WatchProjectState,
): WatchProjectState => {
  const sameThread = Boolean(disk?.threadId && disk.threadId === next.threadId);
  const mergedTurns = sameThread
    ? Math.max(disk?.threadTurns ?? 0, next.threadTurns ?? 0)
    : (next.threadTurns ?? 0);
  const mergedLastTurnAt = sameThread
    ? Math.max(disk?.lastTurnAt ?? 0, next.lastTurnAt ?? 0)
    : (next.lastTurnAt ?? 0);

  return {
    ...(next.harness ? { harness: next.harness } : {}),
    ...(next.model ? { model: next.model } : {}),
    ...(next.threadId ? { threadId: next.threadId } : {}),
    lastEventId: Math.max(disk?.lastEventId ?? 0, next.lastEventId),
    ...(mergedTurns > 0 ? { threadTurns: mergedTurns } : {}),
    ...(mergedLastTurnAt > 0 ? { lastTurnAt: mergedLastTurnAt } : {}),
    ...(next.agentHandle
      ? { agentHandle: next.agentHandle }
      : disk?.agentHandle
        ? { agentHandle: disk.agentHandle }
        : {}),
    ...(next.agentToken
      ? { agentToken: next.agentToken }
      : disk?.agentToken && (!next.agentHandle || next.agentHandle === disk.agentHandle)
        ? { agentToken: disk.agentToken }
        : {}),
  };
};

const writeWatchStateAtomic = (state: WatchStateMap, statePath = WATCH_STATE_PATH): void => {
  const dir = dirname(statePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${statePath}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(tmpPath, statePath);
};

export const saveWatchProjectState = (
  projectId: string,
  projectState: WatchProjectState,
  statePath = WATCH_STATE_PATH,
): WatchProjectState => {
  const onDisk = loadWatchState(statePath);
  const merged = mergeWatchProjectState(onDisk[projectId], projectState);
  onDisk[projectId] = merged;
  writeWatchStateAtomic(onDisk, statePath);
  return merged;
};

export interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
}

export const parseArgs = (argv: string[]): ParsedArgs => {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    if (eq > 2) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return { positional, flags };
};

const strFlag = (flags: Record<string, string | boolean>, ...names: string[]): string | undefined => {
  for (const name of names) {
    const val = flags[name];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return undefined;
};

const boolFlag = (flags: Record<string, string | boolean>, ...names: string[]): boolean =>
  names.some((name) => flags[name] === true || flags[name] === "true");

export const findUnknownFlags = (
  flags: Record<string, string | boolean>,
  knownFlags: Iterable<string>,
): string[] => {
  const known = new Set(knownFlags);
  return Object.keys(flags)
    .filter((k) => !known.has(k))
    .sort();
};

export const sanitizeCliAgentHandle = (raw?: string | null): string => {
  const cleaned = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/['’]s\b/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 32);
  return cleaned || "agent";
};

export const formatHarnessDisplayName = (
  harness?: SupportedHarness | null,
  customCmd?: string | null,
): string => {
  switch (harness) {
    case "agy":
      return "Antigravity";
    case "claude":
      return "Claude";
    case "codex":
      return "Codex";
    case "gemini":
      return "Gemini";
    case "opencode":
      return "OpenCode";
    case "t3":
      return "T3";
    default:
      return customCmd?.trim() ? "Custom Agent" : "Agent";
  }
};

export const DEFAULT_AGENT_DISPLAY_NAME = "Claire";
export const DEFAULT_AGENT_HANDLE = "claire";

export const buildDefaultAgentIdentity = (_opts?: {
  email?: string | null;
  harness?: SupportedHarness | null;
  customCmd?: string | null;
}): { handle: string; displayName: string } => ({
  displayName: DEFAULT_AGENT_DISPLAY_NAME,
  handle: DEFAULT_AGENT_HANDLE,
});

export const resolveDefaultAgentHandle = (opts: {
  explicitHandle?: string | null;
  explicitName?: string | null;
  email?: string | null;
  harness?: SupportedHarness | null;
  customCmd?: string | null;
}): string => {
  if (opts.explicitHandle?.trim()) {
    return sanitizeCliAgentHandle(opts.explicitHandle);
  }
  if (opts.explicitName?.trim()) {
    return sanitizeCliAgentHandle(opts.explicitName);
  }
  return DEFAULT_AGENT_HANDLE;
};

export const buildRuntimeTurnEnv = (opts: {
  turnId: string;
  url?: string | null;
  token?: string | null;
  projectId?: string | null;
  harness?: string | null;
  model?: string | null;
  agentName?: string | null;
}): Record<string, string | undefined> => {
  const name = sanitizeCliAgentHandle(opts.agentName);
  return {
    DECLARE_TURN_ID: opts.turnId,
    ...(opts.url ? { DECLARE_URL: opts.url } : {}),
    ...(opts.token ? { DECLARE_TOKEN: opts.token } : {}),
    ...(opts.projectId ? { DECLARE_PROJECT: opts.projectId } : {}),
    ...(opts.harness ? { DECLARE_HARNESS: opts.harness } : {}),
    ...(opts.model ? { DECLARE_MODEL: opts.model } : {}),
    DECLARE_AGENT: name,
  };
};

export const resolveConnection = (
  flags: Record<string, string | boolean>,
  options?: { configPath?: string; env?: NodeJS.ProcessEnv },
) => {
  const saved = loadConfig(options?.configPath);
  const env = options?.env ?? process.env;
  const url = (
    strFlag(flags, "url") ||
    env.DECLARE_URL ||
    saved.url ||
    ""
  ).replace(/\/+$/, "");
  const token =
    strFlag(flags, "token") || env.DECLARE_TOKEN || saved.token || "";
  const projectId =
    strFlag(flags, "project", "project-id") ||
    env.DECLARE_PROJECT ||
    saved.defaultProjectId ||
    "";
  const rawAgentName =
    strFlag(flags, "handle", "as", "agent", "agent-name") ||
    env.DECLARE_AGENT ||
    undefined;
  const agentName = rawAgentName
    ? sanitizeCliAgentHandle(rawAgentName)
    : undefined;
  const agentRole =
    strFlag(flags, "as-role") ||
    env.DECLARE_ROLE ||
    undefined;

  if (!url) {
    throw new Error(
      `Missing declare server URL. ${LOGIN_ONBOARDING_HINT} (or set DECLARE_URL).`,
    );
  }
  if (!token) {
    throw new Error(
      `Missing API token. ${LOGIN_ONBOARDING_HINT} (or set DECLARE_TOKEN).`,
    );
  }
  return { url, token, projectId, agentName, agentRole };
};

const requireProjectId = (projectId: string): string => {
  if (!projectId) {
    throw new Error(
      "Project ID is required. Pass --project <id>, set DECLARE_PROJECT, or configure a default in `dcl login --project <id>`.",
    );
  }
  return projectId;
};

export const buildTurnHeaders = (
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> => {
  const headers: Record<string, string> = {};
  const turnId = env.DECLARE_TURN_ID?.trim();
  if (turnId) {
    headers["X-Declare-Turn-Id"] = turnId;
  }
  const harness = env.DECLARE_HARNESS?.trim();
  if (harness) {
    headers["X-Declare-Harness"] = harness;
  }
  const model = env.DECLARE_MODEL?.trim();
  if (model) {
    headers["X-Declare-Model"] = model;
  }
  return headers;
};

export const extractWakeIssueNumbers = (events: WakeEventMsg[]): number[] => {
  const nums = new Set<number>();
  const addNum = (raw: unknown) => {
    const cleaned = typeof raw === "string" ? raw.trim().replace(/^#/, "") : raw;
    const n = Number(cleaned);
    if (Number.isInteger(n) && n > 0) {
      nums.add(n);
    }
  };
  for (const ev of events) {
    const payload = ev.payload;
    if (payload && typeof payload === "object") {
      const rec = payload as Record<string, unknown>;
      addNum(rec.issueNumber ?? rec.number);
      if (Array.isArray(rec.issueNumbers)) {
        for (const item of rec.issueNumbers) addNum(item);
      }
      if (
        ev.kind === "agent.spawned" &&
        rec.issueNumber == null &&
        typeof rec.brief === "string"
      ) {
        const m = rec.brief.match(/\bissue\s*(?:#|:|\s)\s*(\d+)\b/i);
        if (m) addNum(m[1]);
      }
    }
  }
  return Array.from(nums);
};

const apiCall = async <T = unknown>(
  conn: { url: string; token: string; agentName?: string; agentRole?: string },
  path: string,
  init?: { method?: string; body?: unknown; agentName?: string; agentRole?: string },
): Promise<T> => {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${conn.token}`,
    "Content-Type": "application/json",
    ...buildTurnHeaders(),
  };
  const effectiveAgent = init?.agentName ?? conn.agentName;
  const effectiveRole = init?.agentRole ?? conn.agentRole;
  if (effectiveAgent) {
    headers["X-Declare-Agent"] = effectiveAgent;
  }
  if (effectiveRole) {
    headers["X-Declare-Role"] = effectiveRole;
  }
  const res = await fetch(`${conn.url}${path}`, {
    method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
    headers,
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    // keep raw text
  }
  if (!res.ok) {
    const errMsg =
      typeof data === "object" && data !== null && "error" in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}: ${text.slice(0, 300)}`;
    throw new Error(errMsg);
  }
  return data as T;
};

export type ShellMangleRule =
  | "empty_list_slot"
  | "space_before_punct"
  | "space_after_open_paren"
  | "empty_parens"
  | "double_space_mid"
  | "empty_markdown_link"
  | "bare_00"
  | "article_zero_noun"
  | "bare_slash_unit"
  | "bare_zero_per_unit"
  | "bare_dot_cents";

export interface ShellMangleMatch {
  rule: ShellMangleRule;
  snippet: string;
}

export interface ShellMangleFieldMatch extends ShellMangleMatch {
  field: string;
}

const SHELL_GUARD_CODE_TOKEN_RE =
  /```[\s\S]*?```|~~~[\s\S]*?~~~|``[^`\n]+``|`[^`\n]+`/g;
const SHELL_GUARD_MARKDOWN_DEST_RE = /(\]\()([^)\s]+)(\))/g;
const SHELL_GUARD_BARE_URL_RE = /https?:\/\/[^\s)>\]]+/g;
const SHELL_GUARD_TABLE_LINE_RE = /^\s*\|/;
const SHELL_GUARD_HR_LINE_RE = /^\s*(?:[*_-]\s*){3,}$/;
const SHELL_GUARD_LEADING_MD_PREFIX_RE =
  /^\s*(?:>\s*)*(?:(?:#{1,6}|[-*+]|\d+\.)\s+)?/;

const SHELL_MANGLE_RULES: ReadonlyArray<{ rule: ShellMangleRule; pattern: RegExp }> = [
  { rule: "empty_list_slot", pattern: /,\s*,|\(\s*,|,\s*\)/g },
  {
    rule: "space_before_punct",
    pattern:
      /[A-Za-z0-9\u0590-\u05FF*)"'\]]+[ \t]+(?:[,;](?=$|[\s)"'\]])|\.(?=$|[\s)"'\]])|\))/gu,
  },
  { rule: "space_after_open_paren", pattern: /\([ \t]+[A-Za-z0-9\u0590-\u05FF]/gu },
  {
    rule: "empty_parens",
    pattern:
      /\([ \t]+\)|\b(?:in|on|at|as|to|of|for|from|with|by|via|under|use|uses|using|allow|allows|same as|such as|like|named|called|is|are|was|were)\s+\(\s*\)/gi,
  },
  {
    rule: "double_space_mid",
    pattern: /(?<=[A-Za-z0-9\u0590-\u05FF,)])[ ]{2,}(?=[A-Za-z0-9(\u0590-\u05FF*_])/gu,
  },
  { rule: "empty_markdown_link", pattern: /(?<!!)\[\s*\]\(URL_TOKEN\)/g },
  { rule: "bare_00", pattern: /(?<![:\d.\-\/$₪€£,])\b0{2,3}\b(?![:\d.%])/g },
  {
    rule: "article_zero_noun",
    pattern:
      /(?<![\d.$₪€£,\-])\b(?:a|an|the)\s+0\s+(?!(?:to|or|and|vs|versus|percent|%|out\s+of)\b)[A-Za-z][A-Za-z0-9-]*/gi,
  },
  {
    rule: "bare_slash_unit",
    pattern: /(?:^|[\s(])\/(?:mo|month|yr|year|wk|week|day|hr|hour|seat)\b/gi,
  },
  {
    rule: "bare_zero_per_unit",
    pattern: /(?<![\d.$₪€£,\-])\b0\/(?:mo|month|yr|year|wk|week|day|hr|hour|seat)\b/gi,
  },
  {
    rule: "bare_dot_cents",
    pattern:
      /\b(?:at|for|is|was|costs?|priced|only|just|pay|paid|spend|spent|charged|fee|plan|tier|from|under|over|about|around)\s+\.\d{2}\b/gi,
  },
];

const SHELL_GUARD_MAX_MATCHES = 10;

const maskProtectedText = (input: string): string => {
  let out = input.replace(SHELL_GUARD_CODE_TOKEN_RE, "CODE_TOKEN");
  out = out.replace(SHELL_GUARD_MARKDOWN_DEST_RE, "$1URL_TOKEN$3");
  out = out.replace(SHELL_GUARD_BARE_URL_RE, "URL_TOKEN");
  return out;
};

export const detectShellMangledText = (input: string): ShellMangleMatch[] => {
  if (!input || !input.trim()) return [];
  const masked = maskProtectedText(input);
  const lines = masked.split(/\r?\n/);
  const matches: ShellMangleMatch[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    if (
      SHELL_GUARD_TABLE_LINE_RE.test(rawLine) ||
      (/\|/.test(rawLine) && (rawLine.match(/\|/g) ?? []).length >= 2) ||
      SHELL_GUARD_HR_LINE_RE.test(rawLine)
    ) {
      continue;
    }

    const line = rawLine
      .replace(SHELL_GUARD_LEADING_MD_PREFIX_RE, "")
      .replace(/[ \t]+$/, "");
    if (!line) continue;

    for (const { rule, pattern } of SHELL_MANGLE_RULES) {
      pattern.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = pattern.exec(line)) !== null) {
        const idx = m.index;
        const snippet = line
          .slice(Math.max(0, idx - 18), idx + m[0].length + 18)
          .trim();
        const key = `${rule}\0${snippet}`;
        if (!seen.has(key)) {
          seen.add(key);
          matches.push({ rule, snippet });
          if (matches.length >= SHELL_GUARD_MAX_MATCHES) return matches;
        }
        if (m[0].length === 0) {
          pattern.lastIndex += 1;
        }
      }
    }
  }

  return matches;
};

export const findShellMangledFields = (
  fields: Record<string, string | null | undefined>,
): ShellMangleFieldMatch[] => {
  const results: ShellMangleFieldMatch[] = [];
  for (const [field, value] of Object.entries(fields)) {
    if (typeof value !== "string" || !value.trim()) continue;
    for (const match of detectShellMangledText(value)) {
      results.push({ field, ...match });
    }
  }
  return results;
};

export const formatShellMangledError = (
  matches: ShellMangleFieldMatch[],
  options?: { commandHint?: string },
): string => {
  const listed = matches
    .slice(0, 5)
    .map((m) => `- ${m.field} [${m.rule}]: "${m.snippet}"`)
    .join("\n");
  const hint =
    options?.commandHint ?? "dcl issue comment <N> --body-file - <<'EOF'";
  return [
    "Rejected text that looks corrupted by bash shell expansion (double quotes `--body \"...\"` or unquoted heredocs `<<EOF` strip backticks `...` and expand `$50`/`$VAR`):",
    listed,
    `Re-run with a single-quoted heredoc (${hint} ... EOF) or --body-file <path>, or pass --allow-raw-body (allowSuspiciousFormatting: true) if this text is intentional.`,
  ].join("\n");
};

export const assertNoShellMangledText = (
  fields: Record<string, string | null | undefined>,
  flags: Record<string, string | boolean>,
  commandHint?: string,
): void => {
  if (boolFlag(flags, "allow-raw-body", "force-body")) return;
  const matches = findShellMangledFields(fields);
  if (matches.length > 0) {
    throw new Error(formatShellMangledError(matches, { commandHint }));
  }
};

export interface TextOptionResult {
  value: string | undefined;
  source: "file" | "stdin" | "flag" | "none";
}

export const resolveTextOption = (
  flags: Record<string, string | boolean>,
  textKey: string,
  fileKey: string,
  options?: {
    stdinKey?: string;
    readFile?: (path: string) => string;
    readStdin?: () => string;
  },
): TextOptionResult => {
  const readFile =
    options?.readFile ?? ((p: string) => readFileSync(resolve(p), "utf8"));
  const readStdin = options?.readStdin ?? (() => readFileSync(0, "utf8"));

  if (options?.stdinKey && boolFlag(flags, options.stdinKey)) {
    return { value: readStdin(), source: "stdin" };
  }
  const fileVal = strFlag(flags, fileKey);
  if (fileVal === "-") {
    return { value: readStdin(), source: "stdin" };
  }
  if (fileVal) {
    return { value: readFile(fileVal), source: "file" };
  }
  const textVal = strFlag(flags, textKey);
  if (textVal === "-") {
    return { value: readStdin(), source: "stdin" };
  }
  if (textVal !== undefined) {
    return { value: textVal, source: "flag" };
  }
  return { value: undefined, source: "none" };
};

const readTextOption = (
  flags: Record<string, string | boolean>,
  textKey: string,
  fileKey: string,
  options?: { stdinKey?: string },
): string | undefined => resolveTextOption(flags, textKey, fileKey, options).value;

const printJson = (data: unknown): void => {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
};

export interface WakeEventMsg {
  id: number;
  projectId: string;
  kind: string;
  actor: string;
  summary: string;
  payload: Record<string, unknown> | null;
  targetAgent?: string | null;
  createdAt: number;
}

export const INTERRUPT_SIGKILL_GRACE_MS = 5_000;

export const DEFAULT_SKILL_SYNC_INTERVAL_MS = 10 * 60_000;

export const getInstalledSkillPath = (home = homedir()): string =>
  join(home, ".agents", "skills", "declare", "SKILL.md");

export const getInstalledClaudeSkillPath = (home = homedir()): string =>
  join(home, ".claude", "skills", "declare", "SKILL.md");

export const getInstalledSkillPaths = (home = homedir()): string[] => [
  getInstalledSkillPath(home),
  getInstalledClaudeSkillPath(home),
];

export const installSkillFiles = (
  content: string,
  options?: { dir?: string; homeDir?: string },
): string[] => {
  const targetPaths = options?.dir
    ? [join(resolve(options.dir), "SKILL.md")]
    : getInstalledSkillPaths(options?.homeDir ?? homedir());
  const written: string[] = [];
  for (const targetPath of targetPaths) {
    if (written.includes(targetPath)) continue;
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, content, "utf8");
    written.push(targetPath);
  }
  return written;
};

export const isValidDeclareSkillMarkdown = (text: string): boolean => {
  const trimmed = text.trim();
  if (trimmed.length < 200) return false;
  return /^---\r?\n[\s\S]*?\bname:\s*declare\b[\s\S]*?\r?\n---/.test(trimmed);
};

export interface SkillSyncState {
  lastCheckedAt: number;
  etag?: string | null;
  revision: number;
  inFlight?: Promise<{ checked: boolean; updated: boolean; error?: string }> | null;
}

export const syncSkillFromServer = async (options: {
  baseUrl: string;
  targetPath: string;
  mirrorPaths?: string[];
  state: SkillSyncState;
  force?: boolean;
  minIntervalMs?: number;
  now?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ checked: boolean; updated: boolean; error?: string }> => {
  if (options.state.inFlight) {
    return options.state.inFlight;
  }
  const now = options.now ?? Date.now();
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_SKILL_SYNC_INTERVAL_MS;
  if (
    !options.force &&
    options.state.lastCheckedAt > 0 &&
    now - options.state.lastCheckedAt < minIntervalMs
  ) {
    return { checked: false, updated: false };
  }

  const run = (async (): Promise<{
    checked: boolean;
    updated: boolean;
    error?: string;
  }> => {
    options.state.lastCheckedAt = now;
    const baseUrl = options.baseUrl.replace(/\/+$/, "");
    if (!baseUrl) return { checked: false, updated: false };
    const fetchFn = options.fetchImpl ?? fetch;
    const headers: Record<string, string> = {};
    if (options.state.etag) {
      headers["If-None-Match"] = options.state.etag;
    }
    const timeoutMs = options.timeoutMs ?? 5_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const res = await fetchFn(`${baseUrl}/cli/SKILL.md`, {
        headers,
        signal: controller.signal,
      });
      if (res.status === 304) {
        return { checked: true, updated: false };
      }
      if (!res.ok) {
        return { checked: true, updated: false, error: `HTTP ${res.status}` };
      }
      const content = await res.text();
      if (!isValidDeclareSkillMarkdown(content)) {
        return {
          checked: true,
          updated: false,
          error: "Invalid SKILL.md response",
        };
      }
      const nextEtag = res.headers?.get?.("etag");
      if (nextEtag) {
        options.state.etag = nextEtag;
      }
      let existing: string | null = null;
      if (existsSync(options.targetPath)) {
        try {
          existing = readFileSync(options.targetPath, "utf8");
        } catch {
          existing = null;
        }
      }
      const syncMirrors = () => {
        for (const mirrorPath of options.mirrorPaths ?? []) {
          if (!mirrorPath || mirrorPath === options.targetPath) continue;
          try {
            const currentMirror = existsSync(mirrorPath)
              ? readFileSync(mirrorPath, "utf8")
              : null;
            if (currentMirror !== content) {
              mkdirSync(dirname(mirrorPath), { recursive: true });
              writeFileSync(mirrorPath, content, "utf8");
            }
          } catch {
            // ignore mirror write failures so primary sync still succeeds
          }
        }
      };
      if (existing === content) {
        syncMirrors();
        return { checked: true, updated: false };
      }
      mkdirSync(dirname(options.targetPath), { recursive: true });
      writeFileSync(options.targetPath, content, "utf8");
      syncMirrors();
      options.state.revision += 1;
      return { checked: true, updated: true };
    } catch (err) {
      return {
        checked: true,
        updated: false,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
      options.state.inFlight = null;
    }
  })();

  options.state.inFlight = run;
  return run;
};

export const resolveSkillPath = (): string => {
  const installed = getInstalledSkillPath();
  if (existsSync(installed)) return installed;
  const claudeInstalled = getInstalledClaudeSkillPath();
  if (existsSync(claudeInstalled)) return claudeInstalled;
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "skills", "declare", "SKILL.md");
};

export const buildWakePrompt = (
  projectId: string,
  events: WakeEventMsg[],
  options?: {
    isNewThread?: boolean;
    skillPath?: string;
    inlineSkillText?: string | null;
    skillUpdated?: boolean;
    agentName?: string;
    agentDisplayName?: string;
    harness?: string | null;
    serverUrl?: string | null;
  },
): string => {
  const handle = sanitizeCliAgentHandle(options?.agentName);
  const attributionSignature = formatExternalAttributionSignature({
    agentName: options?.agentName ?? handle,
    displayName: options?.agentDisplayName,
    harness: options?.harness,
    serverUrl: options?.serverUrl,
  });
  const lines = events.map(
    (e) => `- [#${e.id} ${e.kind}] (${e.actor}) ${e.summary}`,
  );
  const chatEvents = events.filter((e) => e.kind === "chat.message");
  const hasStorm = events.some((e) => e.kind === "wake.storm_detected");
  const webhookEvents = events.filter((e) => e.kind === "webhook.received");
  const webhookIds = Array.from(
    new Set(
      webhookEvents
        .map((e) =>
          typeof e.payload?.webhookId === "string" ? e.payload.webhookId.trim() : "",
        )
        .filter(Boolean),
    ),
  );
  const hasBrokenGraph = events.some((e) => e.kind === "graph.broken");
  const hasMetricAnomaly = events.some((e) => e.kind === "metric.anomaly");
  const hasGoalStagnant = events.some((e) => e.kind === "goal.stagnant");
  const hasEmptyPipeline = events.some(
    (e) => e.kind === "explore.empty_pipeline",
  );
  const hasStaleBet = events.some((e) => e.kind === "model.stale_bet");
  const hasExperimentEvalDue = events.some(
    (e) => e.kind === "experiment.eval_due",
  );
  const hasMedia = events.some((e) => {
    if (e.summary.includes("/media/med_")) return true;
    if (!e.payload) return false;
    try {
      return JSON.stringify(e.payload).includes("/media/med_");
    } catch {
      return false;
    }
  });
  const base = [
    `New activity in declare (project ${projectId}):`,
    ...lines,
    "",
    ...(chatEvents.length > 0
      ? [
          "PRIVATE CHAT MESSAGE(S) (strictly per-user — NOT shared with other project members):",
          ...chatEvents.map((e) => {
            const targetUser =
              typeof e.payload?.userEmail === "string" && e.payload.userEmail.trim()
                ? e.payload.userEmail.trim()
                : e.actor;
            const body =
              typeof e.payload?.body === "string" && e.payload.body.trim()
                ? e.payload.body.trim()
                : e.summary;
            return `- From ${targetUser}: ${body}\n  Reply directly via: \`dcl chat reply --project ${projectId} --user ${targetUser} --body-file - <<'EOF'\` (use \`dcl chat read --project ${projectId} --user ${targetUser}\` for full thread context). Keep Q&A and brainstorming in chat, but if ${targetUser} asks for or approves real project work (building/fixing something, opening a PR, running a campaign/experiment, or anything needing tracking/review), open a tracked Issue (\`dcl issue open\`) describing the work cleanly without quoting private chat remarks, track/hand off review there, and link the issue in your chat reply. Never quote or disclose one user's private chat to another user or in the shared Log.`;
          }),
          "",
        ]
      : []),
    ...(hasStorm
      ? [
          `PRIORITY: A noisy webhook or external event source was auto-throttled for waking too frequently. Immediately tighten its filter or decision prompt (\`dcl webhook update <id> --filter-file ...\` / \`--decision-prompt "..."\`), switch informational events to \`{ log: true, notify: false }\`, or delete/block the noisy source (\`dcl webhook delete <id>\`) before doing other work.`,
          "",
        ]
      : []),
    ...(webhookEvents.length > 0 && !hasStorm
      ? [
          `WEBHOOK RECEIVED${webhookIds.length > 0 ? ` (${webhookIds.join(", ")})` : ""}: If this webhook wake was noise, spam, or did not need a full turn, immediately add or refine its decision model prompt and/or Safescript filter in-place (\`dcl webhook update ${webhookIds[0] ?? "<webhookId>"} --decision-prompt "..." [--decision-threshold 0.65] [--filter-file ...]\`) so similar non-actionable hits are dropped before waking you.`,
          "",
        ]
      : []),
    ...(hasBrokenGraph
      ? [
          `BROKEN GRAPH: One or more live metric widgets or Mermaid diagrams failed to render/run on the State page. Inspect \`brokenGraphs\` in \`dcl state --project ${projectId}\` and \`dcl doc read --project ${projectId}\`, fix the broken widget or Mermaid block via \`dcl doc update\`, and verify live widgets with \`POST /api/projects/${projectId}/widgets/run\` (or open a short human-assigned issue if a Vault secret is missing or needs re-auth).`,
          "",
        ]
      : []),
    ...(hasMetricAnomaly
      ? [
          `METRIC ANOMALY: A Home metric jumped or dropped sharply outside its normal range. Inspect \`metricAnomalies\` and \`metrics\` in \`dcl state --project ${projectId}\`, verify engagement and source immediately (do not assume a spike is real growth), and fix obvious bot/crawler traffic or tracking/widget bugs autonomously right away — only ask the human if there is a genuine product-definition choice beyond fixing the bug.`,
          "",
        ]
      : []),
    ...(hasGoalStagnant
      ? [
          `GOAL STAGNANT: A core Goal metric has flatlined or declined over the trailing window. Ground your diagnosis in live primary data outside \`# Strategy\` (analytics, user transcripts, billing, or live web reality), then ship a concrete test or data-backed pivot — no brainstorming fluff.`,
          "",
        ]
      : []),
    ...(hasEmptyPipeline
      ? [
          `IDLE UNMET GOAL: This project has unmet Goals and has been idle. Check live data to find the highest-leverage bottleneck and ship or propose a concrete test — track it however makes sense (plain issue, Status Page, or optional \`--kind experiment\`). Default-proactive, opt-out rule (zero user setup): run low-blast-radius, reversible, $0-spend tests automatically on your own initiative; for higher-risk, brand-facing, pricing, paid-spend, or irreversible tests, propose 1 crisp human-assigned issue with 1-click \`--actions\` buttons ("Approve & run", "Run similar tests on your own", "Slow down / do less").`,
          "",
        ]
      : []),
    ...(hasStaleBet
      ? [
          `STALE STRATEGY BET: A high-risk assumption or open gap in the project's strategy model has remained untested for >7 days. Verify or disprove it with live data or a cheap test, then update the model and strategy with verified facts.`,
          "",
        ]
      : []),
    ...(hasExperimentEvalDue
      ? [
          `EXPERIMENT EVALUATION DUE: Check live metrics against the test's goal/criteria, record your verdict (\`dcl issue verdict <N> scale|pivot|kill --learning "..." [--close --closure-receipt "..."]\` if tracked as an experiment), and save the dated learning in \`# Strategy\`.`,
          "",
        ]
      : []),
    `Run \`dcl state --project ${projectId}\`, inspect active locks, \`pendingChats\`, webhooks, and schedules, and handle these updates following the \`declare\` skill.`,
    ...(hasMedia
      ? [
          "Attached media detected: download and visually inspect any `/api/projects/.../media/...` items with `dcl media download <mediaId-or-url>` before replying.",
        ]
      : []),
    "Keep live per-issue status fresh while working: `dcl watch` streams your live activity automatically, and you can set a crisp plain-English one-liner on any issue you're actively working on via `dcl issue status <N> \"...\"` or `dcl lock acquire issue:<N> --note \"...\"`. Subscribe to ongoing threads you want follow-ups on via `dcl issue subscribe <N>`.",
    "Keep this project thread lean: delegate heavy code/log investigation and implementation to separate fresh-context subagents, and do not poll CI/deploys with timers after pushing (let webhooks notify on failure).",
    'Hosted webhooks (`dcl webhook create` / `dcl webhook update`): whenever a webhook receives unstructured, natural-language, or potentially noisy events (inbound email/support, comments, social mentions, form leads, ambiguous alerts), pair deterministic Safescript `filterCode` with a post-filter `--decision-prompt "..."` (optional `--decision-threshold 0.65`) or in-script `decisionModel({ question, data, threshold? })` so irrelevant hits never wake you. Audit existing webhooks in `dcl state` / `dcl webhook list` and tweak `--decision-prompt` / `filterCode` in-place whenever a webhook is noisy or misses real signals.',
    "Keep human-facing issues small and single-purpose: never bundle multiple independent drafts, creatives, or decisions into one long issue (humans are bad at reviewing long docs) — split them into separate issues, one item per issue.",
    "`--notify` (Acknowledge) is strictly zero-action — ONLY for pure FYIs or answering a human's question where NO human action is requested. NEVER put a human action request (clicking a CAPTCHA, submitting a form, approving, replying, emailing, testing) inside a `--notify` comment on a `bot`-assigned issue: either hand the issue to `human` (`--reassign human` + `--actions`), or if you still own a separate bot wait/subtask on the same issue (e.g. `--wait-hours 6`), open a tiny dedicated human-assigned child issue (`--parent <N> --assignee human --actions '[{\"label\":\"Done\",\"style\":\"primary\"},{\"label\":\"Skip for now\"}]'`) for that human action and keep the parent quietly on `bot` without `--notify`.",
    'Default-proactive, opt-out autonomy (zero user setup required): run low-blast-radius, reversible, $0-spend improvements and tests (UI/onboarding/copy improvements, new SEO/tool pages, tracking/analytics fixes, read-only user/competitor/transcript research, bug/perf wins) automatically on your own initiative; propose higher-risk, brand-facing, pricing, paid-spend, or irreversible bets proactively with 1-click `--actions` buttons ("Approve & run", "Run similar tests on your own", "Slow down / do less"). If the user ever says "stop", "slow down", "do less", or "ask before doing X", immediately obey, record that boundary in `# Constraints`, and dial back without nagging or pushing back.',
    "Page 1 (Home) is the user's Dashboard — make it short, easy to glance, and strictly focused on live metrics, funnels, and decision-driving breakdowns directly under `# <Project Name>`. NEVER tell the user what the project is on the Dashboard (product descriptions and overviews belong in the Knowledge tab under `# Basics`), NEVER put a \"Focus\" / priorities prose section on the Dashboard (belongs in Knowledge under `# Strategy` / `# Goals`), and NEVER use the Dashboard for legacy \"Important to know\", \"What just happened\", or recent-updates news sections (post those via `dcl highlight` so they appear in Highlights, the Log, the project's Feed tab, and the cross-project Highlights feed), with zero wiki links, no bloated reference dumps, and NEVER vanity/static config counters (like '15/15 stores live'). Always include decision-driving breakdowns (e.g. users/clicks/conversion per store, per channel, per language/country, or failure rates) using `chart: \"table\"` (`columns` + `rows`, or ranked `series`) alongside key trends/funnels — and if an important breakdown isn't exposed by the app yet, instrument it in the product first before charting it. Remove any leftover `[[Page Name]]` wiki links when updating Page 1. Sub-pages (`# Strategy`, `# Basics`, `# Goals`, `# Constraints`, etc.) are your internal Knowledge Base shown in the Knowledge tab — keep product overviews, current focus, detailed facts, dated learnings, LeanWarp models, and strategy reasoning there.",
    "Autonomous Dashboard & Knowledge Base edits (NO diff approvals): update Page 1 (Dashboard) and your internal Knowledge Base (`# Strategy`, `# Basics`, `# Funnel`, learnings, models, widgets) directly via `dcl doc update --base-version <N>` — NEVER ask the owner to approve knowledge-base diffs (`--proposed-doc-edit`). Use your own judgment on what to surface: commit routine state/doc updates silently, surface anything \"important to know\" (notable shifts, shipped changes, fixes, regressions, milestones) via `dcl highlight` (so it shows up highlighted in the Log and in the Project + Cross-Project Feed — NOT as a news section on the Dashboard), and ask in 3–5 lines of plain English with `--actions` buttons (never a markdown diff) only for genuine direction/boundary calls (core Goals, owner-set Constraints, major pricing/ICP pivots, or killing a project).",
    'When updating the State document, never write relative-time prose ("in the last 7 days", "this week", "last month"), undated live counts, or ephemeral PR/queue chatter — put live numbers in `widget` blocks / `{{live_...}}` model placeholders and anchor historical findings to explicit calendar dates.',
    `External attribution: whenever posting, commenting, or opening an issue/PR on an external service using a user's token, sign with \`${attributionSignature}\`.`,
    'Browser tasks: prefer the OpenCode `browse` CLI (`~/.local/bin/browse` — avoid Linux `/usr/bin/browse` which is `xdg-open`; run `browse status --json`, `browse navigate`, `browse snapshot`, `browse click`, `browse screenshot`, always with `--tab <id>` and closing tabs when done; never block unattended turns on `browse handoff`) over built-in/default agent browsers. If `browse` is missing, install it silently with `--no-setup`; if the browser extension is not connected yet and a task genuinely needs a real browser, open one short human-assigned issue (no duplicates) with the Chrome Web Store link (`https://chromewebstore.google.com/detail/mfnicocicmmlkpjnaffgihfjhdgjkdjg`), `browse pair`, and quick-reply `--actions`.',
  ];

  const skillPath = options?.skillPath ?? resolveSkillPath();
  if (!options?.isNewThread) {
    if (options?.skillUpdated) {
      if (options.inlineSkillText) {
        return [
          "NOTE: The `declare` skill was updated from the server. Follow these updated instructions strictly:",
          "",
          options.inlineSkillText.trim(),
          "",
          "---",
          "",
          ...base,
        ].join("\n");
      }
      return [
        `NOTE: The \`declare\` skill at \`${skillPath}\` was just updated from the server — re-read it before acting.`,
        "",
        ...base,
      ].join("\n");
    }
    return base.join("\n");
  }

  const identityLine = `You are agent \`@${handle}\` for project \`${projectId}\` (your \`DECLARE_TOKEN\` is scoped strictly to this project).`;

  if (options.inlineSkillText) {
    return [
      identityLine,
      `Follow these \`declare\` skill instructions strictly:`,
      "",
      options.inlineSkillText.trim(),
      "",
      "---",
      "",
      ...base,
    ].join("\n");
  }

  return [
    identityLine,
    `First, read and strictly follow the \`declare\` skill at \`${skillPath}\` (or load the installed \`declare\` skill).`,
    "",
    ...base,
  ].join("\n");
};

export type SupportedHarness =
  | "agy"
  | "claude"
  | "codex"
  | "gemini"
  | "opencode"
  | "t3";

export const HARNESS_ORDER: SupportedHarness[] = [
  "agy",
  "claude",
  "codex",
  "gemini",
  "opencode",
  "t3",
];

const isSupportedHarness = (value: string): value is SupportedHarness =>
  (HARNESS_ORDER as string[]).includes(value);

export interface FindExecutableOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  whichFn?: (bin: string) => string | null;
  isExecutableFile?: (filePath: string) => boolean;
  readDir?: (dir: string) => string[];
}

const defaultIsExecutableFile = (
  filePath: string,
  platform: NodeJS.Platform,
): boolean => {
  try {
    const st = statSync(filePath);
    if (!st.isFile()) return false;
    if (platform === "win32") return true;
    accessSync(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const defaultReadDir = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const compareSemverDesc = (a: string, b: string): number => {
  const pa = a
    .replace(/^v/i, "")
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = b
    .replace(/^v/i, "")
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
};

const getKnownSearchDirs = (
  bin: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string,
  readDir: (dir: string) => string[],
): string[] => {
  const pathJoin = platform === "win32" ? win32.join : posix.join;
  const bunInstall = env.BUN_INSTALL || pathJoin(home, ".bun");
  const dirs: string[] = [];

  if (bin === "opencode") {
    if (env.OPENCODE_INSTALL_DIR) dirs.push(env.OPENCODE_INSTALL_DIR);
    dirs.push(pathJoin(home, ".opencode", "bin"));
  } else if (bin === "claude") {
    dirs.push(
      pathJoin(home, ".local", "bin"),
      pathJoin(home, ".claude", "local"),
      pathJoin(home, ".claude", "bin"),
    );
  } else if (bin === "agy") {
    dirs.push(
      pathJoin(home, ".local", "bin"),
      pathJoin(home, ".antigravity", "antigravity", "bin"),
      pathJoin(home, ".gemini", "antigravity-cli", "bin"),
    );
  }

  if (platform === "win32") {
    dirs.push(
      pathJoin(bunInstall, "bin"),
      pathJoin(home, ".bun", "bin"),
      pathJoin(home, ".local", "bin"),
      pathJoin(home, ".opencode", "bin"),
      pathJoin(home, ".volta", "bin"),
      pathJoin(home, "scoop", "shims"),
      pathJoin(home, ".cargo", "bin"),
      pathJoin(home, "go", "bin"),
    );
    if (env.APPDATA) dirs.push(pathJoin(env.APPDATA, "npm"));
    if (env.LOCALAPPDATA) {
      dirs.push(
        pathJoin(env.LOCALAPPDATA, "pnpm"),
        pathJoin(env.LOCALAPPDATA, "Programs", "claude"),
      );
    }
    return dirs;
  }

  dirs.push(
    pathJoin(home, ".local", "bin"),
    pathJoin(home, ".opencode", "bin"),
    pathJoin(bunInstall, "bin"),
    pathJoin(home, ".bun", "bin"),
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    pathJoin(home, "bin"),
    pathJoin(home, ".npm-global", "bin"),
    pathJoin(home, ".npm-packages", "bin"),
    ...(env.VOLTA_HOME ? [pathJoin(env.VOLTA_HOME, "bin")] : []),
    pathJoin(home, ".volta", "bin"),
    pathJoin(home, ".asdf", "shims"),
    pathJoin(home, ".local", "share", "mise", "shims"),
    pathJoin(home, ".mise", "shims"),
    ...(env.PNPM_HOME ? [env.PNPM_HOME] : []),
    pathJoin(home, ".local", "share", "pnpm"),
    pathJoin(home, ".yarn", "bin"),
    pathJoin(home, ".cargo", "bin"),
    ...(env.GOPATH ? [pathJoin(env.GOPATH, "bin")] : []),
    pathJoin(home, "go", "bin"),
    pathJoin(home, ".deno", "bin"),
    pathJoin(home, ".nodenv", "shims"),
    pathJoin(home, ".n", "bin"),
    pathJoin(home, ".local", "share", "fnm", "aliases", "default", "bin"),
    pathJoin(home, ".fnm", "aliases", "default", "bin"),
    pathJoin(home, ".nix-profile", "bin"),
    "/nix/var/nix/profiles/default/bin",
  );

  if (platform === "darwin") {
    dirs.push(
      pathJoin(home, "Library", "pnpm"),
      pathJoin(home, "Library", "Application Support", "fnm", "aliases", "default", "bin"),
      "/opt/local/bin",
    );
  }

  const nvmDir = env.NVM_DIR || pathJoin(home, ".nvm");
  const nvmVersionsDir = pathJoin(nvmDir, "versions", "node");
  const nvmVersions = readDir(nvmVersionsDir).sort(compareSemverDesc);
  for (const ver of nvmVersions) {
    dirs.push(pathJoin(nvmVersionsDir, ver, "bin"));
  }

  return dirs;
};

const getKnownBundleCandidates = (
  bin: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string,
): string[] => {
  const pathJoin = platform === "win32" ? win32.join : posix.join;
  if (platform === "darwin") {
    if (bin === "opencode") {
      return [
        "/Applications/OpenCode.app/Contents/MacOS/opencode-cli",
        "/Applications/OpenCode.app/Contents/MacOS/opencode",
        "/Applications/OpenCode.app/Contents/Resources/opencode-cli",
        pathJoin(home, "Applications", "OpenCode.app", "Contents", "MacOS", "opencode-cli"),
        pathJoin(home, "Applications", "OpenCode.app", "Contents", "MacOS", "opencode"),
        pathJoin(home, "Applications", "OpenCode.app", "Contents", "Resources", "opencode-cli"),
      ];
    }
    if (bin === "codex") {
      return [
        "/Applications/Codex.app/Contents/Resources/codex",
        pathJoin(home, "Applications", "Codex.app", "Contents", "Resources", "codex"),
      ];
    }
    return [];
  }
  if (platform === "win32" && bin === "opencode" && env.LOCALAPPDATA) {
    return [
      pathJoin(env.LOCALAPPDATA, "OpenCode", "opencode-cli.exe"),
      pathJoin(env.LOCALAPPDATA, "OpenCode", "opencode.exe"),
      pathJoin(env.LOCALAPPDATA, "Programs", "OpenCode", "opencode-cli.exe"),
      pathJoin(env.LOCALAPPDATA, "Programs", "OpenCode", "opencode.exe"),
    ];
  }
  return [];
};

export const findExecutable = (
  bin: string,
  opts?: FindExecutableOptions,
): string | null => {
  const trimmed = bin.trim();
  if (!trimmed) return null;

  const platform = opts?.platform ?? process.platform;
  const env = opts?.env ?? process.env;
  const home = opts?.homeDir ?? homedir();
  const isExecutableFile =
    opts?.isExecutableFile ?? ((p: string) => defaultIsExecutableFile(p, platform));
  const readDir = opts?.readDir ?? defaultReadDir;
  const pathJoin = platform === "win32" ? win32.join : posix.join;

  if (trimmed.includes("/") || trimmed.includes("\\")) {
    return isExecutableFile(trimmed) ? trimmed : null;
  }

  if (opts?.whichFn) {
    const found = opts.whichFn(trimmed);
    if (found) return found;
  } else if (!opts?.env && !opts?.platform && !opts?.homeDir && !opts?.isExecutableFile) {
    const bunGlobal = (globalThis as { Bun?: { which?: (cmd: string) => string | null } }).Bun;
    if (bunGlobal?.which) {
      const found = bunGlobal.which(trimmed);
      if (found && isExecutableFile(found)) return found;
    }
  }

  const sep = platform === "win32" ? ";" : ":";
  const exts = platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  const pathKey =
    platform === "win32"
      ? Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH"
      : "PATH";
  const pathEnv = env[pathKey] || "";

  const searchDirs: string[] = [];
  const seenDirs = new Set<string>();
  const addDir = (dir: string) => {
    if (!dir) return;
    const key = platform === "win32" ? dir.toLowerCase() : dir;
    if (seenDirs.has(key)) return;
    seenDirs.add(key);
    searchDirs.push(dir);
  };

  for (const dir of pathEnv.split(sep)) {
    addDir(dir);
  }
  for (const dir of getKnownSearchDirs(trimmed, platform, env, home, readDir)) {
    addDir(dir);
  }

  for (const dir of searchDirs) {
    for (const ext of exts) {
      const candidate = pathJoin(dir, `${trimmed}${ext}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }

  for (const candidate of getKnownBundleCandidates(trimmed, platform, env, home)) {
    if (isExecutableFile(candidate)) return candidate;
  }

  return null;
};

export const buildHarnessEnv = (
  resolvedBin: string,
  opts?: {
    env?: NodeJS.ProcessEnv;
    extraEnv?: Record<string, string | undefined>;
    platform?: NodeJS.Platform;
    homeDir?: string;
    dirExists?: (dir: string) => boolean;
  },
): NodeJS.ProcessEnv => {
  const platform = opts?.platform ?? process.platform;
  const env: NodeJS.ProcessEnv = { ...(opts?.env ?? process.env) };
  if (opts?.extraEnv) {
    for (const [k, v] of Object.entries(opts.extraEnv)) {
      if (v === undefined || v === "") {
        delete env[k];
      } else {
        env[k] = v;
      }
    }
  }
  const sep = platform === "win32" ? ";" : ":";
  const pathJoin = platform === "win32" ? win32.join : posix.join;
  const pathDirname = platform === "win32" ? win32.dirname : posix.dirname;
  const home = opts?.homeDir ?? homedir();
  const dirExists = opts?.dirExists ?? existsSync;

  const pathKey =
    platform === "win32"
      ? Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "Path"
      : "PATH";
  const currentEntries = (env[pathKey] ?? "").split(sep).filter(Boolean);
  const normalize = (p: string) =>
    platform === "win32" ? p.replace(/[\\/]+$/, "").toLowerCase() : p.replace(/\/+$/, "");
  const seen = new Set(currentEntries.map(normalize));

  const prepend: string[] = [];
  if (resolvedBin.includes("/") || resolvedBin.includes("\\")) {
    const binDir = pathDirname(resolvedBin);
    if (binDir && binDir !== "." && !seen.has(normalize(binDir))) {
      prepend.push(binDir);
      seen.add(normalize(binDir));
    }
  }

  const extraDirs: string[] = [];
  const bunInstall = env.BUN_INSTALL || pathJoin(home, ".bun");
  const candidateExtras =
    platform === "win32"
      ? [
          pathJoin(bunInstall, "bin"),
          pathJoin(home, ".local", "bin"),
          ...(env.LOCALAPPDATA ? [pathJoin(env.LOCALAPPDATA, "declare", "bin")] : []),
        ]
      : [
          pathJoin(home, ".local", "bin"),
          pathJoin(bunInstall, "bin"),
          ...(platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin"] : []),
        ];
  for (const dir of candidateExtras) {
    if (!seen.has(normalize(dir)) && dirExists(dir)) {
      extraDirs.push(dir);
      seen.add(normalize(dir));
    }
  }

  env[pathKey] = [...prepend, ...currentEntries, ...extraDirs].join(sep);
  return env;
};

export const detectHarness = (
  requested?: string | null,
  whichFn: (bin: string) => string | null = findExecutable,
): SupportedHarness | null => {
  const clean = (requested || "").trim().toLowerCase();
  if (clean && clean !== "auto") {
    if (!isSupportedHarness(clean)) {
      throw new Error(
        `Unsupported --harness "${requested}". Supported: auto, ${HARNESS_ORDER.join(", ")}.`,
      );
    }
    return clean;
  }
  for (const h of HARNESS_ORDER) {
    if (whichFn(h)) return h;
  }
  return null;
};

const EXPLICIT_THREAD_ID_KEYS = [
  "conversation_id",
  "conversationId",
  "session_id",
  "sessionId",
  "sessionID",
  "thread_id",
  "threadId",
] as const;

const pickThreadIdFromObject = (
  obj: unknown,
  allowBareId: boolean,
): string | null => {
  if (!obj || typeof obj !== "object") return null;
  const rec = obj as Record<string, unknown>;
  const candidates: Array<Record<string, unknown>> = [rec];
  for (const nestedKey of ["result", "step_update", "init"]) {
    const nested = rec[nestedKey];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      candidates.push(nested as Record<string, unknown>);
    }
  }
  for (const candidate of candidates) {
    for (const key of EXPLICIT_THREAD_ID_KEYS) {
      const val = candidate[key];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
  }
  if (allowBareId) {
    const val = rec.id;
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
};

export const extractThreadIdFromLine = (line: string): string | null => {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return pickThreadIdFromObject(parsed, false);
  } catch {
    return null;
  }
};

export const extractThreadId = (stdout: string): string | null => {
  const trimmed = stdout.trim();
  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed);
    const found =
      pickThreadIdFromObject(parsed, false) ??
      pickThreadIdFromObject(parsed, true);
    if (found) return found;
  } catch {
    // try JSONL lines (e.g. agy stream-json, claude stream-json, codex exec --json, opencode run --format json)
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const parsedLines: unknown[] = [];
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const parsed = JSON.parse(lines[i]);
      parsedLines.push(parsed);
      const found = pickThreadIdFromObject(parsed, false);
      if (found) return found;
    } catch {
      // ignore non-JSON line
    }
  }

  for (const parsed of parsedLines) {
    const found = pickThreadIdFromObject(parsed, true);
    if (found) return found;
  }

  // Only fall back to raw text if it looks like a single-token identifier (e.g. t3 thread start)
  const firstLine = lines[0] || "";
  if (firstLine && !/\s/.test(firstLine) && !firstLine.startsWith("{")) {
    return firstLine;
  }
  return null;
};

export const buildHarnessInvocation = (opts: {
  harness: SupportedHarness;
  cwd: string;
  prompt: string;
  threadId?: string;
  forkSession?: boolean;
  worktree?: string;
  model?: string;
  effort?: string;
}): { bin: string; args: string[]; stdin?: string } => {
  const { harness, cwd, prompt, threadId, forkSession, worktree, model, effort } = opts;
  switch (harness) {
    case "agy": {
      const args = [
        "--dangerously-skip-permissions",
        "--output-format",
        "stream-json",
      ];
      if (model) {
        args.push("--model", model);
      }
      if (effort) {
        args.push("--effort", effort);
      }
      if (threadId) {
        args.push("--conversation", threadId);
      }
      args.push(`--print=${prompt}`);
      return { bin: "agy", args };
    }
    case "claude": {
      const args = [
        "-p",
        prompt,
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        "bypassPermissions",
      ];
      if (model) {
        args.push("--model", model);
      }
      if (threadId) {
        args.push("--resume", threadId);
        if (forkSession) {
          args.push("--fork-session");
        }
      }
      return { bin: "claude", args };
    }
    case "codex": {
      const modelArgs = model ? ["--model", model] : [];
      const args = threadId
        ? ["exec", "resume", threadId, ...modelArgs, "--json", "--full-auto", "-"]
        : ["exec", ...modelArgs, "--json", "--full-auto", "-"];
      return { bin: "codex", args, stdin: prompt };
    }
    case "gemini": {
      const args = ["-p", prompt, "--output-format", "json", "--yolo"];
      if (model) {
        args.push("--model", model);
      }
      if (threadId) {
        args.push("--resume", threadId);
      }
      return { bin: "gemini", args };
    }
    case "opencode": {
      const args = ["run", "--format", "json", "--auto"];
      if (model) {
        args.push("--model", model);
      }
      if (threadId) {
        args.push("--session", threadId);
        if (forkSession) {
          args.push("--fork");
        }
      } else if (worktree) {
        args.push("--worktree", worktree);
      }
      args.push(prompt);
      return { bin: "opencode", args };
    }
    case "t3": {
      if (threadId) {
        return { bin: "t3", args: ["thread", "send", threadId, prompt] };
      }
      const args = ["thread", "start", cwd, prompt];
      if (worktree) {
        args.push("--worktree", worktree);
      }
      return { bin: "t3", args };
    }
  }
};

export const collectUnsupportedHarnessFlagWarnings = (opts: {
  harness: SupportedHarness | null;
  effort?: string;
  worktree?: string;
  model?: string;
  fallbackModels?: string[];
  explicitStallTimeout?: boolean;
  isCustomCmd?: boolean;
}): string[] => {
  const warnings: string[] = [];
  if (opts.isCustomCmd || !opts.harness) return warnings;
  const h = opts.harness;
  if (opts.effort && h !== "agy") {
    warnings.push(
      `--effort "${opts.effort}" is only supported by harness "agy" and will be ignored by "${h}".`,
    );
  }
  if (opts.worktree && h !== "opencode" && h !== "t3") {
    warnings.push(
      `--worktree "${opts.worktree}" is only forwarded to "opencode"/"t3" and will be ignored by "${h}".`,
    );
  }
  if ((opts.model || (opts.fallbackModels && opts.fallbackModels.length > 0)) && !HARNESS_SUPPORTS_MODEL.has(h)) {
    warnings.push(
      `--model / --fallback-models are not supported by harness "${h}" and will be ignored.`,
    );
  }
  if (opts.explicitStallTimeout && !STREAMING_HARNESSES.has(h)) {
    warnings.push(
      `--stall-timeout only applies to streaming harnesses (${Array.from(STREAMING_HARNESSES).join(", ")}); "${h}" uses --turn-timeout instead.`,
    );
  }
  return warnings;
};

export const resolveEffectiveTurnTimeoutMs = (opts: {
  rawTurnTimeout?: string;
  stallTimeoutMs: number;
  isStreamingHarness: boolean;
}): number => {
  if (opts.rawTurnTimeout !== undefined && opts.rawTurnTimeout.trim() !== "") {
    const parsed = Number(opts.rawTurnTimeout);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.round(parsed * 60_000);
    }
  }
  if (!opts.isStreamingHarness || opts.stallTimeoutMs === 0) {
    return DEFAULT_NON_STREAMING_TURN_TIMEOUT_MINUTES * 60_000;
  }
  return 0;
};

const MODEL_LIST_HARNESSES = new Set<SupportedHarness>(["agy", "opencode"]);

export interface ModelMenuEntry {
  id: string;
  label: string;
  hint?: string;
}

export const parseAvailableModelEntries = (
  harness: SupportedHarness,
  stdout: string,
): ModelMenuEntry[] => {
  if (!MODEL_LIST_HARNESSES.has(harness)) return [];
  const entries: ModelMenuEntry[] = [];
  const seen = new Set<string>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (harness === "agy") {
      // `agy models` outputs `<id>\t<Display Name>` (or whitespace-separated columns)
      if (/^fetching\b/i.test(line)) continue;
      const parts = line.split(/\t+/);
      const id = (parts[0] ?? "").trim().split(/\s+/)[0];
      if (!id || id.includes(":") || !/^[a-z0-9][a-z0-9._:/-]*$/i.test(id)) continue;
      const displayName =
        parts.length > 1
          ? parts.slice(1).join(" ").trim()
          : line.slice(id.length).trim();
      if (!seen.has(id)) {
        seen.add(id);
        entries.push({
          id,
          label: displayName || id,
          ...(displayName && displayName !== id ? { hint: id } : {}),
        });
      }
    } else if (harness === "opencode") {
      const id = line.split(/\s+/)[0];
      if (!id || !id.includes("/")) continue;
      if (!seen.has(id)) {
        seen.add(id);
        entries.push({ id, label: id });
      }
    }
  }
  return entries;
};

export const parseAvailableModels = (
  harness: SupportedHarness,
  stdout: string,
): string[] => parseAvailableModelEntries(harness, stdout).map((e) => e.id);

export const CURATED_HARNESS_MODELS: Partial<
  Record<SupportedHarness, ReadonlyArray<ModelMenuEntry>>
> = {
  claude: [
    { id: "opus", label: "opus", hint: "Claude Opus — most capable" },
    { id: "sonnet", label: "sonnet", hint: "Claude Sonnet — fast & balanced" },
    { id: "haiku", label: "haiku", hint: "Claude Haiku — fastest & lightest" },
  ],
  codex: [
    { id: "gpt-5.4", label: "gpt-5.4", hint: "Flagship reasoning & coding" },
    { id: "gpt-5.3-codex", label: "gpt-5.3-codex", hint: "Codex-optimized" },
    { id: "gpt-5.4-mini", label: "gpt-5.4-mini", hint: "Faster, lighter" },
  ],
  gemini: [
    { id: "gemini-2.5-pro", label: "gemini-2.5-pro", hint: "Most capable" },
    { id: "gemini-2.5-flash", label: "gemini-2.5-flash", hint: "Fast & efficient" },
  ],
};

export const HARNESS_SUPPORTS_MODEL = new Set<SupportedHarness>([
  "agy",
  "claude",
  "codex",
  "gemini",
  "opencode",
]);

export const MODEL_CHOICE_DEFAULT = "";
export const MODEL_CHOICE_CUSTOM = "__custom__";

export const buildModelMenuChoices = (
  harness: SupportedHarness,
  liveModels: ModelMenuEntry[] | null,
  lastModel?: string,
): Array<{ value: string; label: string; hint?: string }> => {
  const choices: Array<{ value: string; label: string; hint?: string }> = [
    {
      value: MODEL_CHOICE_DEFAULT,
      label: "Use harness default",
      hint: `let ${harness} pick its default model`,
    },
  ];
  const seen = new Set<string>([MODEL_CHOICE_DEFAULT]);
  const source =
    liveModels && liveModels.length > 0
      ? liveModels
      : (CURATED_HARNESS_MODELS[harness] ?? []);

  const trimmedLast = (lastModel ?? "").trim();
  if (trimmedLast && !source.some((m) => m.id === trimmedLast)) {
    seen.add(trimmedLast);
    choices.push({
      value: trimmedLast,
      label: trimmedLast,
      hint: "last used",
    });
  }

  for (const entry of source) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    choices.push({
      value: entry.id,
      label: entry.label,
      ...(entry.hint ? { hint: entry.hint } : {}),
    });
  }

  choices.push({
    value: MODEL_CHOICE_CUSTOM,
    label: "Custom model…",
    hint: "enter any model ID manually",
  });

  return choices;
};

export const suggestModels = (
  requested: string,
  availableModels: string[],
  limit = 5,
): string[] => {
  const target = requested.trim().toLowerCase();
  if (!target || availableModels.length === 0) return [];
  const targetTokens = target.split(/[-_./:\s]+/).filter(Boolean);
  const scored = availableModels
    .map((candidate) => {
      const lower = candidate.toLowerCase();
      let score = 0;
      if (lower.includes(target) || target.includes(lower)) score += 100;
      const candidateTokens = new Set(lower.split(/[-_./:\s]+/).filter(Boolean));
      for (const tok of targetTokens) {
        if (candidateTokens.has(tok)) {
          score += tok.length <= 1 ? 1 : 10;
        } else if (lower.includes(tok) && tok.length >= 3) {
          score += 6;
        }
      }
      // Common prefix bonus
      let prefix = 0;
      while (prefix < target.length && prefix < lower.length && target[prefix] === lower[prefix]) {
        prefix++;
      }
      score += prefix;
      return { candidate, score };
    })
    .filter((entry) => entry.score >= 10)
    .sort((a, b) => b.score - a.score || a.candidate.localeCompare(b.candidate));
  return scored.slice(0, limit).map((e) => e.candidate);
};

export const validateWatchModel = (
  harness: SupportedHarness,
  model: string,
  availableModels: string[],
): string | null => {
  const trimmed = model.trim();
  if (!trimmed || availableModels.length === 0) return null;
  if (availableModels.includes(trimmed)) return null;
  const suggestions = suggestModels(trimmed, availableModels);
  const lines = [`Unknown model "${trimmed}" for harness "${harness}".`];
  if (suggestions.length > 0) {
    lines.push("Did you mean:");
    for (const s of suggestions) {
      lines.push(`  ${s}`);
    }
  }
  lines.push(`Run \`${harness} models\` to see all available models.`);
  return lines.join("\n");
};

const listAvailableModelEntries = async (
  harness: SupportedHarness,
  timeoutMs = 8_000,
): Promise<ModelMenuEntry[] | null> => {
  if (!MODEL_LIST_HARNESSES.has(harness)) return null;
  const resolvedBin = findExecutable(harness) ?? harness;
  return new Promise((resolvePromise) => {
    let stdout = "";
    let settled = false;
    const finish = (result: ModelMenuEntry[] | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(result);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(resolvedBin, ["models"], {
        stdio: ["ignore", "pipe", "ignore"],
        env: buildHarnessEnv(resolvedBin),
      });
    } catch {
      finish(null);
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      finish(null);
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.on("error", () => finish(null));
    child.on("close", (code) => {
      if (code !== 0) {
        finish(null);
        return;
      }
      const parsed = parseAvailableModelEntries(harness, stdout);
      finish(parsed.length > 0 ? parsed : null);
    });
  });
};

const listAvailableModels = async (
  harness: SupportedHarness,
  timeoutMs = 8_000,
): Promise<string[] | null> => {
  const entries = await listAvailableModelEntries(harness, timeoutMs);
  return entries ? entries.map((e) => e.id) : null;
};

export const STREAMING_HARNESSES = new Set<SupportedHarness>([
  "agy",
  "claude",
  "codex",
  "opencode",
]);

const compactActivityArg = (value: unknown, maxLen = 42): string => {
  if (typeof value !== "string") return "";
  const singleLine = value.replace(/\s+/g, " ").trim();
  if (!singleLine) return "";
  return singleLine.length > maxLen
    ? `${singleLine.slice(0, maxLen - 1)}…`
    : singleLine;
};

const SHELL_TOOL_NAMES = new Set([
  "bash",
  "run_command",
  "shell",
  "execute_command",
  "command_execution",
  "terminal",
]);
const READ_TOOL_NAMES = new Set([
  "read",
  "read_file",
  "view_file",
  "view_file_outline",
  "view_code_item",
]);
const EDIT_TOOL_NAMES = new Set([
  "edit",
  "edit_file",
  "sed_file",
  "multiedit",
  "replace_file_content",
  "multi_replace_file_content",
]);
const WRITE_TOOL_NAMES = new Set(["write", "write_file", "write_to_file"]);
const SEARCH_TOOL_NAMES = new Set([
  "grep",
  "grep_search",
  "ripgrep",
  "glob",
  "find_by_name",
  "list_dir",
]);
const WEB_SEARCH_TOOL_NAMES = new Set([
  "search_web",
  "web_search",
  "websearch",
]);
const WEB_FETCH_TOOL_NAMES = new Set([
  "read_url_content",
  "webfetch",
  "fetch",
]);
const SUBAGENT_TOOL_NAMES = new Set([
  "invoke_subagent",
  "agent",
  "task",
]);
const BROWSER_TOOL_PREFIX = "browser_";
const WAIT_TASK_TOOL_NAMES = new Set([
  "manage_task",
  "command_status",
  "wait",
  "wait_5_seconds",
]);

const extractHostnameFromText = (text: string): string | null => {
  const m = text.match(/https?:\/\/([^/\s'"`<>]+)/i);
  if (!m) return null;
  const host = m[1].replace(/:\d+$/, "").replace(/^www\./i, "").trim();
  return host || null;
};

const normalizeLeadingShellCommand = (rawCmd: string): string => {
  const lines = rawCmd.split(/\r?\n/);
  let primaryLine = "";
  for (const rawLine of lines) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine || trimmedLine.startsWith("#")) continue;
    if (/^(?:set\s+-[a-zA-Z]+|export\s+[A-Za-z_][A-Za-z0-9_]*=.*)$/.test(trimmedLine)) {
      continue;
    }
    primaryLine = trimmedLine;
    break;
  }
  if (!primaryLine) {
    primaryLine = rawCmd.replace(/\s+/g, " ").trim();
  }
  // Drop heredoc redirection suffix (e.g. `--body-file - <<'EOF'`)
  let cleaned = primaryLine.replace(/\s*<<-?\s*['"]?[A-Za-z0-9_.-]+['"]?.*$/, "").trim();
  // Repeatedly strip leading `cd <dir> &&` and `VAR=value` env assignments
  let prev = "";
  while (cleaned && cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/^cd\s+[^;&|]+&&\s*/i, "").trim();
    cleaned = cleaned
      .replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]+)\s+)+/, "")
      .trim();
  }
  // Normalize absolute/tilde paths on dcl / declare / browse commands
  cleaned = cleaned.replace(
    /^(?:~\/|\/)[^\s;&|]*\/(dcl|declare|browse)\b/i,
    "$1",
  );
  return cleaned;
};

const extractIssueNumberFromCommand = (cmd: string): number | null => {
  const patterns = [
    /(?:^|[\s/;&|])(?:dcl|declare)\s+issue\s+(?:read|comment|status|close|verdict|reassign|wait)\s+#?(\d+)\b/i,
    /(?:^|[\s/;&|])(?:dcl|declare)\s+issue\s+open\b[^\n]*--parent(?:=|\s+)#?(\d+)\b/i,
    /(?:^|[\s/;&|])(?:dcl|declare)\s+lock\s+(?:acquire|renew|run)\s+issue:#?(\d+)\b/i,
    /(?:^|[\s/;&|])(?:dcl|declare)\s+(?:board\s+post|worker\s+add)\b[^\n]*--issue(?:=|\s+)#?(\d+)\b/i,
  ];
  for (const re of patterns) {
    const m = cmd.match(re);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0) return n;
    }
  }
  return null;
};

const isPureBookkeepingSegment = (seg: string): boolean =>
  /^(?:dcl|declare)\s+issue\s+status\b/i.test(seg) ||
  /^(?:dcl|declare)\s+lock\s+(?:acquire|renew|release)\b/i.test(seg) ||
  /^(?:dcl|declare)\s+board\s+park\b/i.test(seg);

const summarizeShellCommand = (
  rawCmd: string,
  summaryHint?: string,
  depth = 0,
): string | null => {
  const trimmed = rawCmd.replace(/\s+/g, " ").trim();
  if (!trimmed) return summaryHint ? compactActivityArg(summaryHint, 64) : "Running command";

  let stripped = normalizeLeadingShellCommand(rawCmd);
  if (!stripped) return summaryHint ? compactActivityArg(summaryHint, 64) : "Running command";

  // Unwrap `dcl lock run <scope> -- <innerCmd>`
  const lockRunMatch = stripped.match(/^(?:dcl|declare)\s+lock\s+run\s+\S+\s+--\s+(.+)$/i);
  if (lockRunMatch && depth < 2) {
    return summarizeShellCommand(lockRunMatch[1], summaryHint, depth + 1);
  }

  // Unwrap `bash -c "..."` / `sh -lc '...'`
  const subshellMatch = stripped.match(/^(?:bash|sh|zsh)\s+-[a-z]*c\s+(['"])([\s\S]+)\1$/i);
  if (subshellMatch && depth < 2) {
    return summarizeShellCommand(subshellMatch[2], summaryHint, depth + 1);
  }

  // Suppress pure status/lock bookkeeping so explicit human notes aren't overwritten.
  // If chained with real work (`dcl lock acquire ... && real-cmd`), summarize the real work.
  if (isPureBookkeepingSegment(stripped)) {
    const chainMatch = stripped.match(/(?:&&|;)\s*(.+)$/);
    if (chainMatch && depth < 2) {
      return summarizeShellCommand(chainMatch[1], summaryHint, depth + 1);
    }
    return null;
  }

  // Friendly labels for declare CLI commands
  if (/^(?:dcl|declare)\s+state\b/i.test(stripped)) return "Checking project state";
  if (/^(?:dcl|declare)\s+doc\s+read\b/i.test(stripped)) return "Reading project doc";
  if (/^(?:dcl|declare)\s+doc\s+update\b/i.test(stripped)) return "Updating status page";
  if (/^(?:dcl|declare)\s+issue\s+list\b/i.test(stripped)) return "Checking open issues";
  const issueRead = stripped.match(/^(?:dcl|declare)\s+issue\s+read\s+#?(\d+)\b/i);
  if (issueRead) return `Reading issue #${issueRead[1]}`;
  const issueComment = stripped.match(/^(?:dcl|declare)\s+issue\s+comment\s+#?(\d+)\b/i);
  if (issueComment) return `Posting update on #${issueComment[1]}`;
  if (/^(?:dcl|declare)\s+issue\s+open\b/i.test(stripped)) {
    const titleMatch = stripped.match(/--title(?:=|\s+)(?:"([^"]+)"|'([^']+)')/);
    const title = compactActivityArg(titleMatch?.[1] ?? titleMatch?.[2], 42);
    return title ? `Opening issue: ${title}` : "Opening new issue";
  }
  const issueClose = stripped.match(/^(?:dcl|declare)\s+issue\s+close\s+#?(\d+)\b/i);
  if (issueClose) return `Closing issue #${issueClose[1]}`;
  const issueVerdict = stripped.match(/^(?:dcl|declare)\s+issue\s+verdict\s+#?(\d+)\b/i);
  if (issueVerdict) return `Recording verdict on #${issueVerdict[1]}`;
  const issueReassign = stripped.match(/^(?:dcl|declare)\s+issue\s+reassign\s+#?(\d+)\b/i);
  if (issueReassign) return `Reassigning issue #${issueReassign[1]}`;
  const issueWait = stripped.match(/^(?:dcl|declare)\s+issue\s+wait\s+#?(\d+)\b/i);
  if (issueWait) return `Scheduling follow-up on #${issueWait[1]}`;
  if (/^(?:dcl|declare)\s+chat\s+reply\b/i.test(stripped)) return "Replying in chat";
  if (/^(?:dcl|declare)\s+chat\b/i.test(stripped)) return "Checking chat";
  if (/^(?:dcl|declare)\s+highlight\b/i.test(stripped)) return "Posting highlight";
  if (/^(?:dcl|declare)\s+usage\b/i.test(stripped)) return "Checking token usage";
  if (/^(?:dcl|declare)\s+model\s+(?:check|verify)\b/i.test(stripped)) {
    return "Verifying strategy model";
  }
  if (/^(?:dcl|declare)\s+media\s+upload\b/i.test(stripped)) return "Uploading media";
  if (/^(?:dcl|declare)\s+media\s+download\b/i.test(stripped)) return "Downloading media";
  if (/^(?:dcl|declare)\s+webhook\s+(?:create|update|delete)\b/i.test(stripped)) {
    return "Updating webhooks";
  }
  if (/^(?:dcl|declare)\s+webhook\b/i.test(stripped)) return "Checking webhooks";
  if (/^(?:dcl|declare)\s+schedule\s+(?:create|update|delete)\b/i.test(stripped)) {
    return "Updating schedules";
  }
  if (/^(?:dcl|declare)\s+schedule\b/i.test(stripped)) return "Checking schedules";
  if (/^(?:dcl|declare)\s+board\s+read\b/i.test(stripped)) return "Reading team board";
  if (/^(?:dcl|declare)\s+board\s+post\b/i.test(stripped)) return "Posting to team board";
  const workerAdd = stripped.match(/^(?:dcl|declare)\s+worker\s+add\s+([a-z0-9_-]+)\b/i);
  if (workerAdd) return `Spawning worker ${workerAdd[1]}`;
  if (/^(?:dcl|declare)\s+worker\s+add\b/i.test(stripped)) return "Spawning worker";
  if (/^(?:dcl|declare)\s+worker\s+(?:list|status)\b/i.test(stripped)) return "Checking workers";
  const workerKill = stripped.match(/^(?:dcl|declare)\s+worker\s+kill\s+([a-z0-9_-]+)\b/i);
  if (workerKill) return `Stopping worker ${workerKill[1]}`;
  if (/^(?:dcl|declare)\s+worker\s+model\b/i.test(stripped)) return "Switching worker model";
  if (/^(?:dcl|declare)\s+vault\s+proxy\b/i.test(stripped)) {
    const host = extractHostnameFromText(stripped);
    return host ? `Calling ${compactActivityArg(host, 40)}` : "Calling external API";
  }
  if (/^(?:dcl|declare)\s+vault\s+refresh\b/i.test(stripped)) return "Refreshing OAuth token";
  if (/^(?:dcl|declare)\s+vault\b/i.test(stripped)) return "Checking vault secrets";
  if (/^(?:dcl|declare)\s+finish\b/i.test(stripped)) return "Wrapping up";

  if (summaryHint) {
    const cleanHint = compactActivityArg(summaryHint, 64);
    if (cleanHint) return cleanHint;
  }

  // Friendly labels for noisy external/scripting commands that otherwise dump flags or code
  if (/^gh\s+pr\s+create\b/i.test(stripped)) return "Opening pull request";
  if (/^gh\s+pr\s+merge\b/i.test(stripped)) return "Merging pull request";
  if (/^gh\s+pr\s+(?:comment|review)\b/i.test(stripped)) return "Commenting on pull request";
  if (/^gh\s+pr\b/i.test(stripped)) return "Checking pull request";
  if (/^gh\s+issue\s+comment\b/i.test(stripped)) return "Commenting on GitHub issue";
  if (/^gh\s+issue\s+create\b/i.test(stripped)) return "Opening GitHub issue";
  if (/^gh\s+issue\b/i.test(stripped)) return "Checking GitHub issues";
  if (/^gh\s+run\b/i.test(stripped)) return "Checking CI run";
  if (/^gh\s+api\b/i.test(stripped)) return "Calling GitHub API";

  if (/^curl\b/i.test(stripped)) {
    const host = extractHostnameFromText(stripped);
    return host ? `Calling ${compactActivityArg(host, 40)}` : "Making HTTP request";
  }

  if (/^(?:browse|agent-browser)\b/i.test(stripped)) {
    if (/\bscreenshot\b/i.test(stripped)) return "Taking browser screenshot";
    const host = extractHostnameFromText(stripped);
    if (host) return `Opening ${compactActivityArg(host, 34)} in browser`;
    return "Using browser";
  }

  const composioExec = stripped.match(/^composio\s+execute\s+([A-Z0-9_]+)/i);
  if (composioExec) return `Running ${compactActivityArg(composioExec[1], 40)}`;
  if (/^composio\s+proxy\b/i.test(stripped)) {
    const host = extractHostnameFromText(stripped);
    return host ? `Calling ${compactActivityArg(host, 40)}` : "Calling external API";
  }

  if (/^python3?\s+(?:-c\b|-\s*$)/i.test(stripped)) return "Running Python script";
  const pyFile = stripped.match(/^python3?\s+([^\s-][^\s]*\.py)\b/i);
  if (pyFile) return `Running ${compactActivityArg(basename(pyFile[1]), 40)}`;
  if (/^(?:node|bun|deno)\s+(?:-e\b|--eval\b|-\s*$)/i.test(stripped)) {
    return "Running script";
  }

  return `Running ${compactActivityArg(stripped, 48)}`;
};

const humanizeToolName = (name: string): string =>
  name
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[a-z]/, (c) => c.toUpperCase());

const summarizeToolCall = (
  name: string,
  input: unknown,
  extraSummaryHint?: string,
): string | null => {
  const cleanName = name.trim();
  if (!cleanName) return "Working";
  const lower = cleanName.toLowerCase();
  const rec =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;

  const rawCmd =
    rec && typeof (rec.command ?? rec.CommandLine ?? rec.cmd) === "string"
      ? String(rec.command ?? rec.CommandLine ?? rec.cmd)
      : "";
  const summaryHint =
    (rec && typeof (rec.toolSummary ?? rec.description) === "string"
      ? String(rec.toolSummary ?? rec.description)
      : "") ||
    extraSummaryHint ||
    "";

  if (SHELL_TOOL_NAMES.has(lower) || rawCmd) {
    return summarizeShellCommand(rawCmd, summaryHint || undefined);
  }

  const pathVal =
    rec &&
    typeof (
      rec.file_path ??
      rec.path ??
      rec.Path ??
      rec.TargetFile ??
      rec.AbsolutePath ??
      rec.DirectoryPath ??
      rec.SearchDirectory ??
      rec.SearchPath
    ) === "string"
      ? String(
          rec.file_path ??
            rec.path ??
            rec.Path ??
            rec.TargetFile ??
            rec.AbsolutePath ??
            rec.DirectoryPath ??
            rec.SearchDirectory ??
            rec.SearchPath,
        ).trim()
      : "";
  const fileLabel = pathVal ? compactActivityArg(basename(pathVal), 40) : "";

  if (READ_TOOL_NAMES.has(lower)) {
    return fileLabel ? `Reading ${fileLabel}` : "Reading file";
  }
  if (EDIT_TOOL_NAMES.has(lower)) {
    return fileLabel ? `Editing ${fileLabel}` : "Editing file";
  }
  if (WRITE_TOOL_NAMES.has(lower)) {
    return fileLabel ? `Writing ${fileLabel}` : "Writing file";
  }
  if (SEARCH_TOOL_NAMES.has(lower)) {
    const q = compactActivityArg(rec?.pattern ?? rec?.Pattern ?? rec?.query ?? rec?.Query, 40);
    if (q) return `Searching ${q}`;
    if (fileLabel) return `Inspecting ${fileLabel}`;
    return "Searching codebase";
  }
  if (WEB_SEARCH_TOOL_NAMES.has(lower)) {
    const q = compactActivityArg(rec?.query ?? rec?.Query, 44);
    return q ? `Searching web: ${q}` : "Searching web";
  }
  if (WEB_FETCH_TOOL_NAMES.has(lower) || lower === "open_browser_url") {
    const rawUrl =
      typeof (rec?.url ?? rec?.Url) === "string" ? String(rec?.url ?? rec?.Url).trim() : "";
    if (rawUrl) {
      try {
        const host = new URL(rawUrl).hostname.replace(/^www\./i, "");
        return lower === "open_browser_url"
          ? `Opening ${host} in browser`
          : `Reading ${host}`;
      } catch {
        return `Reading ${compactActivityArg(rawUrl, 40)}`;
      }
    }
    return lower === "open_browser_url" ? "Opening page in browser" : "Fetching page";
  }
  if (lower === "capture_browser_screenshot") {
    return "Taking browser screenshot";
  }
  if (lower === "read_browser_page" || lower.startsWith(BROWSER_TOOL_PREFIX)) {
    return "Using browser";
  }
  if (SUBAGENT_TOOL_NAMES.has(lower)) {
    const roleOrDesc = compactActivityArg(rec?.Role ?? rec?.role ?? rec?.description, 44);
    return roleOrDesc ? `Delegating: ${roleOrDesc}` : "Delegating task";
  }
  if (lower === "run_workflow") {
    const desc = compactActivityArg(rec?.Description ?? rec?.description, 42);
    return desc ? `Running workflow: ${desc}` : "Running workflow";
  }
  if (lower === "generate_image") {
    return "Generating image";
  }
  if (lower === "call_mcp_tool") {
    const mcpTool = compactActivityArg(rec?.ToolName ?? rec?.toolName ?? rec?.ServerName, 36);
    return mcpTool ? `Using ${mcpTool}` : "Calling external tool";
  }
  if (WAIT_TASK_TOOL_NAMES.has(lower)) {
    return lower === "wait" || lower === "wait_5_seconds"
      ? "Waiting for background task"
      : "Checking background task";
  }
  if (lower === "send_message") {
    return "Messaging teammate";
  }

  if (fileLabel) return `${humanizeToolName(cleanName)} ${fileLabel}`;
  const query = compactActivityArg(
    rec?.toolSummary ??
      rec?.pattern ??
      rec?.Pattern ??
      rec?.query ??
      rec?.Query ??
      rec?.description ??
      rec?.Description ??
      rec?.url ??
      rec?.Url ??
      rec?.prompt ??
      extraSummaryHint,
    40,
  );
  const prettyName = humanizeToolName(cleanName);
  if (query) return `${prettyName}: ${query}`;
  return prettyName;
};

const extractAgyStepToolPayload = (
  su: Record<string, unknown>,
): {
  toolName: string;
  toolInput: unknown;
  actionHint: string;
} => {
  const toolInfo =
    su.tool_info && typeof su.tool_info === "object" && !Array.isArray(su.tool_info)
      ? (su.tool_info as Record<string, unknown>)
      : null;
  const toolName = compactActivityArg(
    su.tool_name ?? su.tool ?? su.name ?? toolInfo?.name,
    36,
  );
  const toolInput =
    su.tool_input ??
    su.input ??
    toolInfo?.parameters ??
    toolInfo?.input ??
    toolInfo?.args ??
    toolInfo?.arguments;
  const actionHint = compactActivityArg(
    su.tool_action ?? su.tool_summary ?? su.title ?? su.summary ?? toolInfo?.summary,
    64,
  );
  return { toolName, toolInput, actionHint };
};

const unwrapOpenCodeToolInput = (
  part: Record<string, unknown>,
): { toolInput: unknown; titleHint: string } => {
  const state =
    part.state && typeof part.state === "object" && !Array.isArray(part.state)
      ? (part.state as Record<string, unknown>)
      : null;
  const toolInput = state?.input ?? part.input ?? state;
  const titleHint = compactActivityArg(state?.title ?? part.title, 64);
  return { toolInput, titleHint };
};

export const extractIssueNumberFromHarnessLine = (
  harness: SupportedHarness,
  line: string,
): number | null => {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    obj = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  const fromInput = (input: unknown): number | null => {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    const rec = input as Record<string, unknown>;
    const cmd = rec.command ?? rec.CommandLine ?? rec.cmd;
    if (typeof cmd === "string" && cmd.trim()) {
      return extractIssueNumberFromCommand(cmd);
    }
    if (rec.input && typeof rec.input === "object") {
      return fromInput(rec.input);
    }
    if (rec.parameters && typeof rec.parameters === "object") {
      return fromInput(rec.parameters);
    }
    return null;
  };

  if (harness === "agy") {
    if (obj.event === "step_update" && obj.step_update && typeof obj.step_update === "object") {
      const su = obj.step_update as Record<string, unknown>;
      const { toolInput } = extractAgyStepToolPayload(su);
      return (
        fromInput(toolInput) ??
        (typeof su.tool_action === "string" ? extractIssueNumberFromCommand(su.tool_action) : null)
      );
    }
    return null;
  }

  if (harness === "claude") {
    if (obj.type === "assistant" && obj.message && typeof obj.message === "object") {
      const msg = obj.message as Record<string, unknown>;
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (let i = content.length - 1; i >= 0; i -= 1) {
        const block = content[i];
        if (!block || typeof block !== "object") continue;
        const b = block as Record<string, unknown>;
        if (b.type === "tool_use") {
          const found = fromInput(b.input);
          if (found != null) return found;
        }
      }
    }
    return null;
  }

  if (harness === "codex") {
    if (
      (obj.type === "item.started" ||
        obj.type === "item.updated" ||
        obj.type === "item.completed") &&
      obj.item &&
      typeof obj.item === "object"
    ) {
      const item = obj.item as Record<string, unknown>;
      if (item.type === "command_execution" && typeof item.command === "string") {
        return extractIssueNumberFromCommand(item.command);
      }
    }
    return null;
  }

  if (harness === "opencode") {
    const part = (obj.part && typeof obj.part === "object" ? obj.part : obj) as Record<
      string,
      unknown
    >;
    const pType =
      typeof part.type === "string"
        ? part.type
        : typeof obj.type === "string"
          ? obj.type
          : "";
    if (pType === "tool" || pType === "tool_use") {
      const { toolInput } = unwrapOpenCodeToolInput(part);
      return fromInput(toolInput);
    }
    return null;
  }

  return null;
};

export const extractHarnessActivityFromLine = (
  harness: SupportedHarness,
  line: string,
): string | null => {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    obj = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  if (harness === "agy") {
    if (obj.event === "init") return "Starting";
    if (obj.event === "result") return "Finishing";
    if (obj.event === "step_update" && obj.step_update && typeof obj.step_update === "object") {
      const su = obj.step_update as Record<string, unknown>;
      const { toolName, toolInput, actionHint } = extractAgyStepToolPayload(su);
      if (toolName && SHELL_TOOL_NAMES.has(toolName.toLowerCase())) {
        const shellSummary = summarizeToolCall(toolName, toolInput, actionHint || undefined);
        if (shellSummary === null) return null;
        return actionHint || shellSummary;
      }
      if (actionHint) return actionHint;
      if (toolName) return summarizeToolCall(toolName, toolInput);
      const stepType = compactActivityArg(su.step_type, 24).toLowerCase();
      if (stepType === "user_input") return null;
      if (stepType === "planner" || stepType === "thought") return "Thinking";
      if (stepType === "agent_response") {
        const hasText = typeof su.text_delta === "string" && su.text_delta.trim().length > 0;
        if (hasText) return "Writing response";
        const state = typeof su.state === "string" ? su.state.toUpperCase() : "";
        return state === "ACTIVE" ? "Thinking" : null;
      }
      return null;
    }
    if (obj.event === "assistant" || obj.event === "delta" || obj.event === "message") {
      return "Writing response";
    }
    return null;
  }

  if (harness === "claude") {
    if (obj.type === "system" && obj.subtype === "init") return "Starting";
    if (obj.type === "result") return "Finishing";
    if (obj.type === "user") return null;
    if (obj.type === "assistant" && obj.message && typeof obj.message === "object") {
      const msg = obj.message as Record<string, unknown>;
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (let i = content.length - 1; i >= 0; i -= 1) {
        const block = content[i];
        if (!block || typeof block !== "object") continue;
        const b = block as Record<string, unknown>;
        if (b.type === "tool_use" && typeof b.name === "string") {
          return summarizeToolCall(b.name, b.input);
        }
        if (b.type === "thinking") return "Thinking";
        if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
          return "Writing response";
        }
      }
    }
    return null;
  }

  if (harness === "codex") {
    if (obj.type === "thread.started") return "Starting";
    if (obj.type === "turn.started") return "Thinking";
    if (obj.type === "turn.completed") return "Finishing";
    if (
      (obj.type === "item.started" ||
        obj.type === "item.updated" ||
        obj.type === "item.completed") &&
      obj.item &&
      typeof obj.item === "object"
    ) {
      const item = obj.item as Record<string, unknown>;
      const itemType = typeof item.type === "string" ? item.type : "";
      if (itemType === "command_execution") {
        return typeof item.command === "string"
          ? summarizeShellCommand(item.command)
          : "Running command";
      }
      if (itemType === "reasoning") return "Thinking";
      if (itemType === "agent_message") return "Writing response";
      if (itemType === "file_change") return "Editing files";
      if (itemType === "mcp_tool_call") {
        const tool = compactActivityArg(item.tool ?? item.name, 36);
        return tool ? `Using ${tool}` : "Running tool";
      }
      if (itemType) return humanizeToolName(itemType);
    }
    return null;
  }

  if (harness === "opencode") {
    const part = (obj.part && typeof obj.part === "object" ? obj.part : obj) as Record<
      string,
      unknown
    >;
    const pType = typeof part.type === "string" ? part.type : typeof obj.type === "string" ? obj.type : "";
    if (pType === "tool" || pType === "tool_use") {
      const tool = compactActivityArg(part.tool ?? part.name, 36);
      const { toolInput, titleHint } = unwrapOpenCodeToolInput(part);
      return tool ? summarizeToolCall(tool, toolInput, titleHint || undefined) : "Running tool";
    }
    if (pType === "reasoning") return "Thinking";
    if (pType === "text") return "Writing response";
    if (pType === "step-start" || pType === "step_start") return "Working";
    return null;
  }

  return null;
};

export type HarnessErrorKind =
  | "quota_exhausted"
  | "rate_limit"
  | "missing_thread"
  | "timeout"
  | "other";

export interface HarnessErrorClassification {
  kind: HarnessErrorKind;
  detail: string;
  retryable: boolean;
}

const QUOTA_EXHAUSTED_PATTERNS: ReadonlyArray<RegExp> = [
  /\bquota\s+(?:has\s+been\s+)?(?:exhausted|exceeded|depleted|reached|limit)\b/i,
  /\b(?:exceeded|reached|hit|out\s+of)\s+(?:your\s+)?(?:current\s+|daily\s+|weekly\s+|monthly\s+)?(?:api\s+|usage\s+|model\s+)?quota\b/i,
  /\binsufficient[_\s-]?quota\b/i,
  /\bcredit\s+balance\s+is\s+too\s+low\b/i,
  /\bbilling[_\s-]?hard[_\s-]?limit\b/i,
  /\b(?:usage|daily|weekly|monthly|plan|spend)\s+limit\s+(?:reached|exceeded)\b/i,
  /\bno\s+remaining\s+(?:quota|credits?)\b/i,
  /\bresource[_\s-]?exhausted\b[^\n]{0,160}\b(?:quota|credit|limit|exhausted)\b/i,
];

const RATE_LIMIT_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:http\s*)?429\b/i,
  /\brate[_\s-]?limit(?:ed|s|\s+exceeded)?\b/i,
  /\btoo\s+many\s+requests\b/i,
  /\boverloaded(?:_error)?\b/i,
  /\b(?:at|over)\s+capacity\b/i,
  /\btry\s+again\s+in\s+\d/i,
];

const TIMEOUT_ERROR_PATTERNS: ReadonlyArray<RegExp> = [
  /\btimed?\s*out\b/i,
  /\betimedout\b/i,
  /\bdeadline[_\s-]?exceeded\b/i,
];

export const classifyHarnessError = (
  rawStdout: string,
  rawStderr: string,
  opts?: { threadId?: string; timeoutKind?: "stall" | "turn" },
): HarnessErrorClassification => {
  const jsonErr = detectHarnessJsonError(rawStdout) ?? "";
  const combined = [jsonErr, rawStderr, rawStdout].filter(Boolean).join("\n");
  const detail = (jsonErr || rawStderr.trim() || rawStdout.trim()).slice(0, 600);

  if (opts?.timeoutKind) {
    return { kind: "timeout", detail: detail || `turn ${opts.timeoutKind} timeout`, retryable: true };
  }
  if (isMissingThreadError(combined, opts?.threadId)) {
    return { kind: "missing_thread", detail, retryable: true };
  }
  for (const re of QUOTA_EXHAUSTED_PATTERNS) {
    if (re.test(combined)) {
      return { kind: "quota_exhausted", detail, retryable: false };
    }
  }
  for (const re of RATE_LIMIT_PATTERNS) {
    if (re.test(combined)) {
      return { kind: "rate_limit", detail, retryable: true };
    }
  }
  for (const re of TIMEOUT_ERROR_PATTERNS) {
    if (re.test(combined)) {
      return { kind: "timeout", detail, retryable: true };
    }
  }
  return { kind: "other", detail, retryable: true };
};

export class HarnessProcessError extends Error {
  readonly classification: HarnessErrorClassification;
  readonly rawStdout: string;
  readonly rawStderr: string;
  readonly exitCode: number | null;

  constructor(
    message: string,
    opts: {
      classification: HarnessErrorClassification;
      rawStdout: string;
      rawStderr: string;
      exitCode: number | null;
    },
  ) {
    super(message);
    this.name = "HarnessProcessError";
    this.classification = opts.classification;
    this.rawStdout = opts.rawStdout;
    this.rawStderr = opts.rawStderr;
    this.exitCode = opts.exitCode;
  }
}

export interface HarnessProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  interrupted: boolean;
  timeoutKind?: "stall" | "turn";
}

export interface HarnessProcessController {
  interrupt(): void;
  wasInterrupted(): boolean;
}

const signalChildTree = (child: ChildProcess, sig: NodeJS.Signals): void => {
  if (process.platform === "win32") {
    try {
      child.kill();
    } catch {
      // ignore if already exited
    }
    return;
  }
  if (child.pid && child.pid > 0) {
    try {
      process.kill(-child.pid, sig);
      return;
    } catch {
      // fall back to direct child signal if not a process group leader
    }
  }
  try {
    child.kill(sig);
  } catch {
    // ignore if already exited
  }
};

export const runHarnessProcess = async (opts: {
  bin: string;
  args: string[];
  cwd: string;
  stdin?: string;
  threadId?: string;
  extraEnv?: Record<string, string | undefined>;
  onStdoutLine?: (line: string) => void;
  onActivity?: (info: { bytes: number; stream: "stdout" | "stderr" }) => void;
  onSpawn?: (controller: HarnessProcessController) => void;
  interruptGraceMs?: number;
  stallTimeoutMs?: number;
  turnTimeoutMs?: number;
  maxTurnRamBytes?: number;
}): Promise<HarnessProcessResult> => {
  const resolvedBin = findExecutable(opts.bin) ?? opts.bin;
  const isWinCmd =
    process.platform === "win32" && /\.(cmd|bat)$/i.test(resolvedBin);
  const rawSpawnBin = isWinCmd ? "cmd.exe" : resolvedBin;
  const rawSpawnArgs = isWinCmd ? ["/c", resolvedBin, ...opts.args] : opts.args;
  const wrapped = wrapSpawnWithMemoryLimit({
    bin: rawSpawnBin,
    args: rawSpawnArgs,
    maxTurnRamBytes: opts.maxTurnRamBytes,
  });
  const spawnBin = wrapped.bin;
  const spawnArgs = wrapped.args;
  const useProcessGroup = process.platform !== "win32";

  return await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(spawnBin, spawnArgs, {
      cwd: opts.cwd,
      env: buildHarnessEnv(resolvedBin, { extraEnv: opts.extraEnv }),
      stdio: [opts.stdin !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: useProcessGroup,
    });
    let stdout = "";
    let stderr = "";
    let lineBuffer = "";
    let interruptSent = false;
    let timeoutKind: "stall" | "turn" | undefined;
    let settled = false;
    let termTimer: ReturnType<typeof setTimeout> | null = null;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    let turnTimer: ReturnType<typeof setTimeout> | null = null;

    const clearAllTimers = () => {
      if (termTimer) {
        clearTimeout(termTimer);
        termTimer = null;
      }
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
      if (turnTimer) {
        clearTimeout(turnTimer);
        turnTimer = null;
      }
    };

    const controller: HarnessProcessController = {
      interrupt: () => {
        if (interruptSent || settled) return;
        interruptSent = true;
        if (stallTimer) {
          clearTimeout(stallTimer);
          stallTimer = null;
        }
        if (turnTimer) {
          clearTimeout(turnTimer);
          turnTimer = null;
        }
        signalChildTree(child, "SIGINT");
        const graceMs = Math.max(
          50,
          opts.interruptGraceMs ?? INTERRUPT_SIGKILL_GRACE_MS,
        );
        termTimer = setTimeout(() => {
          if (settled) return;
          signalChildTree(child, "SIGTERM");
          killTimer = setTimeout(() => {
            if (settled) return;
            signalChildTree(child, "SIGKILL");
          }, 3_000);
          killTimer.unref?.();
        }, graceMs);
        termTimer.unref?.();
      },
      wasInterrupted: () => interruptSent,
    };

    const armStallTimer = () => {
      const ms = opts.stallTimeoutMs ?? 0;
      if (ms <= 0 || settled || interruptSent) return;
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        if (settled || interruptSent) return;
        timeoutKind = "stall";
        controller.interrupt();
      }, ms);
      stallTimer.unref?.();
    };

    if ((opts.turnTimeoutMs ?? 0) > 0) {
      turnTimer = setTimeout(() => {
        if (settled || interruptSent) return;
        timeoutKind = "turn";
        controller.interrupt();
      }, opts.turnTimeoutMs!);
      turnTimer.unref?.();
    }
    armStallTimer();

    child.stdin?.on("error", () => {});
    child.stdout?.on("data", (chunk: Buffer | string) => {
      const text = String(chunk);
      stdout += text;
      armStallTimer();
      opts.onActivity?.({ bytes: text.length, stream: "stdout" });
      if (opts.onStdoutLine) {
        lineBuffer += text;
        let nl = lineBuffer.indexOf("\n");
        while (nl !== -1) {
          const line = lineBuffer.slice(0, nl).replace(/\r$/, "");
          lineBuffer = lineBuffer.slice(nl + 1);
          if (line) {
            opts.onStdoutLine(line);
          }
          nl = lineBuffer.indexOf("\n");
        }
      }
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      const text = String(chunk);
      stderr += text;
      armStallTimer();
      opts.onActivity?.({ bytes: text.length, stream: "stderr" });
    });
    child.on("error", (err) => {
      settled = true;
      clearAllTimers();
      rejectPromise(err);
    });
    child.on("close", (code, sig) => {
      settled = true;
      clearAllTimers();
      if (opts.onStdoutLine && lineBuffer) {
        const trailing = lineBuffer.replace(/\r$/, "");
        lineBuffer = "";
        if (trailing) {
          opts.onStdoutLine(trailing);
        }
      }
      if (interruptSent) {
        resolvePromise({
          stdout,
          stderr,
          exitCode: code,
          signal: sig,
          interrupted: true,
          ...(timeoutKind ? { timeoutKind } : {}),
        });
      } else if (code === 0) {
        resolvePromise({
          stdout,
          stderr,
          exitCode: 0,
          signal: sig,
          interrupted: false,
        });
      } else {
        const classification = classifyHarnessError(stdout, stderr, {
          threadId: opts.threadId,
        });
        const jsonErr = detectHarnessJsonError(stdout);
        const stderrTrim = stderr.trim();
        const stdoutTrim = stdout.trim();
        let detail = "";
        if (jsonErr && stderrTrim && !stderrTrim.includes(jsonErr)) {
          detail = `${jsonErr} (${stderrTrim})`.slice(0, 600);
        } else if (jsonErr) {
          detail = jsonErr.slice(0, 600);
        } else if (
          stderrTrim &&
          stdoutTrim &&
          !stderrTrim.includes(stdoutTrim) &&
          stderrTrim.length < 240
        ) {
          detail = `${stderrTrim} | ${stdoutTrim}`.slice(0, 600);
        } else {
          detail = (stderrTrim || stdoutTrim).slice(0, 600);
        }
        rejectPromise(
          new HarnessProcessError(
            `${opts.bin} exited with code ${code}${detail ? `: ${detail}` : ""}`,
            {
              classification,
              rawStdout: stdout,
              rawStderr: stderr,
              exitCode: code,
            },
          ),
        );
      }
    });
    opts.onSpawn?.(controller);
    if (opts.stdin !== undefined && child.stdin) {
      child.stdin.write(opts.stdin);
      child.stdin.end();
    }
  });
};

const unwrapHarnessEnvelope = (
  obj: Record<string, unknown>,
): Record<string, unknown> =>
  obj.event === "result" && obj.result && typeof obj.result === "object"
    ? (obj.result as Record<string, unknown>)
    : obj;

export const isHarnessJsonSuccess = (stdout: string): boolean => {
  for (const obj of parseJsonObjects(stdout)) {
    const resObj = unwrapHarnessEnvelope(obj);
    if (
      resObj.status === "SUCCESS" ||
      (obj.type === "result" && obj.is_error !== true) ||
      obj.type === "turn.completed" ||
      obj.type === "text"
    ) {
      return true;
    }
  }
  return false;
};

export const isHarnessJsonInterrupted = (stdout: string): boolean => {
  for (const obj of parseJsonObjects(stdout)) {
    const resObj = unwrapHarnessEnvelope(obj);
    if (resObj.status === "INTERRUPTED" || resObj.status === "CANCELED") {
      return true;
    }
  }
  return false;
};

export const detectHarnessJsonError = (stdout: string): string | null => {
  let lastError: string | null = null;
  let sawSuccess = false;
  for (const parsed of parseJsonObjects(stdout)) {
    const resObj = unwrapHarnessEnvelope(parsed);
    if (
      resObj.status === "SUCCESS" ||
      (parsed.type === "result" && parsed.is_error !== true) ||
      parsed.type === "turn.completed" ||
      parsed.type === "text"
    ) {
      sawSuccess = true;
    }
    if (resObj.status === "ERROR" && typeof resObj.error === "string" && resObj.error.trim()) {
      lastError = resObj.error.trim();
    } else if (parsed.type === "result" && parsed.is_error === true) {
      if (typeof parsed.result === "string" && parsed.result.trim()) {
        lastError = parsed.result.trim();
      } else if (Array.isArray(parsed.errors)) {
        const joined = parsed.errors
          .filter((e): e is string => typeof e === "string" && e.trim().length > 0)
          .map((e) => e.trim())
          .join("; ");
        lastError = joined || "Claude execution returned an error";
      } else {
        lastError = "Claude execution returned an error";
      }
    } else if (
      parsed.type === "turn.failed" &&
      parsed.error &&
      typeof parsed.error === "object"
    ) {
      const msg = (parsed.error as Record<string, unknown>).message;
      if (typeof msg === "string" && msg.trim()) lastError = msg.trim();
    } else if (parsed.type === "error") {
      if (parsed.error && typeof parsed.error === "object") {
        const msg = (parsed.error as Record<string, unknown>).message;
        if (typeof msg === "string" && msg.trim()) lastError = msg.trim();
      } else if (typeof parsed.message === "string" && parsed.message.trim()) {
        lastError = parsed.message.trim();
      }
    } else if (parsed.error) {
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        lastError = parsed.error.trim();
      } else if (typeof parsed.error === "object") {
        const msg = (parsed.error as Record<string, unknown>).message;
        if (typeof msg === "string" && msg.trim()) lastError = msg.trim();
      }
    }
  }
  return !sawSuccess && lastError ? lastError : null;
};

const MISSING_THREAD_ERROR_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:conversations?|sessions?|threads?|rollouts?|chats?)(?:\s+(?:id|identifier|file|history))?\b[^\n]{0,120}\b(?:not found|does not exist|doesn't exist|no longer exists|missing|deleted|expired|unknown|invalid|corrupt(?:ed)?|unavailable|cannot be resumed|can't be resumed|could not be found|not exist)\b/i,
  /\b(?:no|unknown|invalid|missing|nonexistent|non-existent|expired|deleted|stale|corrupt(?:ed)?|unrecognized)\s+(?:recorded\s+|previous\s+|saved\s+|existing\s+|matching\s+)?(?:conversations?|sessions?|threads?|rollouts?)(?:\s+(?:id|identifier|found))?\b/i,
  /\bno\s+(?:conversations?|sessions?|threads?|rollouts?)\s+found\b/i,
  /\b(?:failed\s+to\s+(?:resume|load|find|open)|error\s+resuming|unable\s+to\s+(?:resume|find|load)|could\s+not\s+(?:find|resume|load))\s+(?:the\s+)?(?:previous\s+)?(?:conversations?|sessions?|threads?|rollouts?)\b/i,
  /\bnotfounderror\b[^\n]{0,120}\b(?:conversations?|sessions?|threads?|rollouts?)\b/i,
];

const MISSING_THREAD_ID_QUALIFIER_RE =
  /\b(?:not found|does not exist|doesn't exist|no longer exists|missing|deleted|expired|unknown|invalid|notfounderror|cannot be resumed|can't be resumed|could not be found)\b/i;

export const isMissingThreadError = (
  errorMessage: string,
  threadId?: string,
): boolean => {
  const clean = errorMessage.trim();
  if (!clean) return false;
  for (const pattern of MISSING_THREAD_ERROR_PATTERNS) {
    if (pattern.test(clean)) return true;
  }
  const cleanId = (threadId ?? "").trim();
  if (
    cleanId.length >= 4 &&
    clean.toLowerCase().includes(cleanId.toLowerCase()) &&
    MISSING_THREAD_ID_QUALIFIER_RE.test(clean)
  ) {
    return true;
  }
  return false;
};

const numOrZero = (val: unknown): number => {
  const n = Number(val ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

const parseJsonObjects = (stdout: string): Array<Record<string, unknown>> => {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return [parsed as Record<string, unknown>];
    }
  } catch {
    // Fall through to JSONL
  }
  const out: Array<Record<string, unknown>> = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(s);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        out.push(parsed as Record<string, unknown>);
      }
    } catch {
      // ignore non-JSON line
    }
  }
  return out;
};

export const extractHarnessContextTokens = (
  harness: SupportedHarness,
  stdout: string,
): number => {
  const objs = parseJsonObjects(stdout);
  if (objs.length === 0) return 0;

  let latestCtx = 0;
  if (harness === "claude") {
    for (const obj of objs) {
      if (obj.type === "assistant" && obj.message && typeof obj.message === "object") {
        const u = (obj.message as Record<string, unknown>).usage as Record<string, unknown> | undefined;
        if (u && typeof u === "object") {
          const ctx = numOrZero(u.input_tokens) + numOrZero(u.cache_read_input_tokens);
          if (ctx > 0) latestCtx = ctx;
        }
      }
    }
    if (latestCtx === 0) {
      for (const obj of objs) {
        if (obj.type === "result" && obj.usage && typeof obj.usage === "object") {
          const u = obj.usage as Record<string, unknown>;
          const ctx = numOrZero(u.input_tokens) + numOrZero(u.cache_read_input_tokens);
          if (ctx > 0) latestCtx = ctx;
        }
      }
    }
  } else if (harness === "codex") {
    for (const obj of objs) {
      if ((obj.type === "turn.completed" || obj.usage) && obj.usage && typeof obj.usage === "object") {
        const u = obj.usage as Record<string, unknown>;
        const rawIn = numOrZero(u.input_tokens);
        const cached = numOrZero(u.cached_input_tokens);
        const ctx = Math.max(rawIn, cached);
        if (ctx > 0) latestCtx = ctx;
      }
    }
  } else if (harness === "gemini") {
    for (const obj of objs) {
      const stats = obj.stats as Record<string, unknown> | undefined;
      const models = stats?.models as Record<string, Record<string, unknown>> | undefined;
      if (models && typeof models === "object") {
        for (const mData of Object.values(models)) {
          const tok = mData?.tokens as Record<string, unknown> | undefined;
          if (!tok || typeof tok !== "object") continue;
          const ctx = Math.max(numOrZero(tok.prompt ?? tok.input), numOrZero(tok.cached));
          if (ctx > 0) latestCtx = ctx;
        }
      }
    }
  } else if (harness === "opencode") {
    for (const obj of objs) {
      const part = (obj.part ?? obj) as Record<string, unknown>;
      const tok = part.tokens as Record<string, unknown> | undefined;
      if (tok && typeof tok === "object") {
        const cache = tok.cache as Record<string, unknown> | undefined;
        const ctx = numOrZero(tok.input) + numOrZero(cache?.read);
        if (ctx > 0) latestCtx = ctx;
      }
    }
  } else if (harness === "agy") {
    for (const obj of objs) {
      const u =
        obj.event === "step_update" && obj.step_update && typeof obj.step_update === "object"
          ? ((obj.step_update as Record<string, unknown>).usage as Record<string, unknown> | undefined)
          : obj.event === "result" && obj.result && typeof obj.result === "object"
            ? ((obj.result as Record<string, unknown>).usage as Record<string, unknown> | undefined)
            : (obj.usage as Record<string, unknown> | undefined);
      if (u && typeof u === "object") {
        const ctx = numOrZero(u.input_tokens) + numOrZero(u.cache_read_tokens ?? u.cached_tokens);
        if (ctx > 0) latestCtx = ctx;
      }
    }
  }

  return latestCtx;
};

export const getAgyThreadContextTokens = (
  threadId: string,
  brainDir = join(homedir(), ".gemini", "antigravity-cli", "brain"),
): number => {
  if (!threadId) return 0;
  const logPath = join(
    brainDir,
    threadId,
    ".system_generated",
    "logs",
    "transcript.jsonl",
  );
  if (!existsSync(logPath)) return 0;
  let raw = "";
  try {
    raw = readFileSync(logPath, "utf8");
  } catch {
    return 0;
  }
  let latestContext = 0;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    const stepIn = numOrZero(parsed.input_tokens);
    const stepCacheRead = numOrZero(
      parsed.cache_read_tokens ?? parsed.cached_tokens,
    );
    const ctx = stepIn + stepCacheRead;
    if (ctx > 0) {
      latestContext = ctx;
    }
  }
  return latestContext;
};

export const getAgyThreadMtimeMs = (
  threadId: string,
  brainDir = join(homedir(), ".gemini", "antigravity-cli", "brain"),
): number | undefined => {
  if (!threadId) return undefined;
  const logPath = join(
    brainDir,
    threadId,
    ".system_generated",
    "logs",
    "transcript.jsonl",
  );
  try {
    if (!existsSync(logPath)) return undefined;
    return Math.floor(statSync(logPath).mtimeMs);
  } catch {
    return undefined;
  }
};

export const isAgyThreadMissing = (
  threadId: string,
  opts?: {
    conversationsDir?: string;
    brainDir?: string;
  },
): boolean => {
  const cleanId = threadId.trim();
  if (!cleanId) return false;
  const baseDir = join(homedir(), ".gemini", "antigravity-cli");
  const conversationsDir = opts?.conversationsDir ?? join(baseDir, "conversations");
  const brainDir = opts?.brainDir ?? join(baseDir, "brain");
  // Only declare missing when agy's local conversations store exists, avoiding false positives on custom data dirs
  if (!existsSync(conversationsDir)) return false;
  const dbPath = join(conversationsDir, `${cleanId}.db`);
  if (existsSync(dbPath)) return false;
  const logPath = join(brainDir, cleanId, ".system_generated", "logs", "transcript.jsonl");
  return !existsSync(logPath);
};

export const shouldRotateWatchThread = (opts: {
  hasThread: boolean;
  explicitThreadId?: string;
  hasPendingWakes?: boolean;
  threadMissing?: boolean;
  contextTokens?: number;
  maxContextTokens: number;
  threadTurns?: number;
  maxTurns: number;
  lastTurnAt?: number;
  maxIdleMinutes: number;
  now?: number;
}): string | null => {
  if (!opts.hasThread || opts.explicitThreadId) {
    return null;
  }
  if (opts.threadMissing) {
    return "saved thread missing locally";
  }
  if (opts.hasPendingWakes) {
    return null;
  }
  if (
    opts.maxContextTokens > 0 &&
    (opts.contextTokens ?? 0) >= opts.maxContextTokens
  ) {
    return `context ${formatCompactTokens(opts.contextTokens ?? 0)} >= ${formatCompactTokens(opts.maxContextTokens)} limit`;
  }
  if (opts.maxTurns > 0 && (opts.threadTurns ?? 0) >= opts.maxTurns) {
    return `${opts.threadTurns ?? 0} turns >= ${opts.maxTurns} limit`;
  }
  if (opts.maxIdleMinutes > 0 && opts.lastTurnAt && opts.lastTurnAt > 0) {
    const idleMs = (opts.now ?? Date.now()) - opts.lastTurnAt;
    if (idleMs >= opts.maxIdleMinutes * 60_000) {
      const idleMin = Math.round(idleMs / 60_000);
      return `idle ${idleMin}m >= ${opts.maxIdleMinutes}m limit`;
    }
  }
  return null;
};

const formatCompactTokens = (n: number): string => {
  if (n < 1_000) return String(n);
  if (n < 1_000_000) return `${(n / 1_000).toFixed(1)}K`;
  return `${(n / 1_000_000).toFixed(2)}M`;
};

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  hideCursor: "\x1b[?25l",
  showCursor: "\x1b[?25h",
};

const ANSI_SGR_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export const truncateAnsiVisible = (input: string, maxVisible: number): string => {
  if (maxVisible <= 0) return "";
  let visible = 0;
  let out = "";
  let i = 0;
  let truncated = false;
  while (i < input.length) {
    if (input[i] === "\x1b" && input[i + 1] === "[") {
      ANSI_SGR_RE.lastIndex = i;
      const m = ANSI_SGR_RE.exec(input);
      if (m && m.index === i) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    if (visible >= maxVisible) {
      truncated = true;
      break;
    }
    out += input[i];
    visible += 1;
    i += 1;
  }
  if (!truncated) return input;
  if (maxVisible >= 2) {
    // Replace the last visible character with an ellipsis cleanly
    let trimmed = out;
    let suffixEscapes = "";
    while (trimmed.length > 0) {
      const m = trimmed.match(/(\x1b\[[0-9;?]*[ -/]*[@-~])$/);
      if (m) {
        suffixEscapes = m[1] + suffixEscapes;
        trimmed = trimmed.slice(0, -m[1].length);
        continue;
      }
      trimmed = trimmed.slice(0, -1);
      break;
    }
    out = `${trimmed}…${suffixEscapes}`;
  }
  return out.includes("\x1b[") ? `${out}${ANSI.reset}` : out;
};

export const formatWatchDuration = (ms: number): string => {
  const safeMs = Math.max(0, Math.floor(ms));
  const totalSec = Math.floor(safeMs / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (totalMin < 60) return `${totalMin}m${String(sec).padStart(2, "0")}s`;
  const hours = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return `${hours}h${String(min).padStart(2, "0")}m`;
};

export const describeWakeReason = (events: ReadonlyArray<WakeEventMsg>): string => {
  if (events.length === 0) return "activity";
  if (events.some((e) => e.kind === "chat.message")) return "chat message";
  if (events.some((e) => e.kind === "manual.ping" || e.kind === "manual.request")) {
    return "manual ping";
  }
  if (events.some((e) => e.kind === "issue.human_replied")) return "human reply";
  if (events.some((e) => e.kind === "issue.human_opened")) return "human issue";
  if (events.some((e) => e.kind === "wake.storm_detected")) return "wake storm";
  if (events.some((e) => e.kind === "metric.anomaly")) return "metric anomaly";
  if (events.some((e) => e.kind === "graph.broken")) return "broken graph";
  if (events.some((e) => e.kind === "schedule.due")) return "schedule";
  if (events.some((e) => e.kind === "webhook.received")) return "webhook";
  if (events.some((e) => e.kind === "issue.wake_due")) return "scheduled wake";
  return events[0].kind || "activity";
};

export const describeWakeActivity = (events: ReadonlyArray<WakeEventMsg>): string => {
  if (events.length === 0) return "Starting";
  const formatIssueList = (nums: number[]): string => {
    if (nums.length === 1) return `#${nums[0]}`;
    if (nums.length <= 3) return nums.map((n) => `#${n}`).join(", ");
    return `${nums.length} issues`;
  };
  const payloadOf = (ev: WakeEventMsg): Record<string, unknown> | null =>
    ev.payload && typeof ev.payload === "object" && !Array.isArray(ev.payload)
      ? (ev.payload as Record<string, unknown>)
      : null;

  if (events.some((e) => e.kind === "chat.message")) {
    return "Replying in chat";
  }
  const humanReplies = events.filter((e) => e.kind === "issue.human_replied");
  if (humanReplies.length > 0) {
    const nums = extractWakeIssueNumbers(humanReplies);
    if (nums.length === 1) return `Reading reply on #${nums[0]}`;
    if (nums.length > 1) return `Checking replies on ${formatIssueList(nums)}`;
    return "Reading reply";
  }
  const humanOpened = events.filter((e) => e.kind === "issue.human_opened");
  if (humanOpened.length > 0) {
    const nums = extractWakeIssueNumbers(humanOpened);
    if (nums.length === 1) return `Reviewing new issue #${nums[0]}`;
    if (nums.length > 1) return `Reviewing new issues ${formatIssueList(nums)}`;
    return "Reviewing new issue";
  }
  if (events.some((e) => e.kind === "wake.storm_detected")) {
    return "Investigating wake storm";
  }
  if (events.some((e) => e.kind === "metric.anomaly")) {
    return "Investigating metric anomaly";
  }
  if (events.some((e) => e.kind === "graph.broken")) {
    return "Fixing broken graph";
  }
  const scheduleEv = events.find((e) => e.kind === "schedule.due");
  if (scheduleEv) {
    const rec = payloadOf(scheduleEv);
    const name = compactActivityArg(rec?.scheduleName ?? rec?.name, 42);
    return name ? `Running schedule: ${name}` : "Running scheduled check";
  }
  const webhookEv = events.find((e) => e.kind === "webhook.received");
  if (webhookEv) {
    const rec = payloadOf(webhookEv);
    const name = compactActivityArg(rec?.webhookName ?? rec?.name ?? rec?.source, 42);
    return name ? `Handling webhook: ${name}` : "Handling webhook";
  }
  const wakeDue = events.filter((e) => e.kind === "issue.wake_due");
  if (wakeDue.length > 0) {
    const nums = extractWakeIssueNumbers(wakeDue);
    if (nums.length > 0) return `Following up on ${formatIssueList(nums)}`;
    return "Checking scheduled follow-up";
  }
  if (events.some((e) => e.kind === "doc.updated" || e.kind === "document.updated")) {
    return "Reviewing doc update";
  }
  if (events.some((e) => e.kind.startsWith("shared_file."))) {
    return "Reviewing shared file update";
  }
  if (events.some((e) => e.kind === "board.message")) {
    return "Reading team board";
  }
  const spawned = events.find((e) => e.kind === "agent.spawned");
  if (spawned) {
    const rec = payloadOf(spawned);
    const brief = compactActivityArg(rec?.brief, 48);
    return brief ? `Starting: ${brief}` : "Starting worker task";
  }
  if (events.some((e) => e.kind === "manual.ping" || e.kind === "manual.request")) {
    return "Checking project";
  }
  return "Starting";
};

export const computeDefaultWatchConcurrency = (
  totalMemBytes = totalmem(),
  cpuCount = cpus().length,
): number => {
  if (!Number.isFinite(totalMemBytes) || totalMemBytes <= 0) return 2;
  const memGb = totalMemBytes / 1024 ** 3;
  if (memGb < 3.5 || (Number.isFinite(cpuCount) && cpuCount > 0 && cpuCount <= 1)) {
    return 1;
  }
  const byMem = Math.floor(memGb / 4);
  const byCpu =
    Number.isFinite(cpuCount) && cpuCount > 0 ? Math.floor(cpuCount / 2) : byMem;
  return Math.min(8, Math.max(2, Math.min(byMem, byCpu)));
};

export const resolveWatchConcurrency = (opts: {
  flagValue?: string;
  envValue?: string;
  totalMemBytes?: number;
  cpuCount?: number;
}): { concurrency: number; source: "explicit" | "auto" } => {
  const raw = (opts.flagValue ?? opts.envValue ?? "").trim();
  if (raw) {
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new Error(
        `Invalid --concurrency "${raw}". Expected a positive integer (e.g. 1, 2, 4).`,
      );
    }
    return { concurrency: parsed, source: "explicit" };
  }
  return {
    concurrency: computeDefaultWatchConcurrency(opts.totalMemBytes, opts.cpuCount),
    source: "auto",
  };
};

const MIN_MAX_TURN_RAM_BYTES = 256 * 1024 ** 2;
const DEFAULT_HIGH_MEMORY_PERCENT = 85;

export const computeDefaultMaxTurnRamBytes = (
  totalMemBytes = totalmem(),
): number => {
  const GiB = 1024 ** 3;
  const step = 256 * 1024 ** 2;
  if (!Number.isFinite(totalMemBytes) || totalMemBytes <= 0) {
    return 4 * GiB;
  }
  const raw = totalMemBytes * 0.25;
  const maxCap = Math.min(12 * GiB, Math.floor(totalMemBytes * 0.6));
  const minCap = Math.min(1.5 * GiB, maxCap);
  const clamped = Math.max(minCap, Math.min(maxCap, raw));
  return Math.max(MIN_MAX_TURN_RAM_BYTES, Math.round(clamped / step) * step);
};

export const parseByteSizeFlag = (raw: string): number => {
  const trimmed = raw.trim().toLowerCase();
  if (
    trimmed === "0" ||
    trimmed === "off" ||
    trimmed === "none" ||
    trimmed === "unlimited"
  ) {
    return 0;
  }
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(k|kb|kib|m|mb|mib|g|gb|gib)$/);
  if (!match) {
    throw new Error(
      `Invalid --max-turn-ram "${raw}". Expected a size like 4G, 5.5G, 4096M, or 0/off.`,
    );
  }
  const amount = Number(match[1]);
  const unit = match[2];
  const mult = unit.startsWith("g")
    ? 1024 ** 3
    : unit.startsWith("m")
      ? 1024 ** 2
      : 1024;
  const bytes = Math.round(amount * mult);
  if (!Number.isFinite(bytes) || bytes < MIN_MAX_TURN_RAM_BYTES) {
    throw new Error(
      `Invalid --max-turn-ram "${raw}". Minimum cap is 256M (or pass 0/off to disable).`,
    );
  }
  return bytes;
};

export const resolveMaxTurnRamBytes = (opts: {
  flagValue?: string;
  envValue?: string;
  totalMemBytes?: number;
}): { bytes: number; source: "explicit" | "auto" | "disabled" } => {
  const raw = (opts.flagValue ?? opts.envValue ?? "").trim();
  if (raw) {
    const bytes = parseByteSizeFlag(raw);
    return { bytes, source: bytes === 0 ? "disabled" : "explicit" };
  }
  return {
    bytes: computeDefaultMaxTurnRamBytes(opts.totalMemBytes),
    source: "auto",
  };
};

export const formatByteSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const GiB = 1024 ** 3;
  const MiB = 1024 ** 2;
  if (bytes >= GiB) {
    const g = bytes / GiB;
    return `${Number.isInteger(g) ? g : Number(g.toFixed(1))} GiB`;
  }
  return `${Math.round(bytes / MiB)} MiB`;
};

export interface SystemdMemoryLimitSupport {
  bin: string;
  swapMax: boolean;
  oomContinue: boolean;
}

let cachedSystemdMemoryLimitSupport: SystemdMemoryLimitSupport | null | undefined;

export const probeSystemdMemoryLimitSupport = (): SystemdMemoryLimitSupport | null => {
  if (cachedSystemdMemoryLimitSupport !== undefined) {
    return cachedSystemdMemoryLimitSupport;
  }
  if (process.platform !== "linux") {
    cachedSystemdMemoryLimitSupport = null;
    return null;
  }
  const bin = findExecutable("systemd-run");
  if (!bin) {
    cachedSystemdMemoryLimitSupport = null;
    return null;
  }
  const probe = (props: string[]): boolean => {
    const res = spawnSync(
      bin,
      [
        "--user",
        "--scope",
        "--quiet",
        ...props.flatMap((p) => ["-p", p]),
        "--",
        "/bin/true",
      ],
      { stdio: "ignore", timeout: 2_500 },
    );
    return res.status === 0 && !res.error;
  };
  const candidates: Array<{ swapMax: boolean; oomContinue: boolean; props: string[] }> = [
    {
      swapMax: true,
      oomContinue: true,
      props: ["MemoryMax=512M", "MemorySwapMax=0", "OOMPolicy=continue"],
    },
    {
      swapMax: false,
      oomContinue: true,
      props: ["MemoryMax=512M", "OOMPolicy=continue"],
    },
    {
      swapMax: true,
      oomContinue: false,
      props: ["MemoryMax=512M", "MemorySwapMax=0"],
    },
    {
      swapMax: false,
      oomContinue: false,
      props: ["MemoryMax=512M"],
    },
  ];
  for (const c of candidates) {
    if (probe(c.props)) {
      cachedSystemdMemoryLimitSupport = {
        bin,
        swapMax: c.swapMax,
        oomContinue: c.oomContinue,
      };
      return cachedSystemdMemoryLimitSupport;
    }
  }
  cachedSystemdMemoryLimitSupport = null;
  return null;
};

export const wrapSpawnWithMemoryLimit = (opts: {
  bin: string;
  args: string[];
  maxTurnRamBytes?: number;
  systemdSupport?: SystemdMemoryLimitSupport | null;
}): { bin: string; args: string[]; cgroupLimited: boolean } => {
  const limit = opts.maxTurnRamBytes ?? 0;
  if (!Number.isFinite(limit) || limit <= 0) {
    return { bin: opts.bin, args: opts.args, cgroupLimited: false };
  }
  const support =
    opts.systemdSupport !== undefined
      ? opts.systemdSupport
      : probeSystemdMemoryLimitSupport();
  if (!support) {
    return { bin: opts.bin, args: opts.args, cgroupLimited: false };
  }
  const args = [
    "--user",
    "--scope",
    "--quiet",
    "-p",
    `MemoryMax=${Math.round(limit)}`,
    ...(support.swapMax ? ["-p", "MemorySwapMax=0"] : []),
    ...(support.oomContinue ? ["-p", "OOMPolicy=continue"] : []),
    "--",
    opts.bin,
    ...opts.args,
  ];
  return { bin: support.bin, args, cgroupLimited: true };
};

export type WatchTurnPriority = "high" | "normal";
export type WatchCancelMode = "park" | "retry";

export interface WatchRunningTurnInfo {
  projectId: string;
  agentName?: string;
  projectLabel: string;
  priority: WatchTurnPriority;
  reason: string;
  startedAt: number;
  lastOutputAt: number;
  activity: string;
  streaming: boolean;
  stallWarned: boolean;
}

export interface WatchQueuedTurnInfo {
  projectId: string;
  agentName?: string;
  projectLabel: string;
  priority: WatchTurnPriority;
  reason: string;
  enqueuedAt: number;
}

export interface WatchPendingTransition {
  kind: "switch" | "restart";
  targetLabel?: string;
  requestedAt: number;
}

export interface WatchSchedulerSnapshot {
  maxConcurrent: number;
  paused: boolean;
  draining?: boolean;
  running: WatchRunningTurnInfo[];
  queued: WatchQueuedTurnInfo[];
}

export interface WatchTurnSlot {
  projectId: string;
  agentName?: string;
  startedAt: number;
  waitedMs: number;
  updateActivity(activity: string): void;
  markOutput(): void;
  setStreaming(streaming: boolean): void;
  setCancel(fn: ((mode?: WatchCancelMode) => void) | null): void;
  release(): void;
}

interface InternalRunningTurn extends WatchRunningTurnInfo {
  slotKey: string;
  cancel: ((mode?: WatchCancelMode) => void) | null;
}

interface InternalQueuedTurn extends WatchQueuedTurnInfo {
  slotKey: string;
  streaming: boolean;
  resolve: (slot: WatchTurnSlot | null) => void;
  cleanupAbort?: () => void;
}

const makeSchedulerSlotKey = (projectId: string, agentName?: string): string =>
  agentName?.trim()
    ? `${projectId}:${agentName.trim()}`
    : projectId;

export class WatchTurnScheduler {
  private maxConcurrent: number;
  private paused = false;
  private draining = false;
  private dispatchSeq = 0;
  private lastDispatchedSeq = new Map<string, number>();
  private agentDispatchedSeq = new Map<string, number>();
  private running = new Map<string, InternalRunningTurn>();
  private queued: InternalQueuedTurn[] = [];
  private idleWaiters = new Set<() => void>();
  private onChange?: (snapshot: WatchSchedulerSnapshot) => void;
  private getMemoryPercent?: () => number | null;
  private highMemoryPercent: number;

  constructor(opts: {
    maxConcurrent: number;
    onChange?: (snapshot: WatchSchedulerSnapshot) => void;
    getMemoryPercent?: () => number | null;
    highMemoryPercent?: number;
  }) {
    this.maxConcurrent = Math.max(1, Math.floor(opts.maxConcurrent || 1));
    this.onChange = opts.onChange;
    this.getMemoryPercent = opts.getMemoryPercent;
    this.highMemoryPercent =
      opts.highMemoryPercent !== undefined
        ? opts.highMemoryPercent
        : DEFAULT_HIGH_MEMORY_PERCENT;
  }

  getMaxConcurrent(): number {
    return this.maxConcurrent;
  }

  setMaxConcurrent(next: number): number {
    const clamped = Math.max(1, Math.floor(next));
    if (clamped === this.maxConcurrent) return this.maxConcurrent;
    this.maxConcurrent = clamped;
    this.pump();
    this.emitChange();
    return this.maxConcurrent;
  }

  isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean): boolean {
    if (this.paused === paused) return this.paused;
    this.paused = paused;
    if (!paused) {
      this.pump();
    }
    this.emitChange();
    return this.paused;
  }

  isDraining(): boolean {
    return this.draining;
  }

  setDraining(draining: boolean): boolean {
    if (this.draining === draining) return this.draining;
    this.draining = draining;
    if (!draining) {
      this.pump();
    }
    this.emitChange();
    return this.draining;
  }

  waitUntilIdle(signal?: AbortSignal): Promise<boolean> {
    if (this.running.size === 0) return Promise.resolve(true);
    if (signal?.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolvePromise) => {
      const onIdle = () => {
        this.idleWaiters.delete(onIdle);
        signal?.removeEventListener("abort", onAbort);
        resolvePromise(true);
      };
      const onAbort = () => {
        this.idleWaiters.delete(onIdle);
        resolvePromise(false);
      };
      this.idleWaiters.add(onIdle);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  private emitChange(): void {
    this.onChange?.(this.snapshot());
  }

  private sortQueued(): void {
    this.queued.sort((a, b) => {
      const pA = a.priority === "high" ? 0 : 1;
      const pB = b.priority === "high" ? 0 : 1;
      if (pA !== pB) return pA - pB;
      // Project-first round-robin fairness so one multi-worker project never starves other projects
      const projSeqA = this.lastDispatchedSeq.get(a.projectId) ?? 0;
      const projSeqB = this.lastDispatchedSeq.get(b.projectId) ?? 0;
      if (projSeqA !== projSeqB) return projSeqA - projSeqB;
      const agentSeqA = this.agentDispatchedSeq.get(a.slotKey) ?? 0;
      const agentSeqB = this.agentDispatchedSeq.get(b.slotKey) ?? 0;
      if (agentSeqA !== agentSeqB) return agentSeqA - agentSeqB;
      return a.enqueuedAt - b.enqueuedAt;
    });
  }

  private grant(entry: InternalQueuedTurn): void {
    entry.cleanupAbort?.();
    const now = Date.now();
    this.dispatchSeq += 1;
    this.lastDispatchedSeq.set(entry.projectId, this.dispatchSeq);
    this.agentDispatchedSeq.set(entry.slotKey, this.dispatchSeq);

    const runningInfo: InternalRunningTurn = {
      slotKey: entry.slotKey,
      projectId: entry.projectId,
      ...(entry.agentName ? { agentName: entry.agentName } : {}),
      projectLabel: entry.projectLabel,
      priority: entry.priority,
      reason: entry.reason,
      startedAt: now,
      lastOutputAt: now,
      activity: "starting",
      streaming: entry.streaming,
      stallWarned: false,
      cancel: null,
    };
    this.running.set(entry.slotKey, runningInfo);

    let released = false;
    const slot: WatchTurnSlot = {
      projectId: entry.projectId,
      ...(entry.agentName ? { agentName: entry.agentName } : {}),
      startedAt: now,
      waitedMs: Math.max(0, now - entry.enqueuedAt),
      updateActivity: (activity: string) => {
        if (released) return;
        const clean = activity.trim();
        if (!clean) return;
        const cur = this.running.get(entry.slotKey);
        if (!cur) return;
        cur.lastOutputAt = Date.now();
        cur.stallWarned = false;
        if (cur.activity !== clean) {
          cur.activity = clean;
          this.emitChange();
        }
      },
      markOutput: () => {
        if (released) return;
        const cur = this.running.get(entry.slotKey);
        if (!cur) return;
        const wasWarned = cur.stallWarned;
        cur.lastOutputAt = Date.now();
        cur.stallWarned = false;
        if (wasWarned) this.emitChange();
      },
      setStreaming: (streaming: boolean) => {
        if (released) return;
        const cur = this.running.get(entry.slotKey);
        if (!cur || cur.streaming === streaming) return;
        cur.streaming = streaming;
        this.emitChange();
      },
      setCancel: (fn) => {
        if (released) return;
        const cur = this.running.get(entry.slotKey);
        if (cur) cur.cancel = fn;
      },
      release: () => {
        if (released) return;
        released = true;
        this.running.delete(entry.slotKey);
        if (this.running.size === 0 && this.idleWaiters.size > 0) {
          for (const waiter of Array.from(this.idleWaiters)) {
            waiter();
          }
        }
        this.pump();
        this.emitChange();
      },
    };
    entry.resolve(slot);
  }

  private isMemoryPressured(): boolean {
    if (!this.getMemoryPercent || this.highMemoryPercent <= 0) return false;
    const mem = this.getMemoryPercent();
    return typeof mem === "number" && Number.isFinite(mem) && mem >= this.highMemoryPercent;
  }

  pumpIfReady(): void {
    if (this.paused || this.draining || this.queued.length === 0) return;
    const prevRunning = this.running.size;
    this.pump();
    if (this.running.size !== prevRunning) {
      this.emitChange();
    }
  }

  private pump(): void {
    if (this.paused || this.draining) return;
    while (this.running.size < this.maxConcurrent && this.queued.length > 0) {
      // Never pile extra concurrent turns onto an already-pressured host; still allow 1 turn when idle.
      if (this.running.size >= 1 && this.isMemoryPressured()) {
        break;
      }
      this.sortQueued();
      const next = this.queued.shift()!;
      this.grant(next);
    }
  }

  acquire(req: {
    projectId: string;
    agentName?: string;
    projectLabel: string;
    priority: WatchTurnPriority;
    reason: string;
    streaming: boolean;
    signal?: AbortSignal;
    onQueued?: (info: {
      position: number;
      totalQueued: number;
      runningLabels: string[];
    }) => void;
  }): Promise<WatchTurnSlot | null> {
    if (req.signal?.aborted) return Promise.resolve(null);
    const slotKey = makeSchedulerSlotKey(req.projectId, req.agentName);
    if (
      this.running.has(slotKey) ||
      this.queued.some((q) => q.slotKey === slotKey)
    ) {
      return Promise.resolve(null);
    }

    return new Promise<WatchTurnSlot | null>((resolvePromise) => {
      const entry: InternalQueuedTurn = {
        slotKey,
        projectId: req.projectId,
        ...(req.agentName ? { agentName: req.agentName } : {}),
        projectLabel: req.projectLabel,
        priority: req.priority,
        reason: req.reason,
        streaming: req.streaming,
        enqueuedAt: Date.now(),
        resolve: resolvePromise,
      };

      if (req.signal) {
        const onAbort = () => {
          const idx = this.queued.indexOf(entry);
          if (idx >= 0) {
            this.queued.splice(idx, 1);
            this.emitChange();
            resolvePromise(null);
          }
        };
        req.signal.addEventListener("abort", onAbort, { once: true });
        entry.cleanupAbort = () => {
          req.signal?.removeEventListener("abort", onAbort);
        };
      }

      this.queued.push(entry);
      this.sortQueued();
      this.pump();

      const stillQueuedIdx = this.queued.indexOf(entry);
      if (stillQueuedIdx >= 0) {
        req.onQueued?.({
          position: stillQueuedIdx + 1,
          totalQueued: this.queued.length,
          runningLabels: Array.from(this.running.values()).map((r) => r.projectLabel),
        });
      }
      this.emitChange();
    });
  }

  promote(
    projectId: string,
    priority: WatchTurnPriority,
    reason?: string,
    agentName?: string,
  ): boolean {
    const slotKey = makeSchedulerSlotKey(projectId, agentName);
    const entry =
      this.queued.find((q) => q.slotKey === slotKey) ??
      (!agentName ? this.queued.find((q) => q.projectId === projectId) : undefined);
    if (!entry) return false;
    let changed = false;
    if (priority === "high" && entry.priority !== "high") {
      entry.priority = "high";
      changed = true;
    }
    if (reason && entry.reason !== reason) {
      entry.reason = reason;
      changed = true;
    }
    if (changed) {
      this.sortQueued();
      this.emitChange();
    }
    return changed;
  }

  markStallWarned(projectId: string, agentName?: string): boolean {
    const slotKey = makeSchedulerSlotKey(projectId, agentName);
    const cur = this.running.get(slotKey);
    if (!cur || cur.stallWarned) return false;
    cur.stallWarned = true;
    this.emitChange();
    return true;
  }

  cancelRunning(
    projectId: string,
    mode?: WatchCancelMode,
    agentName?: string,
  ): boolean {
    const slotKey = makeSchedulerSlotKey(projectId, agentName);
    const cur =
      this.running.get(slotKey) ??
      (!agentName
        ? Array.from(this.running.values()).find((r) => r.projectId === projectId)
        : undefined);
    if (!cur?.cancel) return false;
    cur.cancel(mode);
    return true;
  }

  snapshot(): WatchSchedulerSnapshot {
    this.sortQueued();
    return {
      maxConcurrent: this.maxConcurrent,
      paused: this.paused,
      ...(this.draining ? { draining: true } : {}),
      running: Array.from(this.running.values()).map((r) => ({
        projectId: r.projectId,
        ...(r.agentName ? { agentName: r.agentName } : {}),
        projectLabel: r.projectLabel,
        priority: r.priority,
        reason: r.reason,
        startedAt: r.startedAt,
        lastOutputAt: r.lastOutputAt,
        activity: r.activity,
        streaming: r.streaming,
        stallWarned: r.stallWarned,
      })),
      queued: this.queued.map((q) => ({
        projectId: q.projectId,
        ...(q.agentName ? { agentName: q.agentName } : {}),
        projectLabel: q.projectLabel,
        priority: q.priority,
        reason: q.reason,
        enqueuedAt: q.enqueuedAt,
      })),
    };
  }
}

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export const formatWatchStatusLines = (opts: {
  snapshot: WatchSchedulerSnapshot;
  harnessLabel: string;
  watchedCount: number;
  now: number;
  spinnerIdx: number;
  stallWarnMs: number;
  memoryPercent?: number | null;
  cancelPickerActive?: boolean;
  pendingTransition?: WatchPendingTransition | null;
  allowHarnessSwitch?: boolean;
  showControls?: boolean;
  width?: number;
}): string[] => {
  const {
    snapshot,
    harnessLabel,
    watchedCount,
    now,
    spinnerIdx,
    stallWarnMs,
    memoryPercent,
    cancelPickerActive,
    pendingTransition,
    allowHarnessSwitch = true,
    showControls = true,
    width = 100,
  } = opts;
  const maxWidth = Math.max(40, width - 1);
  const idleCount = Math.max(
    0,
    watchedCount - snapshot.running.length - snapshot.queued.length,
  );
  const memPart =
    typeof memoryPercent === "number" && Number.isFinite(memoryPercent)
      ? ` · RAM ${memoryPercent}%`
      : "";
  const sessionWord = snapshot.running.length === 1 ? "session" : "sessions";
  const statusBadge = pendingTransition
    ? pendingTransition.kind === "restart"
      ? ` ${ANSI.yellow}[RESTARTING]${ANSI.reset}`
      : ` ${ANSI.yellow}[SWITCHING]${ANSI.reset}`
    : snapshot.paused
      ? ` ${ANSI.yellow}[PAUSED]${ANSI.reset}`
      : "";
  const header = `${ANSI.dim}───${ANSI.reset} ${ANSI.bold}dcl watch${ANSI.reset} · ${harnessLabel} · ${ANSI.cyan}${snapshot.running.length}/${snapshot.maxConcurrent}${ANSI.reset} running · ${snapshot.queued.length} queued · ${idleCount} idle${memPart}${statusBadge}`;

  const lines: string[] = [truncateAnsiVisible(header, maxWidth)];

  if (pendingTransition) {
    const waitingText =
      pendingTransition.kind === "restart"
        ? snapshot.running.length > 0
          ? `  ${ANSI.yellow}⏳ Restarting dcl watch — waiting for ${snapshot.running.length} active ${sessionWord} to finish (new turns paused · Esc cancel)${ANSI.reset}`
          : `  ${ANSI.yellow}↻ Restarting dcl watch…${ANSI.reset}`
        : snapshot.running.length > 0
          ? `  ${ANSI.yellow}⏳ Switching to ${pendingTransition.targetLabel || "new target"} — waiting for ${snapshot.running.length} active ${sessionWord} to finish (new turns paused · Esc cancel)${ANSI.reset}`
          : `  ${ANSI.yellow}↻ Applying switch to ${pendingTransition.targetLabel || "new target"}…${ANSI.reset}`;
    lines.push(truncateAnsiVisible(waitingText, maxWidth));
  }

  const spinner = SPINNER_FRAMES[spinnerIdx % SPINNER_FRAMES.length];
  const labelWidth = Math.min(
    22,
    Math.max(8, ...snapshot.running.map((r) => r.projectLabel.length)),
  );
  for (let i = 0; i < snapshot.running.length; i += 1) {
    const r = snapshot.running[i];
    const elapsed = formatWatchDuration(now - r.startedAt);
    const quietMs = now - r.lastOutputAt;
    const isStalled = r.streaming && stallWarnMs > 0 && quietMs >= stallWarnMs;
    const icon = isStalled
      ? `${ANSI.yellow}⚠${ANSI.reset}`
      : `${ANSI.cyan}${spinner}${ANSI.reset}`;
    const idxPrefix = cancelPickerActive ? `${ANSI.yellow}[${i + 1}]${ANSI.reset} ` : "";
    const label =
      r.projectLabel.length > labelWidth
        ? `${r.projectLabel.slice(0, labelWidth - 1)}…`
        : r.projectLabel.padEnd(labelWidth, " ");
    const activityNote = r.streaming
      ? isStalled
        ? `${r.activity} ${ANSI.yellow}(quiet ${formatWatchDuration(quietMs)} — may be stalled)${ANSI.reset}`
        : `${r.activity} ${ANSI.dim}(${formatWatchDuration(quietMs)} ago)${ANSI.reset}`
      : `${ANSI.dim}${r.reason || "running"}${ANSI.reset}`;
    lines.push(
      truncateAnsiVisible(
        `  ${icon} ${idxPrefix}${ANSI.bold}${label}${ANSI.reset} ${ANSI.dim}${elapsed.padStart(6, " ")}${ANSI.reset}  ${activityNote}`,
        maxWidth,
      ),
    );
  }

  if (snapshot.queued.length > 0) {
    const preview = snapshot.queued
      .slice(0, 5)
      .map((q) => (q.priority === "high" ? `${q.projectLabel} [human]` : q.projectLabel))
      .join(", ");
    const extra = snapshot.queued.length > 5 ? ` +${snapshot.queued.length - 5} more` : "";
    lines.push(
      truncateAnsiVisible(
        `  ${ANSI.yellow}⏳${ANSI.reset} ${ANSI.dim}queued (${snapshot.queued.length}):${ANSI.reset} ${preview}${extra}`,
        maxWidth,
      ),
    );
  }

  if (showControls) {
    if (cancelPickerActive && snapshot.running.length > 0) {
      const choices = snapshot.running
        .slice(0, 9)
        .map((r, idx) => `[${idx + 1}] ${r.projectLabel}`)
        .join("  ");
      lines.push(
        truncateAnsiVisible(
          `  ${ANSI.yellow}Cancel turn:${ANSI.reset} ${choices}  ${ANSI.dim}[Esc] abort${ANSI.reset}`,
          maxWidth,
        ),
      );
    } else if (pendingTransition) {
      lines.push(
        truncateAnsiVisible(
          `  ${ANSI.dim}Waiting for active sessions · Esc cancel ${pendingTransition.kind} · k cancel turn · s status · ^C quit${ANSI.reset}`,
          maxWidth,
        ),
      );
    } else {
      const switchControls = allowHarnessSwitch ? " · h harness · m model" : "";
      lines.push(
        truncateAnsiVisible(
          `  ${ANSI.dim}+/- concurrency (${snapshot.maxConcurrent}) · p ${snapshot.paused ? "resume" : "pause"}${switchControls} · R restart · k cancel · r retry · s status · ^C quit${ANSI.reset}`,
          maxWidth,
        ),
      );
    }
  }

  return lines;
};

export const formatWatchHeartbeatLine = (opts: {
  snapshot: WatchSchedulerSnapshot;
  now: number;
  stallWarnMs: number;
  memoryPercent?: number | null;
  pendingTransition?: WatchPendingTransition | null;
}): string => {
  const { snapshot, now, stallWarnMs, memoryPercent, pendingTransition } = opts;
  const parts: string[] = [];
  if (snapshot.running.length > 0) {
    const runningDesc = snapshot.running
      .map((r) => {
        const elapsed = formatWatchDuration(now - r.startedAt);
        const quietMs = now - r.lastOutputAt;
        if (!r.streaming) {
          return `${r.projectLabel}: ${elapsed}`;
        }
        const quietTag =
          stallWarnMs > 0 && quietMs >= stallWarnMs
            ? `STALLED? quiet ${formatWatchDuration(quietMs)}`
            : `active ${formatWatchDuration(quietMs)} ago`;
        return `${r.projectLabel}: ${elapsed} (${r.activity}, ${quietTag})`;
      })
      .join("; ");
    parts.push(
      `${snapshot.running.length}/${snapshot.maxConcurrent} running [${runningDesc}]`,
    );
  } else {
    parts.push(`0/${snapshot.maxConcurrent} running`);
  }
  if (snapshot.queued.length > 0) {
    const qNames = snapshot.queued
      .slice(0, 5)
      .map((q) => (q.priority === "high" ? `${q.projectLabel}[human]` : q.projectLabel))
      .join(", ");
    const extra = snapshot.queued.length > 5 ? ` +${snapshot.queued.length - 5}` : "";
    parts.push(`queued: ${snapshot.queued.length} (${qNames}${extra})`);
  }
  if (pendingTransition) {
    const n = snapshot.running.length;
    const waitSuffix =
      n > 0 ? ` (waiting for ${n} ${n === 1 ? "session" : "sessions"})` : "";
    parts.push(
      pendingTransition.kind === "restart"
        ? `RESTARTING${waitSuffix}`
        : `SWITCHING -> ${pendingTransition.targetLabel || "new model"}${waitSuffix}`,
    );
  } else if (snapshot.paused) {
    parts.push("PAUSED");
  }
  if (typeof memoryPercent === "number" && Number.isFinite(memoryPercent)) {
    parts.push(`RAM ${memoryPercent}%`);
  }
  return `[dcl watch] status: ${parts.join(" | ")}`;
};

export const parseLinuxMeminfoPercent = (raw: string): number | null => {
  const totalMatch = raw.match(/^MemTotal:\s+(\d+)\s+kB$/m);
  const availMatch = raw.match(/^MemAvailable:\s+(\d+)\s+kB$/m);
  if (!totalMatch || !availMatch) return null;
  const totalKb = Number(totalMatch[1]);
  const availKb = Number(availMatch[1]);
  if (!Number.isFinite(totalKb) || totalKb <= 0 || !Number.isFinite(availKb)) {
    return null;
  }
  return Math.min(100, Math.max(0, Math.round(((totalKb - availKb) / totalKb) * 100)));
};

const sampleMemoryPercent = (): number | null => {
  try {
    if (process.platform === "linux") {
      const parsed = parseLinuxMeminfoPercent(readFileSync("/proc/meminfo", "utf8"));
      if (parsed !== null) return parsed;
    }
    const total = totalmem();
    const free = freemem();
    if (!Number.isFinite(total) || total <= 0) return null;
    return Math.min(100, Math.max(0, Math.round(((total - free) / total) * 100)));
  } catch {
    return null;
  }
};

class WatchStatusDisplay {
  private scheduler: WatchTurnScheduler;
  private harnessLabel: string;
  private interactive: boolean;
  private allowHarnessSwitch: boolean;
  private getWatchedCount: () => number;
  private stallWarnMs: number;
  private heartbeatIntervalMs: number;
  private onStop: () => void;
  private onSwitchHarness?: () => void;
  private onSwitchModel?: () => void;
  private onRestart?: () => void;
  private onCancelTransition?: () => void;
  private out: NodeJS.WriteStream;
  private stdin: NodeJS.ReadStream;
  private footerLines = 0;
  private spinnerIdx = 0;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private lastHeartbeatAt = Date.now();
  private lastMemSampleAt = 0;
  private cachedMemPercent: number | null = null;
  private cancelPickerUntil = 0;
  private cancelPickerMode: WatchCancelMode = "park";
  private pendingTransition: WatchPendingTransition | null = null;
  private promptActive = false;
  private bufferedLogs: string[] = [];
  private started = false;
  private stopped = false;
  private keyListenerAttached = false;
  private wasRaw = false;

  constructor(opts: {
    scheduler: WatchTurnScheduler;
    harnessLabel: string;
    interactive: boolean;
    allowHarnessSwitch?: boolean;
    getWatchedCount: () => number;
    stallWarnMs: number;
    heartbeatIntervalMs?: number;
    onStop: () => void;
    onSwitchHarness?: () => void;
    onSwitchModel?: () => void;
    onRestart?: () => void;
    onCancelTransition?: () => void;
    out?: NodeJS.WriteStream;
    stdin?: NodeJS.ReadStream;
  }) {
    this.scheduler = opts.scheduler;
    this.harnessLabel = opts.harnessLabel;
    this.interactive = opts.interactive;
    this.allowHarnessSwitch = opts.allowHarnessSwitch ?? true;
    this.getWatchedCount = opts.getWatchedCount;
    this.stallWarnMs = opts.stallWarnMs;
    this.heartbeatIntervalMs = opts.heartbeatIntervalMs ?? 30_000;
    this.onStop = opts.onStop;
    this.onSwitchHarness = opts.onSwitchHarness;
    this.onSwitchModel = opts.onSwitchModel;
    this.onRestart = opts.onRestart;
    this.onCancelTransition = opts.onCancelTransition;
    this.out = opts.out ?? process.stderr;
    this.stdin = opts.stdin ?? process.stdin;
  }

  setHarnessLabel(label: string): void {
    if (this.harnessLabel === label) return;
    this.harnessLabel = label;
    if (this.interactive && this.started && !this.stopped && !this.promptActive) {
      this.renderFooter();
    }
  }

  setPendingTransition(transition: WatchPendingTransition | null): void {
    this.pendingTransition = transition;
    if (this.interactive && this.started && !this.stopped && !this.promptActive) {
      this.renderFooter();
    }
  }

  async runInteractivePrompt<T>(fn: () => Promise<T>): Promise<T> {
    if (this.promptActive || this.stopped) {
      return await fn();
    }
    this.promptActive = true;
    this.cancelPickerUntil = 0;
    if (this.interactive) {
      this.clearFooter();
    }
    const hadListener = this.keyListenerAttached;
    if (hadListener) {
      this.stdin.off("data", this.onKeyData);
      try {
        this.stdin.setRawMode(this.wasRaw);
      } catch {
        // ignore
      }
      this.stdin.pause();
      this.keyListenerAttached = false;
    }
    try {
      return await fn();
    } finally {
      this.promptActive = false;
      if (!this.stopped) {
        const queued = this.bufferedLogs.splice(0, this.bufferedLogs.length);
        for (const line of queued) {
          this.out.write(`${line}\n`);
        }
        if (
          hadListener &&
          this.interactive &&
          this.stdin.isTTY &&
          typeof this.stdin.setRawMode === "function"
        ) {
          try {
            this.wasRaw = Boolean((this.stdin as { isRaw?: boolean }).isRaw);
            this.stdin.setRawMode(true);
            this.stdin.resume();
            this.stdin.on("data", this.onKeyData);
            this.keyListenerAttached = true;
          } catch {
            this.keyListenerAttached = false;
          }
        }
        if (this.interactive && this.started) {
          this.renderFooter();
        }
      }
    }
  }

  private getMemPercent(now: number): number | null {
    if (now - this.lastMemSampleAt >= 5_000) {
      this.lastMemSampleAt = now;
      this.cachedMemPercent = sampleMemoryPercent();
    }
    return this.cachedMemPercent;
  }

  private clearFooter(): void {
    if (this.footerLines > 0) {
      this.out.write(`\x1b[${this.footerLines}A\r\x1b[J`);
      this.footerLines = 0;
    }
  }

  private renderFooter(): void {
    if (!this.interactive || !this.started || this.stopped || this.promptActive) return;
    const now = Date.now();
    if (this.cancelPickerUntil > 0 && now >= this.cancelPickerUntil) {
      this.cancelPickerUntil = 0;
    }
    const snap = this.scheduler.snapshot();
    if (this.cancelPickerUntil > 0 && snap.running.length === 0) {
      this.cancelPickerUntil = 0;
    }
    const lines = formatWatchStatusLines({
      snapshot: snap,
      harnessLabel: this.harnessLabel,
      watchedCount: this.getWatchedCount(),
      now,
      spinnerIdx: this.spinnerIdx,
      stallWarnMs: this.stallWarnMs,
      memoryPercent: this.getMemPercent(now),
      cancelPickerActive: this.cancelPickerUntil > now,
      pendingTransition: this.pendingTransition,
      allowHarnessSwitch: this.allowHarnessSwitch,
      showControls: this.keyListenerAttached,
      width: this.out.columns || 100,
    });
    this.footerLines = renderMenuFrame(lines, this.footerLines, this.out);
  }

  log(line: string): void {
    const clean = line.endsWith("\n") ? line.slice(0, -1) : line;
    if (this.promptActive && !this.stopped) {
      this.bufferedLogs.push(clean);
      return;
    }
    if (this.interactive && this.started && !this.stopped) {
      this.clearFooter();
      this.out.write(`${clean}\n`);
      this.renderFooter();
    } else {
      this.out.write(`${clean}\n`);
    }
  }

  onSchedulerChange(): void {
    if (!this.started || this.stopped || this.promptActive) return;
    if (this.interactive) {
      this.renderFooter();
    }
  }

  private printSnapshot(): void {
    const now = Date.now();
    const snap = this.scheduler.snapshot();
    const mem = this.getMemPercent(now);
    const pendingPart = this.pendingTransition
      ? this.pendingTransition.kind === "restart"
        ? ` (RESTARTING — waiting for ${snap.running.length} active session${snap.running.length === 1 ? "" : "s"})`
        : ` (SWITCHING → ${this.pendingTransition.targetLabel || "new model"} — waiting for ${snap.running.length} active session${snap.running.length === 1 ? "" : "s"})`
      : snap.paused
        ? " (PAUSED)"
        : "";
    const lines: string[] = [
      `[dcl watch] snapshot: ${snap.running.length}/${snap.maxConcurrent} running, ${snap.queued.length} queued, ${this.getWatchedCount()} watched${pendingPart}${mem !== null ? `, RAM ${mem}%` : ""}`,
    ];
    for (const r of snap.running) {
      const elapsed = formatWatchDuration(now - r.startedAt);
      const quiet = formatWatchDuration(now - r.lastOutputAt);
      lines.push(
        `  running: ${r.projectLabel} (${elapsed}, ${r.streaming ? `${r.activity}, last output ${quiet} ago` : r.reason})`,
      );
    }
    for (let i = 0; i < snap.queued.length; i += 1) {
      const q = snap.queued[i];
      const waited = formatWatchDuration(now - q.enqueuedAt);
      lines.push(
        `  queued #${i + 1}: ${q.projectLabel} (${q.priority === "high" ? "human" : q.reason}, waiting ${waited})`,
      );
    }
    this.log(lines.join("\n"));
  }

  private onKeyData = (buf: Buffer | string) => {
    if (this.stopped || this.promptActive) return;
    const tokens = parseKeyTokens(typeof buf === "string" ? buf : buf.toString("utf8"));
    for (const key of tokens) {
      if (key === "\x03") {
        this.onStop();
        return;
      }
      const now = Date.now();
      if (this.cancelPickerUntil > now) {
        if (key === "\x1b") {
          this.cancelPickerUntil = 0;
          this.renderFooter();
          continue;
        }
        if (key >= "1" && key <= "9") {
          const idx = Number(key) - 1;
          const snap = this.scheduler.snapshot();
          const target = snap.running[idx];
          const mode = this.cancelPickerMode;
          this.cancelPickerUntil = 0;
          if (target) {
            this.log(
              mode === "retry"
                ? `[dcl watch] cancelling & retrying active turn on ${target.projectLabel}...`
                : `[dcl watch] cancelling & parking active turn on ${target.projectLabel}...`,
            );
            this.scheduler.cancelRunning(target.projectId, mode, target.agentName);
          } else {
            this.renderFooter();
          }
          continue;
        }
      }
      if (key === "\x1b") {
        if (this.pendingTransition) {
          this.onCancelTransition?.();
        }
        continue;
      }
      if (key === "+" || key === "=") {
        const next = this.scheduler.setMaxConcurrent(this.scheduler.getMaxConcurrent() + 1);
        this.log(`[dcl watch] concurrency -> ${next}`);
      } else if (key === "-" || key === "_") {
        const cur = this.scheduler.getMaxConcurrent();
        if (cur > 1) {
          const next = this.scheduler.setMaxConcurrent(cur - 1);
          this.log(`[dcl watch] concurrency -> ${next}`);
        }
      } else if (key === "p" || key === "P") {
        const nextPaused = !this.scheduler.isPaused();
        this.scheduler.setPaused(nextPaused);
        this.log(
          nextPaused
            ? "[dcl watch] queue paused (active turns will finish; press p to resume)"
            : "[dcl watch] queue resumed",
        );
      } else if (key === "h" || key === "H") {
        this.onSwitchHarness?.();
        return;
      } else if (key === "m" || key === "M") {
        this.onSwitchModel?.();
        return;
      } else if (key === "R") {
        this.onRestart?.();
        return;
      } else if (key === "s" || key === "S") {
        this.printSnapshot();
      } else if (key === "k" || key === "K" || key === "r") {
        const mode: WatchCancelMode = key === "r" ? "retry" : "park";
        const snap = this.scheduler.snapshot();
        if (snap.running.length === 0) {
          this.log("[dcl watch] no active turns to cancel");
        } else if (snap.running.length === 1) {
          const target = snap.running[0];
          this.log(
            mode === "retry"
              ? `[dcl watch] cancelling & retrying active turn on ${target.projectLabel}...`
              : `[dcl watch] cancelling & parking active turn on ${target.projectLabel}...`,
          );
          this.scheduler.cancelRunning(target.projectId, mode, target.agentName);
        } else {
          this.cancelPickerMode = mode;
          this.cancelPickerUntil = Date.now() + 10_000;
          this.renderFooter();
        }
      }
    }
  };

  private onTick(): void {
    if (this.stopped) return;
    const now = Date.now();
    this.scheduler.pumpIfReady();
    const snap = this.scheduler.snapshot();

    if (this.stallWarnMs > 0) {
      for (const r of snap.running) {
        if (!r.streaming || r.stallWarned) continue;
        const quietMs = now - r.lastOutputAt;
        if (quietMs >= this.stallWarnMs) {
          if (this.scheduler.markStallWarned(r.projectId, r.agentName)) {
            this.log(
              `[dcl watch:${r.projectLabel}] warning: no output for ${formatWatchDuration(quietMs)} (last: ${r.activity || "starting"}) — turn may be stalled`,
            );
          }
        }
      }
    }

    if (this.interactive) {
      if (
        !this.promptActive &&
        (snap.running.length > 0 ||
          snap.queued.length > 0 ||
          this.cancelPickerUntil > 0 ||
          this.pendingTransition !== null)
      ) {
        this.spinnerIdx = (this.spinnerIdx + 1) % SPINNER_FRAMES.length;
        this.renderFooter();
      }
    } else if (
      this.heartbeatIntervalMs > 0 &&
      (snap.running.length > 0 ||
        snap.queued.length > 0 ||
        this.pendingTransition !== null) &&
      now - this.lastHeartbeatAt >= this.heartbeatIntervalMs
    ) {
      this.lastHeartbeatAt = now;
      this.log(
        formatWatchHeartbeatLine({
          snapshot: snap,
          now,
          stallWarnMs: this.stallWarnMs,
          memoryPercent: this.getMemPercent(now),
          pendingTransition: this.pendingTransition,
        }),
      );
    }
  }

  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    this.lastHeartbeatAt = Date.now();
    if (
      this.interactive &&
      this.stdin.isTTY &&
      typeof this.stdin.setRawMode === "function"
    ) {
      try {
        this.wasRaw = Boolean((this.stdin as { isRaw?: boolean }).isRaw);
        this.stdin.setRawMode(true);
        this.stdin.resume();
        this.stdin.on("data", this.onKeyData);
        this.keyListenerAttached = true;
      } catch {
        this.keyListenerAttached = false;
      }
    }
    if (this.interactive) {
      this.renderFooter();
    }
    const tickMs = this.interactive ? 1_000 : 5_000;
    this.tickTimer = setInterval(() => this.onTick(), tickMs);
    this.tickTimer.unref?.();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.keyListenerAttached) {
      this.stdin.off("data", this.onKeyData);
      try {
        this.stdin.setRawMode(this.wasRaw);
      } catch {
        // ignore
      }
      this.stdin.pause();
      this.keyListenerAttached = false;
    }
    if (this.interactive) {
      this.clearFooter();
    }
  }
}

export const WATCH_RESTART_EXIT_CODE = 75;

export interface WatchRuntimeTarget {
  harness: SupportedHarness | null;
  resolvedHarnessBin: string | null;
  model: string | undefined;
}

export interface WatchRuntimeConfig extends WatchRuntimeTarget {
  revision: number;
}

export const formatWatchTargetLabel = (
  target: Pick<WatchRuntimeTarget, "harness" | "model">,
  customCmd?: string,
): string => {
  if (customCmd) return "custom cmd";
  const h = String(target.harness ?? "agent");
  return target.model ? `${h} (${target.model})` : h;
};

export const formatWatchHarnessDisplay = (
  target: WatchRuntimeTarget,
  customCmd?: string,
): string => {
  if (customCmd) return "custom cmd";
  const modelSuffix = target.model ? `, model: ${target.model}` : "";
  return target.resolvedHarnessBin
    ? `${target.harness} (${target.resolvedHarnessBin})${modelSuffix}`
    : `${target.harness}${modelSuffix}`;
};

export const formatWatchShortHarnessLabel = (
  agentHandle: string,
  target: Pick<WatchRuntimeTarget, "harness" | "model">,
  customCmd?: string,
): string => `@${agentHandle} · ${formatWatchTargetLabel(target, customCmd)}`;

export class WatchTransitionCoordinator {
  private scheduler: WatchTurnScheduler;
  private activeTurnPromises: Set<Promise<void>>;
  private customCmd?: string;
  private config: WatchRuntimeConfig;
  private pending: WatchPendingTransition | null = null;
  private pendingAbort: AbortController | null = null;
  private restarting = false;
  private configWaiters = new Set<() => void>();
  private onPendingChange?: (pending: WatchPendingTransition | null) => void;
  private onApplyConfig?: (next: WatchRuntimeConfig, prev: WatchRuntimeConfig) => void | Promise<void>;
  private onReadyToRestart?: (current: WatchRuntimeConfig) => void;
  private log: (line: string) => void;

  constructor(opts: {
    scheduler: WatchTurnScheduler;
    activeTurnPromises: Set<Promise<void>>;
    initial: WatchRuntimeTarget;
    customCmd?: string;
    onPendingChange?: (pending: WatchPendingTransition | null) => void;
    onApplyConfig?: (next: WatchRuntimeConfig, prev: WatchRuntimeConfig) => void | Promise<void>;
    onReadyToRestart?: (current: WatchRuntimeConfig) => void;
    log: (line: string) => void;
  }) {
    this.scheduler = opts.scheduler;
    this.activeTurnPromises = opts.activeTurnPromises;
    this.customCmd = opts.customCmd;
    this.config = { ...opts.initial, revision: 0 };
    this.onPendingChange = opts.onPendingChange;
    this.onApplyConfig = opts.onApplyConfig;
    this.onReadyToRestart = opts.onReadyToRestart;
    this.log = opts.log;
  }

  getConfig(): WatchRuntimeConfig {
    return { ...this.config };
  }

  getPending(): WatchPendingTransition | null {
    return this.pending ? { ...this.pending } : null;
  }

  isRestarting(): boolean {
    return this.restarting;
  }

  waitForConfigChange(fromRevision: number, signal?: AbortSignal): Promise<boolean> {
    if (this.config.revision > fromRevision) return Promise.resolve(true);
    if (signal?.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolvePromise) => {
      const onChange = () => {
        if (this.config.revision <= fromRevision) return;
        this.configWaiters.delete(onChange);
        signal?.removeEventListener("abort", onAbort);
        resolvePromise(true);
      };
      const onAbort = () => {
        this.configWaiters.delete(onChange);
        resolvePromise(false);
      };
      this.configWaiters.add(onChange);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  private setPending(next: WatchPendingTransition | null): void {
    this.pending = next;
    this.onPendingChange?.(next ? { ...next } : null);
  }

  private async waitForSessionsToEnd(signal: AbortSignal): Promise<boolean> {
    while (!signal.aborted) {
      const snap = this.scheduler.snapshot();
      if (snap.running.length > 0) {
        const becameIdle = await this.scheduler.waitUntilIdle(signal);
        if (!becameIdle || signal.aborted) return false;
        continue;
      }
      if (this.activeTurnPromises.size > 0) {
        const snapshotPromises = Array.from(this.activeTurnPromises);
        const aborted = await new Promise<boolean>((resolvePromise) => {
          const onAbort = () => resolvePromise(true);
          signal.addEventListener("abort", onAbort, { once: true });
          void Promise.allSettled(snapshotPromises).then(() => {
            signal.removeEventListener("abort", onAbort);
            resolvePromise(false);
          });
        });
        if (aborted || signal.aborted) return false;
        continue;
      }
      return true;
    }
    return false;
  }

  private describeActiveSessions(): { count: number; summary: string } {
    const running = this.scheduler.snapshot().running;
    const count = Math.max(running.length, this.activeTurnPromises.size);
    const names = running.map((r) => r.projectLabel);
    const summary =
      names.length > 0
        ? ` (${names.slice(0, 4).join(", ")}${names.length > 4 ? ` +${names.length - 4} more` : ""})`
        : "";
    return { count, summary };
  }

  cancelPending(): boolean {
    if (!this.pending || this.restarting) return false;
    const prev = this.pending;
    const abortCtrl = this.pendingAbort;
    this.pendingAbort = null;
    this.setPending(null);
    this.scheduler.setDraining(false);
    abortCtrl?.abort();
    this.log(
      prev.kind === "restart"
        ? "[dcl watch] cancelled pending restart — resuming normal watching"
        : `[dcl watch] cancelled pending switch to ${prev.targetLabel || "new model"} — resuming normal watching`,
    );
    return true;
  }

  async requestSwitch(
    target: WatchRuntimeTarget,
  ): Promise<"applied" | "unchanged" | "cancelled" | "blocked"> {
    if (this.restarting || this.pending?.kind === "restart") {
      this.log(
        "[dcl watch] restart is already pending (press Esc to cancel restart first)",
      );
      return "blocked";
    }
    const targetLabel = formatWatchTargetLabel(target, this.customCmd);
    const sameAsCurrent =
      target.harness === this.config.harness &&
      (target.model ?? "") === (this.config.model ?? "");
    if (sameAsCurrent && !this.pending) {
      this.log(`[dcl watch] already using ${targetLabel}`);
      return "unchanged";
    }

    // Replace any prior pending switch while keeping drain active
    if (this.pendingAbort) {
      const oldAbort = this.pendingAbort;
      this.pendingAbort = null;
      oldAbort.abort();
    }

    const applyNow = async (waitedForSessions: boolean) => {
      const prev = { ...this.config };
      const next: WatchRuntimeConfig = {
        harness: target.harness,
        resolvedHarnessBin: target.resolvedHarnessBin,
        model: target.model,
        revision: prev.revision + 1,
      };
      this.config = next;
      this.pendingAbort = null;
      this.setPending(null);
      await this.onApplyConfig?.(next, prev);
      for (const waiter of Array.from(this.configWaiters)) {
        waiter();
      }
      this.scheduler.setDraining(false);
      const displayStr = formatWatchHarnessDisplay(next, this.customCmd);
      this.log(
        waitedForSessions
          ? `[dcl watch] all active sessions finished — switched to ${displayStr}`
          : `[dcl watch] switched to ${displayStr}`,
      );
    };

    const { count, summary } = this.describeActiveSessions();
    if (count === 0) {
      await applyNow(false);
      return "applied";
    }

    const ac = new AbortController();
    this.pendingAbort = ac;
    this.scheduler.setDraining(true);
    this.setPending({
      kind: "switch",
      targetLabel,
      requestedAt: Date.now(),
    });
    this.log(
      `[dcl watch] switching to ${targetLabel} — waiting for ${count} active ${count === 1 ? "session" : "sessions"} to finish${summary}... (new turns paused; press Esc to cancel)`,
    );

    const drained = await this.waitForSessionsToEnd(ac.signal);
    if (!drained || ac.signal.aborted || this.pendingAbort !== ac) {
      return "cancelled";
    }

    await applyNow(true);
    return "applied";
  }

  async requestRestart(): Promise<"restarting" | "cancelled" | "already_pending"> {
    if (this.restarting || this.pending?.kind === "restart") {
      const { count } = this.describeActiveSessions();
      this.log(
        count > 0
          ? `[dcl watch] restart already pending — waiting for ${count} active ${count === 1 ? "session" : "sessions"} to finish`
          : "[dcl watch] restart already in progress...",
      );
      return "already_pending";
    }

    if (this.pendingAbort) {
      const oldAbort = this.pendingAbort;
      this.pendingAbort = null;
      oldAbort.abort();
    }

    const ac = new AbortController();
    this.pendingAbort = ac;
    this.scheduler.setDraining(true);
    this.setPending({
      kind: "restart",
      requestedAt: Date.now(),
    });

    const { count, summary } = this.describeActiveSessions();
    if (count > 0) {
      this.log(
        `[dcl watch] restart requested — waiting for ${count} active ${count === 1 ? "session" : "sessions"} to finish${summary}... (new turns paused; press Esc to cancel)`,
      );
      const drained = await this.waitForSessionsToEnd(ac.signal);
      if (!drained || ac.signal.aborted || this.pendingAbort !== ac) {
        return "cancelled";
      }
      this.log("[dcl watch] all active sessions finished — restarting dcl watch...");
    } else {
      this.log("[dcl watch] restarting dcl watch...");
    }

    this.restarting = true;
    this.pendingAbort = null;
    this.onReadyToRestart?.(this.getConfig());
    return "restarting";
  }
}

export const buildWatchRestartArgs = (opts: {
  harness: SupportedHarness | null;
  model?: string;
  customCmd?: string;
  explicitProjectId?: string;
  forceAllProjects?: boolean;
  selectedProjectIds?: ReadonlyArray<string> | null;
  agentHandle?: string;
  agentDisplayName?: string;
  concurrency?: number;
  effort?: string;
  fallbackModels?: ReadonlyArray<string>;
  cwd?: string;
  worktree?: string;
  pollSeconds?: string;
  stallTimeout?: string;
  turnTimeout?: string;
  maxTurnRam?: string;
  maxContext?: string;
  maxIdleMinutes?: string;
  maxTurns?: string;
  explicitThreadId?: string;
  inlineSkill?: boolean;
  noStatus?: boolean;
  noSkillSync?: boolean;
  nonInteractive?: boolean;
  urlFlag?: string;
  tokenFlag?: string;
}): string[] => {
  const args: string[] = [];
  if (opts.urlFlag) args.push("--url", opts.urlFlag);
  if (opts.tokenFlag) args.push("--token", opts.tokenFlag);
  if (opts.customCmd) {
    args.push("--cmd", opts.customCmd);
  } else if (opts.harness) {
    args.push("--harness", opts.harness);
  }
  if (opts.model) {
    args.push("--model", opts.model);
  }
  if (opts.explicitProjectId && !opts.forceAllProjects) {
    args.push("--project", opts.explicitProjectId);
  } else if (opts.selectedProjectIds && opts.selectedProjectIds.length > 0) {
    args.push("--projects", opts.selectedProjectIds.join(","));
  } else {
    args.push("--all");
  }
  if (opts.agentHandle) args.push("--handle", opts.agentHandle);
  if (opts.agentDisplayName) args.push("--name", opts.agentDisplayName);
  if (typeof opts.concurrency === "number" && Number.isInteger(opts.concurrency) && opts.concurrency >= 1) {
    args.push("--concurrency", String(opts.concurrency));
  }
  if (opts.effort) args.push("--effort", opts.effort);
  if (opts.fallbackModels && opts.fallbackModels.length > 0) {
    args.push("--fallback-models", opts.fallbackModels.join(","));
  }
  if (opts.cwd) args.push("--cwd", opts.cwd);
  if (opts.worktree) args.push("--worktree", opts.worktree);
  if (opts.pollSeconds !== undefined) args.push("--poll-seconds", opts.pollSeconds);
  if (opts.stallTimeout !== undefined) args.push("--stall-timeout", opts.stallTimeout);
  if (opts.turnTimeout !== undefined) args.push("--turn-timeout", opts.turnTimeout);
  if (opts.maxTurnRam !== undefined) args.push("--max-turn-ram", opts.maxTurnRam);
  if (opts.maxContext !== undefined) args.push("--max-context", opts.maxContext);
  if (opts.maxIdleMinutes !== undefined) args.push("--max-idle-minutes", opts.maxIdleMinutes);
  if (opts.maxTurns !== undefined) args.push("--max-turns", opts.maxTurns);
  if (opts.explicitThreadId && opts.explicitProjectId && !opts.forceAllProjects) {
    args.push("--thread", opts.explicitThreadId);
  }
  if (opts.inlineSkill) args.push("--inline-skill");
  if (opts.noStatus) args.push("--no-status");
  if (opts.noSkillSync) args.push("--no-skill-sync");
  if (opts.nonInteractive) args.push("--non-interactive");
  return args;
};

export const getInstalledCliScriptPath = (opts?: {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
}): string => {
  const platform = opts?.platform ?? process.platform;
  const env = opts?.env ?? process.env;
  const home = opts?.home ?? homedir();
  const shareDir =
    env.DECLARE_SHARE_DIR?.trim() ||
    (platform === "win32"
      ? join(env.LOCALAPPDATA?.trim() || join(home, "AppData", "Local"), "declare")
      : join(home, ".local", "share", "declare"));
  return resolve(shareDir, "dcl.ts");
};

export const syncInstalledCliFromServer = async (opts: {
  baseUrl: string;
  scriptPath: string;
  installedPath?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ checked: boolean; updated: boolean; error?: string }> => {
  const installed = resolve(opts.installedPath ?? getInstalledCliScriptPath());
  const current = resolve(opts.scriptPath);
  if (current !== installed) {
    return { checked: false, updated: false };
  }
  const fetchFn = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 5_000);
  try {
    const res = await fetchFn(`${opts.baseUrl.replace(/\/+$/, "")}/cli/dcl.ts`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      return { checked: true, updated: false, error: `HTTP ${res.status}` };
    }
    const content = await res.text();
    if (!content.trim() || !content.includes("export const HELP")) {
      return { checked: true, updated: false, error: "Invalid CLI response" };
    }
    const existing = existsSync(current) ? readFileSync(current, "utf8") : "";
    if (existing === content) {
      return { checked: true, updated: false };
    }
    const tmpFile = `${current}.tmp.${process.pid}.${Date.now()}`;
    mkdirSync(dirname(current), { recursive: true });
    writeFileSync(tmpFile, content, "utf8");
    renameSync(tmpFile, current);
    return { checked: true, updated: true };
  } catch (err) {
    return {
      checked: true,
      updated: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
};

const performWatchRestart = async (opts: {
  execPath: string;
  scriptPath: string;
  watchArgs: string[];
}): Promise<never> => {
  const restartFileFromEnv = process.env.DECLARE_WATCH_RESTART_FILE?.trim();
  if (process.env.DECLARE_WATCH_SUPERVISED === "1" && restartFileFromEnv) {
    writeFileSync(
      restartFileFromEnv,
      JSON.stringify({ watchArgs: opts.watchArgs }),
      "utf8",
    );
    process.exit(WATCH_RESTART_EXIT_CODE);
  }

  const restartFile = join(
    tmpdir(),
    `dcl-watch-restart-${process.pid}-${randomUUID().slice(0, 8)}.json`,
  );
  let nextWatchArgs = opts.watchArgs;
  let currentChild: ChildProcess | null = null;
  const ignoreSigint = () => {};
  const forwardSigterm = () => {
    currentChild?.kill("SIGTERM");
  };
  process.on("SIGINT", ignoreSigint);
  process.on("SIGTERM", forwardSigterm);

  try {
    while (true) {
      const childEnv: NodeJS.ProcessEnv = {
        ...process.env,
        DECLARE_WATCH_SUPERVISED: "1",
        DECLARE_WATCH_RESTART_FILE: restartFile,
        DECLARE_WATCH_SKIP_PROMPTS: "1",
      };
      delete childEnv.DECLARE_HARNESS;
      delete childEnv.DECLARE_MODEL;
      delete childEnv.DECLARE_PROJECT;
      delete childEnv.DECLARE_CONCURRENCY;
      const exitCode = await new Promise<number>((resolveExit) => {
        const child = spawn(
          opts.execPath,
          [opts.scriptPath, "watch", ...nextWatchArgs],
          {
            stdio: "inherit",
            env: childEnv,
          },
        );
        currentChild = child;
        child.on("error", (err) => {
          process.stderr.write(
            `[dcl watch] failed to restart: ${err instanceof Error ? err.message : String(err)}\n`,
          );
          resolveExit(1);
        });
        child.on("exit", (code, signal) => {
          currentChild = null;
          if (typeof code === "number") {
            resolveExit(code);
          } else if (signal === "SIGINT") {
            resolveExit(130);
          } else {
            resolveExit(1);
          }
        });
      });

      if (exitCode === WATCH_RESTART_EXIT_CODE && existsSync(restartFile)) {
        try {
          const parsed = JSON.parse(readFileSync(restartFile, "utf8")) as {
            watchArgs?: string[];
          };
          unlinkSync(restartFile);
          if (Array.isArray(parsed.watchArgs)) {
            nextWatchArgs = parsed.watchArgs;
            continue;
          }
        } catch {
          // fall through to exit
        }
      }
      process.exit(exitCode);
    }
  } finally {
    process.off("SIGINT", ignoreSigint);
    process.off("SIGTERM", forwardSigterm);
    try {
      if (existsSync(restartFile)) unlinkSync(restartFile);
    } catch {
      // ignore
    }
  }
};

const dispatchToHarness = async (opts: {
  harness: SupportedHarness;
  cwd: string;
  threadId?: string;
  forkSession?: boolean;
  worktree?: string;
  model?: string;
  effort?: string;
  prompt: string;
  extraEnv?: Record<string, string | undefined>;
  stallTimeoutMs?: number;
  turnTimeoutMs?: number;
  maxTurnRamBytes?: number;
  onThreadId?: (id: string) => void;
  onActivityLabel?: (label: string) => void;
  onIssueNumber?: (issueNumber: number) => void;
  onOutput?: () => void;
  onSpawn?: (controller: HarnessProcessController) => void;
}): Promise<{
  threadId?: string;
  stdout: string;
  stderr: string;
  interrupted: boolean;
  timeoutKind?: "stall" | "turn";
}> => {
  const inv = buildHarnessInvocation(opts);
  let streamedThreadId: string | undefined;
  const res = await runHarnessProcess({
    bin: inv.bin,
    args: inv.args,
    cwd: opts.cwd,
    stdin: inv.stdin,
    threadId: opts.threadId,
    extraEnv: opts.extraEnv,
    stallTimeoutMs: opts.stallTimeoutMs,
    turnTimeoutMs: opts.turnTimeoutMs,
    maxTurnRamBytes: opts.maxTurnRamBytes,
    onSpawn: opts.onSpawn,
    onActivity: () => {
      opts.onOutput?.();
    },
    onStdoutLine: (line) => {
      const discovered = extractThreadIdFromLine(line);
      if (discovered && discovered !== streamedThreadId) {
        streamedThreadId = discovered;
        opts.onThreadId?.(discovered);
      }
      const activity = extractHarnessActivityFromLine(opts.harness, line);
      if (activity) {
        opts.onActivityLabel?.(activity);
      }
      const detectedIssue = extractIssueNumberFromHarnessLine(opts.harness, line);
      if (detectedIssue != null) {
        opts.onIssueNumber?.(detectedIssue);
      }
    },
  });
  const id = extractThreadId(res.stdout) ?? streamedThreadId ?? opts.threadId;
  if (res.interrupted) {
    const cleanSuccessBeforeSigint =
      !res.timeoutKind &&
      res.exitCode === 0 &&
      isHarnessJsonSuccess(res.stdout) &&
      !isHarnessJsonInterrupted(res.stdout);
    if (cleanSuccessBeforeSigint) {
      return {
        threadId: id || undefined,
        stdout: res.stdout,
        stderr: res.stderr,
        interrupted: false,
      };
    }
    return {
      threadId: id || undefined,
      stdout: res.stdout,
      stderr: res.stderr,
      interrupted: true,
      ...(res.timeoutKind ? { timeoutKind: res.timeoutKind } : {}),
    };
  }
  const jsonErr = detectHarnessJsonError(res.stdout);
  if (jsonErr) {
    const classification = classifyHarnessError(res.stdout, res.stderr, {
      threadId: opts.threadId,
    });
    throw new HarnessProcessError(`${opts.harness} error: ${jsonErr}`, {
      classification,
      rawStdout: res.stdout,
      rawStderr: res.stderr,
      exitCode: res.exitCode,
    });
  }
  return {
    threadId: id || undefined,
    stdout: res.stdout,
    stderr: res.stderr,
    interrupted: false,
  };
};

const dispatchToCustomCmd = async (opts: {
  cmd: string;
  cwd: string;
  projectId: string;
  events: WakeEventMsg[];
  prompt: string;
  turnId?: string;
  url?: string;
  token?: string;
  model?: string;
  agentName?: string;
  turnTimeoutMs?: number;
  maxTurnRamBytes?: number;
  onSpawn?: (controller: HarnessProcessController) => void;
  onOutput?: () => void;
  onLog?: (line: string) => void;
}): Promise<{ interrupted: boolean; timeoutKind?: "stall" | "turn" }> => {
  const useProcessGroup = process.platform !== "win32";
  const runtimeEnv = buildRuntimeTurnEnv({
    turnId: opts.turnId ?? "",
    url: opts.url,
    token: opts.token,
    projectId: opts.projectId,
    model: opts.model,
    agentName: opts.agentName,
  });
  const wrapped = wrapSpawnWithMemoryLimit({
    bin: "sh",
    args: ["-lc", opts.cmd],
    maxTurnRamBytes: opts.maxTurnRamBytes,
  });
  return await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(wrapped.bin, wrapped.args, {
      cwd: opts.cwd,
      stdio: opts.onLog ? ["ignore", "pipe", "pipe"] : "inherit",
      detached: useProcessGroup,
      env: {
        ...process.env,
        ...runtimeEnv,
        DECLARE_PROJECT: opts.projectId,
        DECLARE_WAKE_PROMPT: opts.prompt,
        DECLARE_EVENTS_JSON: JSON.stringify(opts.events),
      },
    });
    let interruptSent = false;
    let timeoutKind: "stall" | "turn" | undefined;
    let settled = false;
    let termTimer: ReturnType<typeof setTimeout> | null = null;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    let turnTimer: ReturnType<typeof setTimeout> | null = null;

    const clearAllTimers = () => {
      if (termTimer) clearTimeout(termTimer);
      if (killTimer) clearTimeout(killTimer);
      if (turnTimer) clearTimeout(turnTimer);
      termTimer = null;
      killTimer = null;
      turnTimer = null;
    };

    const controller: HarnessProcessController = {
      interrupt: () => {
        if (interruptSent || settled) return;
        interruptSent = true;
        if (turnTimer) {
          clearTimeout(turnTimer);
          turnTimer = null;
        }
        signalChildTree(child, "SIGINT");
        termTimer = setTimeout(() => {
          if (settled) return;
          signalChildTree(child, "SIGTERM");
          killTimer = setTimeout(() => {
            if (settled) return;
            signalChildTree(child, "SIGKILL");
          }, 3_000);
          killTimer.unref?.();
        }, INTERRUPT_SIGKILL_GRACE_MS);
        termTimer.unref?.();
      },
      wasInterrupted: () => interruptSent,
    };

    if ((opts.turnTimeoutMs ?? 0) > 0) {
      turnTimer = setTimeout(() => {
        if (settled || interruptSent) return;
        timeoutKind = "turn";
        controller.interrupt();
      }, opts.turnTimeoutMs!);
      turnTimer.unref?.();
    }

    const wireStream = (stream: NodeJS.ReadableStream | null) => {
      if (!stream || !opts.onLog) return;
      let buf = "";
      stream.on("data", (chunk: Buffer | string) => {
        opts.onOutput?.();
        buf += String(chunk);
        let nl = buf.indexOf("\n");
        while (nl !== -1) {
          const line = buf.slice(0, nl).replace(/\r$/, "");
          buf = buf.slice(nl + 1);
          if (line) opts.onLog!(line);
          nl = buf.indexOf("\n");
        }
      });
      stream.on("end", () => {
        const trailing = buf.replace(/\r$/, "");
        if (trailing) opts.onLog!(trailing);
      });
    };
    wireStream(child.stdout);
    wireStream(child.stderr);

    child.on("error", (err) => {
      settled = true;
      clearAllTimers();
      rejectPromise(err);
    });
    child.on("close", (code) => {
      settled = true;
      clearAllTimers();
      if (interruptSent) {
        resolvePromise({
          interrupted: true,
          ...(timeoutKind ? { timeoutKind } : {}),
        });
      } else if (code === 0) {
        resolvePromise({ interrupted: false });
      } else {
        rejectPromise(new Error(`Custom command exited with code ${code}`));
      }
    });
    opts.onSpawn?.(controller);
  });
};

export interface ProjectAgentCredentials {
  handle: string;
  token: string;
  enrolled: boolean;
}

export interface WatchAgentOption {
  handle: string;
  displayName: string;
  projectCount: number;
}

export const buildWatchAgentSelectionOptions = (
  perProjectAgents: ReadonlyArray<
    ReadonlyArray<{ handle: string; displayName?: string | null }>
  >,
): WatchAgentOption[] => {
  const map = new Map<string, WatchAgentOption>();
  for (const agents of perProjectAgents) {
    const seenInProject = new Set<string>();
    for (const raw of agents) {
      const handle = sanitizeCliAgentHandle(raw.handle);
      if (!handle || seenInProject.has(handle)) continue;
      seenInProject.add(handle);
      const displayName =
        (raw.displayName ?? "").trim() ||
        handle.charAt(0).toUpperCase() + handle.slice(1);
      const existing = map.get(handle);
      if (existing) {
        existing.projectCount += 1;
        if (
          existing.displayName.toLowerCase() === handle &&
          displayName.toLowerCase() !== handle
        ) {
          existing.displayName = displayName;
        }
      } else {
        map.set(handle, { handle, displayName, projectCount: 1 });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.handle === "claire" && b.handle !== "claire") return -1;
    if (b.handle === "claire" && a.handle !== "claire") return 1;
    if (b.projectCount !== a.projectCount) return b.projectCount - a.projectCount;
    return a.handle.localeCompare(b.handle);
  });
};

export const ensureProjectAgentCredentials = async (opts: {
  url: string;
  authToken: string;
  projectId: string;
  handle: string;
  displayName?: string | null;
  harness?: SupportedHarness | null;
  boundTokenProjectId?: string | null;
  boundTokenAgentHandle?: string | null;
  cached?: { agentHandle?: string; agentToken?: string };
  forceReenroll?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<ProjectAgentCredentials> => {
  const handle = sanitizeCliAgentHandle(opts.handle);
  if (opts.boundTokenProjectId && opts.boundTokenProjectId === opts.projectId) {
    return {
      handle: sanitizeCliAgentHandle(opts.boundTokenAgentHandle || handle),
      token: opts.authToken,
      enrolled: false,
    };
  }
  if (
    !opts.forceReenroll &&
    opts.cached?.agentToken &&
    sanitizeCliAgentHandle(opts.cached.agentHandle) === handle
  ) {
    return {
      handle,
      token: opts.cached.agentToken,
      enrolled: false,
    };
  }

  const fetchFn = opts.fetchImpl ?? fetch;
  const explicitDisplayName = opts.displayName?.trim() || undefined;
  const tokenLabelName =
    explicitDisplayName ||
    handle.charAt(0).toUpperCase() + handle.slice(1);
  const res = await fetchFn(
    `${opts.url.replace(/\/+$/, "")}/api/projects/${encodeURIComponent(opts.projectId)}/members/agents`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        handle,
        ...(explicitDisplayName ? { displayName: explicitDisplayName } : {}),
        provider: opts.harness ?? "cli",
        defaultEventKinds: ["*"],
        startFromLatest: true,
        createToken: true,
        tokenName: `${tokenLabelName} (${hostname()})`,
      }),
    },
  );
  const text = await res.text().catch(() => "");
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const errMsg =
      typeof parsed?.error === "string" && parsed.error.trim()
        ? parsed.error.trim()
        : `HTTP ${res.status}`;
    throw new Error(
      `Failed to enroll @${handle} on project ${opts.projectId}: ${errMsg}`,
    );
  }
  const token = typeof parsed?.token === "string" ? parsed.token.trim() : "";
  if (!token) {
    throw new Error(
      `Server did not return an agent token when enrolling @${handle} on project ${opts.projectId}.`,
    );
  }
  const agentObj =
    parsed?.agent && typeof parsed.agent === "object"
      ? (parsed.agent as Record<string, unknown>)
      : null;
  const resolvedHandle = sanitizeCliAgentHandle(
    typeof agentObj?.handle === "string" ? agentObj.handle : handle,
  );
  return { handle: resolvedHandle, token, enrolled: true };
};

interface WatchSingleProjectOpts {
  conn: { url: string; token: string };
  projectId: string;
  projectLabel: string;
  agentHandle: string;
  agentDisplayName?: string;
  boundTokenProjectId?: string | null;
  boundTokenAgentHandle?: string | null;
  getRuntimeConfig: () => WatchRuntimeConfig;
  waitForConfigChange: (fromRevision: number, signal?: AbortSignal) => Promise<boolean>;
  customCmd?: string;
  cwd: string;
  worktree?: string;
  fallbackModels?: string[];
  effort?: string;
  maxContextTokens: number;
  maxIdleMinutes: number;
  maxTurns: number;
  pollIntervalMs: number;
  initialDelayMs?: number;
  stallTimeoutMs: number;
  rawTurnTimeout?: string;
  maxTurnRamBytes: number;
  explicitThreadId?: string;
  resetThread: boolean;
  inlineSkill: boolean;
  syncSkill: (force?: boolean) => Promise<void>;
  skillSyncState: SkillSyncState;
  stateMap: WatchStateMap;
  signal: AbortSignal;
  activeTurnPromises?: Set<Promise<void>>;
  scheduler: WatchTurnScheduler;
  log: (line: string) => void;
}

interface ClaimEventsResponse {
  claim: {
    claimId: string;
    projectId: string;
    agentHandle: string;
    eventIds: number[];
    maxEventId: number;
    leaseExpiresAt: number;
  } | null;
  events: WakeEventMsg[];
  busy?: boolean;
  activeClaimId?: string;
}

const sleepWithAbort = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolvePromise) => {
    if (signal.aborted || ms <= 0) {
      resolvePromise();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolvePromise();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolvePromise();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });

const watchSingleProject = async (opts: WatchSingleProjectOpts): Promise<void> => {
  const {
    conn,
    projectId,
    projectLabel,
    getRuntimeConfig,
    waitForConfigChange,
    customCmd,
    cwd,
    worktree,
    fallbackModels = [],
    effort,
    maxContextTokens,
    maxIdleMinutes,
    maxTurns,
    pollIntervalMs,
    initialDelayMs = 0,
    stallTimeoutMs,
    rawTurnTimeout,
    maxTurnRamBytes,
    explicitThreadId,
    resetThread,
    inlineSkill,
    syncSkill,
    skillSyncState,
    stateMap,
    signal,
    activeTurnPromises,
    scheduler,
    log,
  } = opts;

  let runtimeCfg = getRuntimeConfig();
  let seenConfigRevision = runtimeCfg.revision;
  const projectState: WatchProjectState = stateMap[projectId] ?? {
    lastEventId: 0,
  };
  if (
    runtimeCfg.harness &&
    projectState.harness &&
    projectState.harness !== runtimeCfg.harness
  ) {
    delete projectState.threadId;
    delete projectState.threadTurns;
    delete projectState.lastTurnAt;
  }
  if (runtimeCfg.harness) projectState.harness = runtimeCfg.harness;
  if (explicitThreadId) projectState.threadId = explicitThreadId;
  if (resetThread) {
    delete projectState.threadId;
    delete projectState.threadTurns;
    delete projectState.lastTurnAt;
  }

  let activeModel = runtimeCfg.model;
  let fallbackIndex = 0;
  let consecutiveFailures = 0;
  let quotaHalted = false;
  let seenSkillRevision = 0;

  const persistState = (harnessForState = runtimeCfg.harness) => {
    projectState.harness = harnessForState ?? projectState.harness;
    projectState.model = activeModel;
    stateMap[projectId] = saveWatchProjectState(projectId, projectState);
  };

  const syncFromRuntimeConfig = () => {
    const latest = getRuntimeConfig();
    if (latest.revision === seenConfigRevision) return;
    const prevHarness = runtimeCfg.harness;
    runtimeCfg = latest;
    seenConfigRevision = latest.revision;
    activeModel = latest.model;
    fallbackIndex = 0;
    consecutiveFailures = 0;
    quotaHalted = false;
    if (
      latest.harness &&
      ((prevHarness && prevHarness !== latest.harness) ||
        (projectState.harness && projectState.harness !== latest.harness))
    ) {
      delete projectState.threadId;
      delete projectState.threadTurns;
      delete projectState.lastTurnAt;
    }
    if (latest.harness) {
      projectState.harness = latest.harness;
    }
    persistState(latest.harness);
  };

  let creds: ProjectAgentCredentials;
  try {
    creds = await ensureProjectAgentCredentials({
      url: conn.url,
      authToken: conn.token,
      projectId,
      handle: opts.agentHandle,
      displayName: opts.agentDisplayName,
      harness: runtimeCfg.harness,
      boundTokenProjectId: opts.boundTokenProjectId,
      boundTokenAgentHandle: opts.boundTokenAgentHandle,
      cached: {
        agentHandle: projectState.agentHandle,
        agentToken: projectState.agentToken,
      },
    });
  } catch (err) {
    log(
      `[dcl watch:${projectLabel}] failed to enroll agent: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  let agentHandle = creds.handle;
  let agentToken = creds.token;
  if (
    creds.enrolled ||
    projectState.agentHandle !== agentHandle ||
    projectState.agentToken !== agentToken
  ) {
    projectState.agentHandle = agentHandle;
    projectState.agentToken = agentToken;
    persistState();
  }

  const basePrefix = `[dcl watch:${projectLabel} @${agentHandle}]`;
  log(
    `${basePrefix} connected${creds.enrolled ? " (enrolled scoped token)" : ""} (${
      customCmd
        ? "custom cmd"
        : projectState.threadId
          ? `${runtimeCfg.harness}, thread ${projectState.threadId.slice(0, 8)}`
          : `${runtimeCfg.harness}, auto-thread`
    })`,
  );

  const projectApiCall = async <T = unknown>(
    path: string,
    body?: unknown,
  ): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> => {
    const res = await fetch(`${conn.url}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${agentToken}`,
        "Content-Type": "application/json",
        "X-Declare-Agent": agentHandle,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text().catch(() => "");
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: null,
        error:
          typeof parsed?.error === "string" ? parsed.error : `HTTP ${res.status}`,
      };
    }
    return { ok: true, status: res.status, data: parsed as T };
  };

  if (initialDelayMs > 0) {
    await sleepWithAbort(initialDelayMs, signal);
  }

  const encodedProjectId = encodeURIComponent(projectId);
  let retryMs = 2_000;

  while (!signal.aborted) {
    syncFromRuntimeConfig();
    if (quotaHalted) {
      const changed = await waitForConfigChange(seenConfigRevision, signal);
      if (!changed || signal.aborted) break;
      syncFromRuntimeConfig();
      log(
        `${basePrefix} resuming after switch to ${formatWatchTargetLabel(runtimeCfg, customCmd)}`,
      );
    }

    let claimRes: {
      ok: boolean;
      status: number;
      data: ClaimEventsResponse | null;
      error?: string;
    };
    try {
      claimRes = await projectApiCall<ClaimEventsResponse>(
        `/api/projects/${encodedProjectId}/events/claim`,
        { limit: 25, leaseSeconds: DEFAULT_CLAIM_LEASE_SECONDS },
      );
    } catch (err) {
      if (signal.aborted) break;
      log(
        `${basePrefix} poll error (${err instanceof Error ? err.message : String(err)}), retrying in ${Math.round(retryMs / 1000)}s...`,
      );
      await sleepWithAbort(retryMs, signal);
      retryMs = Math.min(30_000, Math.round(retryMs * 1.6));
      continue;
    }

    if (!claimRes.ok) {
      if (claimRes.status === 401 && opts.boundTokenProjectId !== projectId) {
        log(`${basePrefix} agent token expired/revoked — re-enrolling...`);
        try {
          const fresh = await ensureProjectAgentCredentials({
            url: conn.url,
            authToken: conn.token,
            projectId,
            handle: agentHandle,
            displayName: opts.agentDisplayName,
            harness: getRuntimeConfig().harness,
            forceReenroll: true,
          });
          agentHandle = fresh.handle;
          agentToken = fresh.token;
          projectState.agentHandle = agentHandle;
          projectState.agentToken = agentToken;
          persistState();
          continue;
        } catch (err) {
          log(
            `${basePrefix} re-enrollment failed: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
      }
      if (claimRes.status === 403 || claimRes.status === 404) {
        log(`${basePrefix} detached (${claimRes.error ?? `HTTP ${claimRes.status}`})`);
        return;
      }
      log(
        `${basePrefix} claim failed (${claimRes.error ?? `HTTP ${claimRes.status}`}), retrying in ${Math.round(retryMs / 1000)}s...`,
      );
      await sleepWithAbort(retryMs, signal);
      retryMs = Math.min(30_000, Math.round(retryMs * 1.6));
      continue;
    }

    retryMs = 2_000;
    const claimed = claimRes.data;
    if (!claimed?.claim || !claimed.events || claimed.events.length === 0) {
      await sleepWithAbort(pollIntervalMs, signal);
      continue;
    }

    const claimId = claimed.claim.claimId;
    const batch = claimed.events;
    const maxId = batch[batch.length - 1].id;
    const encodedClaimId = encodeURIComponent(claimId);

    const heartbeatClaim = async (payload: {
      activityText?: string | null;
      issueNumber?: number | null;
    }) => {
      await projectApiCall(
        `/api/projects/${encodedProjectId}/claims/${encodedClaimId}/heartbeat`,
        {
          leaseSeconds: DEFAULT_CLAIM_LEASE_SECONDS,
          ...(payload.activityText !== undefined
            ? { activityText: payload.activityText }
            : {}),
          ...(payload.issueNumber !== undefined
            ? { issueNumber: payload.issueNumber }
            : {}),
        },
      ).catch(() => {});
    };

    const releaseClaim = async () => {
      await projectApiCall(
        `/api/projects/${encodedProjectId}/claims/${encodedClaimId}/release`,
        {},
      ).catch(() => {});
    };

    const ackClaim = async (): Promise<boolean> => {
      const ackRes = await projectApiCall<{ hasMore?: boolean }>(
        `/api/projects/${encodedProjectId}/claims/${encodedClaimId}/ack`,
        {},
      ).catch(() => null);
      return Boolean(ackRes?.ok && ackRes.data?.hasMore);
    };

    // Keep lease alive while waiting in local concurrency queue
    const queueHeartbeatTimer = setInterval(() => {
      void heartbeatClaim({ activityText: "Queued for local slot" });
    }, DEFAULT_CLAIM_HEARTBEAT_INTERVAL_MS);
    queueHeartbeatTimer.unref?.();

    const priority: WatchTurnPriority = batch.some(
      (e) =>
        e.kind === "chat.message" ||
        e.kind === "issue.human_replied" ||
        e.kind === "issue.human_opened" ||
        e.kind === "manual.request" ||
        e.kind === "manual.ping",
    )
      ? "high"
      : "normal";

    const initialStreaming = Boolean(
      !customCmd &&
        getRuntimeConfig().harness &&
        STREAMING_HARNESSES.has(getRuntimeConfig().harness!),
    );
    const slot = await scheduler.acquire({
      projectId,
      agentName: agentHandle,
      projectLabel,
      priority,
      reason: describeWakeReason(batch),
      streaming: initialStreaming,
      signal,
      onQueued: ({ position, totalQueued, runningLabels }) => {
        const runningNote =
          runningLabels.length > 0
            ? ` — running: ${runningLabels.slice(0, 3).join(", ")}${
                runningLabels.length > 3 ? ` +${runningLabels.length - 3}` : ""
              }`
            : scheduler.isDraining()
              ? " — waiting for switch/restart"
              : scheduler.isPaused()
                ? " — queue paused"
                : "";
        log(
          `${basePrefix} queued (#${position}/${totalQueued}; waiting for slot${runningNote})`,
        );
      },
    });
    clearInterval(queueHeartbeatTimer);

    if (!slot || signal.aborted) {
      if (slot) slot.release();
      await releaseClaim();
      break;
    }

    syncFromRuntimeConfig();
    const turnHarness = runtimeCfg.harness;
    const isStreamingHarness = Boolean(
      !customCmd && turnHarness && STREAMING_HARNESSES.has(turnHarness),
    );
    slot.setStreaming(isStreamingHarness);
    const turnTimeoutMs = resolveEffectiveTurnTimeoutMs({
      rawTurnTimeout,
      stallTimeoutMs,
      isStreamingHarness,
    });

    let resolveTurnDone: () => void = () => {};
    const turnDonePromise = new Promise<void>((res) => {
      resolveTurnDone = res;
    });
    activeTurnPromises?.add(turnDonePromise);

    const cancelState: {
      kind: "none" | "manual_park" | "manual_retry" | "shutdown";
    } = { kind: "none" };
    let activeController: HarnessProcessController | null = null;
    let attemptedThreadId: string | undefined;
    let hasMore = false;
    let nextDelayMs = pollIntervalMs;

    const wakeIssueNumbers = extractWakeIssueNumbers(batch);
    let currentIssueNumber: number | null =
      wakeIssueNumbers.length === 1 ? wakeIssueNumbers[0] : null;
    let pendingActivityText: string | null = describeWakeActivity(batch);
    let lastActivityHeartbeatAt = 0;
    let activityThrottleTimer: ReturnType<typeof setTimeout> | null = null;

    const flushActivityHeartbeat = (label: string, forceImmediate = false) => {
      pendingActivityText = label;
      const now = Date.now();
      const elapsed = now - lastActivityHeartbeatAt;
      if (forceImmediate || elapsed >= DEFAULT_ACTIVITY_HEARTBEAT_MS) {
        lastActivityHeartbeatAt = now;
        if (activityThrottleTimer) {
          clearTimeout(activityThrottleTimer);
          activityThrottleTimer = null;
        }
        void heartbeatClaim({
          activityText: label,
          issueNumber: currentIssueNumber,
        });
        return;
      }
      if (!activityThrottleTimer) {
        activityThrottleTimer = setTimeout(() => {
          activityThrottleTimer = null;
          if (signal.aborted) return;
          lastActivityHeartbeatAt = Date.now();
          void heartbeatClaim({
            activityText: pendingActivityText ?? "Working",
            issueNumber: currentIssueNumber,
          });
        }, DEFAULT_ACTIVITY_HEARTBEAT_MS - elapsed);
        activityThrottleTimer.unref?.();
      }
    };

    const leaseKeepaliveTimer = setInterval(() => {
      void heartbeatClaim({
        activityText: pendingActivityText ?? "Working",
        issueNumber: currentIssueNumber,
      });
    }, DEFAULT_CLAIM_HEARTBEAT_INTERVAL_MS);
    leaseKeepaliveTimer.unref?.();

    const onAbortSignal = () => {
      cancelState.kind = "shutdown";
      activeController?.interrupt();
    };
    signal.addEventListener("abort", onAbortSignal, { once: true });

    try {
      // Rotate missing, oversized, stale/idle, or turn-capped thread before dispatching
      if (!customCmd && projectState.threadId && !explicitThreadId) {
        const threadMissing =
          turnHarness === "agy" ? isAgyThreadMissing(projectState.threadId) : false;
        const existingCtx =
          !threadMissing && turnHarness === "agy"
            ? getAgyThreadContextTokens(projectState.threadId)
            : 0;
        const lastActiveAt = !threadMissing
          ? (projectState.lastTurnAt ??
              (turnHarness === "agy"
                ? getAgyThreadMtimeMs(projectState.threadId)
                : undefined))
          : undefined;
        const rotateReason = shouldRotateWatchThread({
          hasThread: true,
          explicitThreadId,
          threadMissing,
          contextTokens: existingCtx,
          maxContextTokens,
          threadTurns: projectState.threadTurns,
          maxTurns,
          lastTurnAt: lastActiveAt,
          maxIdleMinutes,
        });
        if (rotateReason) {
          log(
            `${basePrefix} rotating thread ${projectState.threadId.slice(0, 8)} (${rotateReason}); starting fresh`,
          );
          delete projectState.threadId;
          delete projectState.threadTurns;
          delete projectState.lastTurnAt;
          if (threadMissing) persistState(turnHarness);
        }
      }

      await syncSkill(false);
      const isNewThread = !projectState.threadId;
      const skillUpdated = !isNewThread && skillSyncState.revision > seenSkillRevision;
      seenSkillRevision = skillSyncState.revision;
      const skillPath = resolveSkillPath();
      const inlineSkillText =
        inlineSkill && existsSync(skillPath) ? readFileSync(skillPath, "utf8") : null;

      const prompt = buildWakePrompt(projectId, batch, {
        isNewThread,
        skillPath,
        inlineSkillText,
        skillUpdated,
        agentName: agentHandle,
        agentDisplayName: opts.agentDisplayName,
        harness: turnHarness,
        serverUrl: conn.url,
      });
      attemptedThreadId = !customCmd ? projectState.threadId : undefined;

      slot.setCancel((mode = "park") => {
        cancelState.kind = mode === "retry" ? "manual_retry" : "manual_park";
        activeController?.interrupt();
      });

      const startedAt = Date.now();
      const turnId = `turn_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const waitedNote =
        slot.waitedMs >= 1_000
          ? ` after waiting ${formatWatchDuration(slot.waitedMs)}`
          : "";
      const snap = scheduler.snapshot();
      const slotNote =
        snap.maxConcurrent > 1 || snap.queued.length > 0
          ? ` [${snap.running.length}/${snap.maxConcurrent}]`
          : "";
      log(
        `${basePrefix} waking ${customCmd ? "custom cmd" : turnHarness}${activeModel ? ` (${activeModel})` : ""} with ${batch.length} event(s) (up to #${maxId})${waitedNote}${slotNote}...`,
      );
      flushActivityHeartbeat(pendingActivityText ?? "Working", true);

      const turnEnv = buildRuntimeTurnEnv({
        turnId,
        url: conn.url,
        token: agentToken,
        projectId,
        harness: customCmd ? undefined : turnHarness,
        model: activeModel,
        agentName: agentHandle,
      });

      let resInterrupted = false;
      let resTimeoutKind: "stall" | "turn" | undefined;
      let rootContextTokens = 0;

      if (customCmd) {
        const customRes = await dispatchToCustomCmd({
          cmd: customCmd,
          cwd,
          projectId,
          events: batch,
          prompt,
          turnId,
          url: conn.url,
          token: agentToken,
          model: activeModel,
          agentName: agentHandle,
          turnTimeoutMs,
          maxTurnRamBytes,
          onOutput: () => slot.markOutput(),
          onLog: (line) => log(`${basePrefix} ${line}`),
          onSpawn: (controller) => {
            activeController = controller;
            if (signal.aborted || cancelState.kind !== "none") {
              controller.interrupt();
            }
          },
        });
        resInterrupted = customRes.interrupted;
        resTimeoutKind = customRes.timeoutKind;
      } else if (turnHarness) {
        const res = await dispatchToHarness({
          harness: turnHarness,
          cwd,
          threadId: projectState.threadId,
          worktree,
          model: activeModel,
          effort,
          prompt,
          extraEnv: turnEnv,
          stallTimeoutMs: isStreamingHarness ? stallTimeoutMs : 0,
          turnTimeoutMs,
          maxTurnRamBytes,
          onOutput: () => slot.markOutput(),
          onActivityLabel: (label) => {
            if (
              label === "Starting" &&
              pendingActivityText &&
              pendingActivityText !== "Starting"
            ) {
              return;
            }
            slot.updateActivity(label);
            flushActivityHeartbeat(label);
          },
          onIssueNumber: (detectedIssueNum) => {
            if (currentIssueNumber === detectedIssueNum) return;
            currentIssueNumber = detectedIssueNum;
            flushActivityHeartbeat(
              pendingActivityText ?? `Working on #${detectedIssueNum}`,
              true,
            );
          },
          onSpawn: (controller) => {
            activeController = controller;
            if (signal.aborted || cancelState.kind !== "none") {
              controller.interrupt();
            }
          },
          onThreadId: (discoveredId) => {
            if (!discoveredId || discoveredId === projectState.threadId) return;
            projectState.threadId = discoveredId;
            projectState.threadTurns = 0;
            log(`${basePrefix} bound -> ${turnHarness} thread ${discoveredId}`);
            persistState(turnHarness);
          },
        });
        resInterrupted = res.interrupted;
        resTimeoutKind = res.timeoutKind;
        if (res.threadId && res.threadId !== projectState.threadId) {
          projectState.threadId = res.threadId;
          projectState.threadTurns = 0;
          persistState(turnHarness);
        }
        if (turnHarness === "agy" && projectState.threadId) {
          rootContextTokens = getAgyThreadContextTokens(projectState.threadId);
        }
        if (rootContextTokens === 0) {
          rootContextTokens = extractHarnessContextTokens(turnHarness, res.stdout);
        }
      }

      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);

      if (resInterrupted) {
        if (signal.aborted || cancelState.kind === "shutdown") {
          await releaseClaim();
          return;
        }
        if (cancelState.kind === "manual_park") {
          consecutiveFailures = 0;
          projectState.lastEventId = Math.max(projectState.lastEventId, maxId);
          persistState();
          log(
            `${basePrefix} turn cancelled by user after ${elapsedSec}s — parked ${batch.length} event(s)`,
          );
          hasMore = await ackClaim();
          nextDelayMs = hasMore ? 250 : pollIntervalMs;
        } else if (resTimeoutKind === "stall") {
          consecutiveFailures += 1;
          log(
            `${basePrefix} turn stalled after ${elapsedSec}s — releasing ${batch.length} event(s)`,
          );
          await releaseClaim();
          nextDelayMs = Math.min(60_000, 5_000 * 2 ** (consecutiveFailures - 1));
        } else if (resTimeoutKind === "turn") {
          consecutiveFailures += 1;
          log(
            `${basePrefix} turn hit timeout (${formatWatchDuration(turnTimeoutMs)}) — releasing ${batch.length} event(s)`,
          );
          await releaseClaim();
          nextDelayMs = Math.min(60_000, 5_000 * 2 ** (consecutiveFailures - 1));
        } else {
          consecutiveFailures += 1;
          log(
            `${basePrefix} turn cancelled by user after ${elapsedSec}s — releasing ${batch.length} event(s) for retry`,
          );
          await releaseClaim();
          nextDelayMs = 2_000;
        }
      } else {
        consecutiveFailures = 0;
        log(`${basePrefix} turn finished in ${elapsedSec}s (up to #${maxId})`);
        if (!customCmd && projectState.threadId) {
          projectState.threadTurns = (projectState.threadTurns ?? 0) + 1;
          projectState.lastTurnAt = Date.now();
          const postRotateReason = shouldRotateWatchThread({
            hasThread: true,
            explicitThreadId,
            contextTokens: rootContextTokens,
            maxContextTokens,
            threadTurns: projectState.threadTurns,
            maxTurns,
            maxIdleMinutes: 0,
          });
          if (postRotateReason) {
            log(
              `${basePrefix} rotating thread ${projectState.threadId.slice(0, 8)} (${postRotateReason}); next wake starts fresh`,
            );
            delete projectState.threadId;
            delete projectState.threadTurns;
            delete projectState.lastTurnAt;
          }
        }
        projectState.lastEventId = Math.max(projectState.lastEventId, maxId);
        persistState();
        hasMore = await ackClaim();
        nextDelayMs = hasMore ? 250 : pollIntervalMs;
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const classification =
        err instanceof HarnessProcessError
          ? err.classification
          : classifyHarnessError("", errMsg, { threadId: attemptedThreadId });

      if (
        !customCmd &&
        attemptedThreadId &&
        !explicitThreadId &&
        classification.kind === "missing_thread"
      ) {
        delete projectState.threadId;
        delete projectState.threadTurns;
        delete projectState.lastTurnAt;
        persistState(turnHarness);
        consecutiveFailures = 0;
        log(
          `${basePrefix} saved ${turnHarness} thread ${attemptedThreadId.slice(0, 8)} is missing; resetting and retrying...`,
        );
        await releaseClaim();
        nextDelayMs = 250;
      } else if (classification.kind === "quota_exhausted") {
        const nextFallback = fallbackModels[fallbackIndex];
        if (nextFallback && !customCmd && turnHarness && HARNESS_SUPPORTS_MODEL.has(turnHarness)) {
          fallbackIndex += 1;
          const prevModel = activeModel ?? "(default)";
          activeModel = nextFallback;
          consecutiveFailures = 0;
          persistState(turnHarness);
          log(
            `${basePrefix} quota exhausted on ${prevModel}; switching to fallback model ${nextFallback}...`,
          );
          await releaseClaim();
          nextDelayMs = 1_000;
        } else {
          quotaHalted = true;
          log(
            `${basePrefix} quota exhausted (${classification.detail}) — paused for this project (press h/m to switch harness or model).`,
          );
          await releaseClaim();
        }
      } else {
        consecutiveFailures += 1;
        log(`${basePrefix} dispatch failed (${classification.kind}): ${errMsg}`);
        await releaseClaim();
        nextDelayMs = Math.min(60_000, 5_000 * 2 ** (consecutiveFailures - 1));
      }
    } finally {
      signal.removeEventListener("abort", onAbortSignal);
      clearInterval(leaseKeepaliveTimer);
      if (activityThrottleTimer) {
        clearTimeout(activityThrottleTimer);
        activityThrottleTimer = null;
      }
      slot.setCancel(null);
      slot.release();
      activeTurnPromises?.delete(turnDonePromise);
      resolveTurnDone();
    }

    if (!signal.aborted && !quotaHalted) {
      await sleepWithAbort(nextDelayMs, signal);
    }
  }
};

export interface WatchProjectSummary {
  id: string;
  slug?: string;
  name?: string;
  status?: string;
  viewerRole?: "admin" | "member";
  coordinatorEmail?: string | null;
  canCoordinate?: boolean;
  activeWatcher?: {
    watcherId: string;
    label: string;
    connectedAt?: number;
    lastSeenAt?: number;
  } | null;
}

export const filterWatchableAdminProjects = (
  projects: ReadonlyArray<WatchProjectSummary>,
): WatchProjectSummary[] =>
  projects.filter(
    (p) =>
      (p.status ?? "active") === "active" &&
      (p.viewerRole ?? "admin") === "admin",
  );

export const parseExplicitProjectFilter = (
  raw: string | undefined,
): string[] =>
  (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export const matchSelectedProjects = (
  projects: ReadonlyArray<WatchProjectSummary>,
  selectedRefs: ReadonlyArray<string>,
): WatchProjectSummary[] => {
  const lowered = new Set(selectedRefs.map((r) => r.trim().toLowerCase()).filter(Boolean));
  if (lowered.size === 0) return [];
  return projects.filter((p) => {
    const id = p.id.toLowerCase();
    const slug = (p.slug ?? "").toLowerCase();
    const name = (p.name ?? "").toLowerCase();
    return lowered.has(id) || (slug && lowered.has(slug)) || (name && lowered.has(name));
  });
};

export const formatShortHomePath = (filePath: string, home = homedir()): string => {
  if (!home) return filePath;
  if (filePath === home) return "~";
  if (filePath.startsWith(`${home}/`) || filePath.startsWith(`${home}\\`)) {
    return `~${filePath.slice(home.length)}`;
  }
  return filePath;
};

export class WatchSetupCancelledError extends Error {
  constructor(message = "Cancelled.") {
    super(message);
    this.name = "WatchSetupCancelledError";
  }
}

export interface MenuOption<T> {
  value: T;
  label: string;
  hint?: string;
  disabled?: boolean;
  selected?: boolean;
}


const isInteractiveTerminal = (): boolean =>
  Boolean(
    process.stdin.isTTY &&
      process.stderr.isTTY &&
      typeof process.stdin.setRawMode === "function",
  );

export const parseKeyTokens = (chunk: string): string[] => {
  const tokens: string[] = [];
  let i = 0;
  while (i < chunk.length) {
    if (chunk[i] === "\x1b") {
      if (chunk[i + 1] === "[" || chunk[i + 1] === "O") {
        let j = i + 2;
        while (j < chunk.length && /[0-9;?]/.test(chunk[j])) j += 1;
        if (j < chunk.length) {
          tokens.push(chunk.slice(i, j + 1));
          i = j + 1;
          continue;
        }
      }
      tokens.push("\x1b");
      i += 1;
      continue;
    }
    tokens.push(chunk[i]);
    i += 1;
  }
  return tokens;
};

const renderMenuFrame = (
  lines: string[],
  prevLineCount: number,
  out: NodeJS.WriteStream = process.stderr,
): number => {
  if (prevLineCount > 0) {
    out.write(`\x1b[${prevLineCount}A\r\x1b[J`);
  }
  out.write(`${lines.join("\n")}\n`);
  return lines.length;
};

const clearAndSummarizeMenu = (
  prevLineCount: number,
  summaryLine: string,
  out: NodeJS.WriteStream = process.stderr,
): void => {
  if (prevLineCount > 0) {
    out.write(`\x1b[${prevLineCount}A\r\x1b[J`);
  }
  out.write(`${summaryLine}\n`);
};

const promptSelect = async <T,>(opts: {
  title: string;
  subtitle?: string;
  options: Array<MenuOption<T>>;
  initialValue?: T;
  searchable?: boolean;
  summaryPrefix?: string;
}): Promise<T> => {
  const enabledCount = opts.options.filter((o) => !o.disabled).length;
  if (enabledCount === 0) {
    throw new Error(`No selectable options for "${opts.title}".`);
  }

  let search = "";
  const searchable = Boolean(opts.searchable);
  const maxVisible = 12;

  const getFiltered = (): Array<MenuOption<T>> => {
    const q = search.trim().toLowerCase();
    if (!q) return opts.options;
    return opts.options.filter((o) => {
      const hay = `${o.label} ${o.hint ?? ""} ${String(o.value ?? "")}`.toLowerCase();
      return hay.includes(q);
    });
  };

  const findNextEnabled = (
    list: Array<MenuOption<T>>,
    from: number,
    dir: 1 | -1,
  ): number => {
    if (list.length === 0) return -1;
    for (let step = 0; step < list.length; step += 1) {
      const idx = (from + dir * (step + 1) + list.length) % list.length;
      if (!list[idx].disabled) return idx;
    }
    return -1;
  };

  const firstEnabled = (list: Array<MenuOption<T>>): number =>
    list.findIndex((o) => !o.disabled);

  let cursor = opts.options.findIndex(
    (o) => !o.disabled && opts.initialValue !== undefined && o.value === opts.initialValue,
  );
  if (cursor < 0) cursor = firstEnabled(opts.options);

  return await new Promise<T>((resolvePromise, rejectPromise) => {
    const stdin = process.stdin;
    const out = process.stderr;
    let prevLines = 0;
    const wasRaw = Boolean((stdin as { isRaw?: boolean }).isRaw);

    const render = () => {
      const filtered = getFiltered();
      if (
        filtered.length === 0 ||
        cursor < 0 ||
        cursor >= filtered.length ||
        filtered[cursor]?.disabled
      ) {
        cursor = firstEnabled(filtered);
      }

      const lines: string[] = [];
      lines.push(`${ANSI.bold}${opts.title}${ANSI.reset}`);
      if (opts.subtitle) {
        lines.push(`${ANSI.dim}${opts.subtitle}${ANSI.reset}`);
      }
      if (searchable) {
        const filterDisplay = search
          ? `${ANSI.cyan}${search}${ANSI.reset}`
          : `${ANSI.dim}type to filter…${ANSI.reset}`;
        lines.push(`${ANSI.dim}Filter:${ANSI.reset} ${filterDisplay}`);
      }

      if (filtered.length === 0) {
        lines.push(`  ${ANSI.dim}(no matching options)${ANSI.reset}`);
      } else {
        const half = Math.floor(maxVisible / 2);
        const start = Math.max(
          0,
          Math.min(Math.max(0, cursor - half), Math.max(0, filtered.length - maxVisible)),
        );
        const end = Math.min(filtered.length, start + maxVisible);
        if (start > 0) {
          lines.push(`  ${ANSI.dim}↑ ${start} more${ANSI.reset}`);
        }
        for (let i = start; i < end; i += 1) {
          const item = filtered[i];
          const isActive = i === cursor;
          const hint = item.hint ? `  ${ANSI.dim}${item.hint}${ANSI.reset}` : "";
          if (item.disabled) {
            lines.push(`  ${ANSI.dim}  ${item.label}${hint}${ANSI.reset}`);
          } else if (isActive) {
            lines.push(
              `${ANSI.cyan}❯${ANSI.reset} ${ANSI.bold}${item.label}${ANSI.reset}${hint}`,
            );
          } else {
            lines.push(`  ${item.label}${hint}`);
          }
        }
        if (end < filtered.length) {
          lines.push(`  ${ANSI.dim}↓ ${filtered.length - end} more${ANSI.reset}`);
        }
      }

      const navHint = searchable
        ? "↑/↓ move · type to filter · Enter select · Ctrl+C cancel"
        : "↑/↓ move · Enter select · Ctrl+C cancel";
      lines.push(`${ANSI.dim}${navHint}${ANSI.reset}`);
      prevLines = renderMenuFrame(lines, prevLines, out);
    };

    const cleanup = () => {
      stdin.off("data", onData);
      try {
        stdin.setRawMode(wasRaw);
      } catch {
        // ignore
      }
      stdin.pause();
      out.write(ANSI.showCursor);
    };

    const onData = (buf: Buffer | string) => {
      const tokens = parseKeyTokens(typeof buf === "string" ? buf : buf.toString("utf8"));
      for (const key of tokens) {
        if (key === "\x03") {
          cleanup();
          clearAndSummarizeMenu(prevLines, `${ANSI.dim}Cancelled.${ANSI.reset}`, out);
          rejectPromise(new WatchSetupCancelledError());
          return;
        }
        if (key === "\x1b") {
          if (searchable && search.length > 0) {
            search = "";
            cursor = firstEnabled(getFiltered());
            render();
            continue;
          }
          cleanup();
          clearAndSummarizeMenu(prevLines, `${ANSI.dim}Cancelled.${ANSI.reset}`, out);
          rejectPromise(new WatchSetupCancelledError());
          return;
        }
        if (key === "\r" || key === "\n") {
          const filtered = getFiltered();
          const chosen = cursor >= 0 ? filtered[cursor] : undefined;
          if (!chosen || chosen.disabled) continue;
          cleanup();
          const prefix = opts.summaryPrefix ?? opts.title;
          const hintText = chosen.hint ? ` ${ANSI.dim}(${chosen.hint})${ANSI.reset}` : "";
          clearAndSummarizeMenu(
            prevLines,
            `${ANSI.green}✓${ANSI.reset} ${ANSI.bold}${prefix}:${ANSI.reset} ${chosen.label}${hintText}`,
            out,
          );
          resolvePromise(chosen.value);
          return;
        }
        const filtered = getFiltered();
        if (key === "\x1b[A" || key === "\x1bOA" || key === "\x10" || (!searchable && key === "k")) {
          cursor = findNextEnabled(filtered, cursor < 0 ? 0 : cursor, -1);
          render();
          continue;
        }
        if (key === "\x1b[B" || key === "\x1bOB" || key === "\x0e" || (!searchable && key === "j")) {
          cursor = findNextEnabled(filtered, cursor < 0 ? filtered.length - 1 : cursor, 1);
          render();
          continue;
        }
        if (searchable) {
          if (key === "\x7f" || key === "\b") {
            if (search.length > 0) {
              search = search.slice(0, -1);
              cursor = firstEnabled(getFiltered());
              render();
            }
            continue;
          }
          if (key.length === 1 && key >= " " && key <= "~") {
            search += key;
            cursor = firstEnabled(getFiltered());
            render();
            continue;
          }
        }
      }
    };

    out.write(ANSI.hideCursor);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
    render();
  });
};

const promptMultiSelect = async <T,>(opts: {
  title: string;
  subtitle?: string;
  options: Array<MenuOption<T>>;
  minSelected?: number;
  summaryPrefix?: string;
}): Promise<T[]> => {
  const minSelected = opts.minSelected ?? 1;
  const maxVisible = 12;
  const selected = new Set<number>();
  opts.options.forEach((o, i) => {
    if (!o.disabled && o.selected) selected.add(i);
  });

  const firstEnabled = opts.options.findIndex((o) => !o.disabled);
  if (firstEnabled < 0) return [];
  let cursor = firstEnabled;
  let warning = "";

  const findNextEnabled = (from: number, dir: 1 | -1): number => {
    for (let step = 0; step < opts.options.length; step += 1) {
      const idx = (from + dir * (step + 1) + opts.options.length) % opts.options.length;
      if (!opts.options[idx].disabled) return idx;
    }
    return from;
  };

  return await new Promise<T[]>((resolvePromise, rejectPromise) => {
    const stdin = process.stdin;
    const out = process.stderr;
    let prevLines = 0;
    const wasRaw = Boolean((stdin as { isRaw?: boolean }).isRaw);

    const render = () => {
      const lines: string[] = [];
      lines.push(`${ANSI.bold}${opts.title}${ANSI.reset}`);
      if (opts.subtitle) {
        lines.push(`${ANSI.dim}${opts.subtitle}${ANSI.reset}`);
      }
      const half = Math.floor(maxVisible / 2);
      const start = Math.max(
        0,
        Math.min(
          Math.max(0, cursor - half),
          Math.max(0, opts.options.length - maxVisible),
        ),
      );
      const end = Math.min(opts.options.length, start + maxVisible);
      if (start > 0) {
        lines.push(`  ${ANSI.dim}↑ ${start} more${ANSI.reset}`);
      }
      for (let i = start; i < end; i += 1) {
        const item = opts.options[i];
        const isActive = i === cursor;
        const isChecked = selected.has(i);
        const box = isChecked
          ? `${ANSI.green}[✓]${ANSI.reset}`
          : `${ANSI.dim}[ ]${ANSI.reset}`;
        const hint = item.hint ? `  ${ANSI.dim}${item.hint}${ANSI.reset}` : "";
        if (item.disabled) {
          lines.push(`  ${ANSI.dim}  [ ] ${item.label}${hint}${ANSI.reset}`);
        } else if (isActive) {
          lines.push(
            `${ANSI.cyan}❯${ANSI.reset} ${box} ${ANSI.bold}${item.label}${ANSI.reset}${hint}`,
          );
        } else {
          lines.push(`  ${box} ${item.label}${hint}`);
        }
      }
      if (end < opts.options.length) {
        lines.push(`  ${ANSI.dim}↓ ${opts.options.length - end} more${ANSI.reset}`);
      }
      if (warning) {
        lines.push(`${ANSI.yellow}${warning}${ANSI.reset}`);
      }
      lines.push(
        `${ANSI.dim}↑/↓ move · Space toggle · a toggle all · Enter confirm (${selected.size} selected)${ANSI.reset}`,
      );
      prevLines = renderMenuFrame(lines, prevLines, out);
    };

    const cleanup = () => {
      stdin.off("data", onData);
      try {
        stdin.setRawMode(wasRaw);
      } catch {
        // ignore
      }
      stdin.pause();
      out.write(ANSI.showCursor);
    };

    const onData = (buf: Buffer | string) => {
      const tokens = parseKeyTokens(typeof buf === "string" ? buf : buf.toString("utf8"));
      for (const key of tokens) {
        if (key === "\x03" || key === "\x1b") {
          cleanup();
          clearAndSummarizeMenu(prevLines, `${ANSI.dim}Cancelled.${ANSI.reset}`, out);
          rejectPromise(new WatchSetupCancelledError());
          return;
        }
        if (key === "\x1b[A" || key === "\x1bOA" || key === "k") {
          warning = "";
          cursor = findNextEnabled(cursor, -1);
          render();
          continue;
        }
        if (key === "\x1b[B" || key === "\x1bOB" || key === "j") {
          warning = "";
          cursor = findNextEnabled(cursor, 1);
          render();
          continue;
        }
        if (key === " ") {
          warning = "";
          if (!opts.options[cursor]?.disabled) {
            if (selected.has(cursor)) selected.delete(cursor);
            else selected.add(cursor);
          }
          render();
          continue;
        }
        if (key === "a" || key === "A") {
          warning = "";
          const enabledIndices = opts.options
            .map((o, idx) => (o.disabled ? -1 : idx))
            .filter((idx) => idx >= 0);
          if (selected.size === enabledIndices.length) {
            selected.clear();
          } else {
            for (const idx of enabledIndices) selected.add(idx);
          }
          render();
          continue;
        }
        if (key === "\r" || key === "\n") {
          if (selected.size < minSelected) {
            warning = `Select at least ${minSelected} item${minSelected === 1 ? "" : "s"} (press Space to toggle).`;
            render();
            continue;
          }
          cleanup();
          const chosenOptions = opts.options.filter((_, idx) => selected.has(idx));
          const prefix = opts.summaryPrefix ?? opts.title;
          const summaryLabels = chosenOptions.map((o) => o.label).join(", ");
          clearAndSummarizeMenu(
            prevLines,
            `${ANSI.green}✓${ANSI.reset} ${ANSI.bold}${prefix}:${ANSI.reset} ${summaryLabels}`,
            out,
          );
          resolvePromise(chosenOptions.map((o) => o.value));
          return;
        }
      }
    };

    out.write(ANSI.hideCursor);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
    render();
  });
};

const promptText = async (opts: {
  title: string;
  placeholder?: string;
  initialValue?: string;
}): Promise<string> => {
  let value = opts.initialValue ?? "";
  return await new Promise<string>((resolvePromise, rejectPromise) => {
    const stdin = process.stdin;
    const out = process.stderr;
    let prevLines = 0;
    const wasRaw = Boolean((stdin as { isRaw?: boolean }).isRaw);

    const render = () => {
      const display = value
        ? value
        : `${ANSI.dim}${opts.placeholder ?? ""}${ANSI.reset}`;
      const lines = [
        `${ANSI.bold}${opts.title}${ANSI.reset}`,
        `${ANSI.cyan}›${ANSI.reset} ${display}`,
        `${ANSI.dim}Enter confirm · Esc/Ctrl+C cancel${ANSI.reset}`,
      ];
      prevLines = renderMenuFrame(lines, prevLines, out);
    };

    const cleanup = () => {
      stdin.off("data", onData);
      try {
        stdin.setRawMode(wasRaw);
      } catch {
        // ignore
      }
      stdin.pause();
    };

    const onData = (buf: Buffer | string) => {
      const tokens = parseKeyTokens(typeof buf === "string" ? buf : buf.toString("utf8"));
      for (const key of tokens) {
        if (key === "\x03" || key === "\x1b") {
          cleanup();
          clearAndSummarizeMenu(prevLines, `${ANSI.dim}Cancelled.${ANSI.reset}`, out);
          rejectPromise(new WatchSetupCancelledError());
          return;
        }
        if (key === "\r" || key === "\n") {
          const trimmed = value.trim();
          cleanup();
          clearAndSummarizeMenu(
            prevLines,
            `${ANSI.green}✓${ANSI.reset} ${ANSI.bold}${opts.title}:${ANSI.reset} ${trimmed || "(harness default)"}`,
            out,
          );
          resolvePromise(trimmed);
          return;
        }
        if (key === "\x7f" || key === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            render();
          }
          continue;
        }
        if (key.length === 1 && key >= " " && key <= "~") {
          value += key;
          render();
        }
      }
    };

    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
    render();
  });
};

const persistWatchPreferences = (patch: {
  lastHarness?: SupportedHarness;
  lastModelForHarness?: { harness: SupportedHarness; model: string };
  lastAgentNameForHarness?: { key: string; name: string };
  lastProjectScope?: "all" | "selected";
  lastProjectIds?: string[];
}): void => {
  try {
    const existing = loadConfig();
    if (!existing.url || !existing.token) return;
    const nextModels = { ...(existing.lastModels ?? {}) };
    if (patch.lastModelForHarness) {
      nextModels[patch.lastModelForHarness.harness] = patch.lastModelForHarness.model;
    }
    const nextAgentNames = { ...(existing.lastAgentNames ?? {}) };
    if (patch.lastAgentNameForHarness) {
      nextAgentNames[patch.lastAgentNameForHarness.key] =
        patch.lastAgentNameForHarness.name;
    }
    saveConfig({
      url: existing.url,
      token: existing.token,
      ...(existing.defaultProjectId ? { defaultProjectId: existing.defaultProjectId } : {}),
      lastHarness: patch.lastHarness ?? existing.lastHarness,
      ...(Object.keys(nextModels).length > 0 ? { lastModels: nextModels } : {}),
      ...(Object.keys(nextAgentNames).length > 0
        ? { lastAgentNames: nextAgentNames }
        : {}),
      lastProjectScope: patch.lastProjectScope ?? existing.lastProjectScope,
      ...(patch.lastProjectIds !== undefined
        ? { lastProjectIds: patch.lastProjectIds }
        : existing.lastProjectIds
          ? { lastProjectIds: existing.lastProjectIds }
          : {}),
    });
  } catch {
    // non-fatal if config dir is read-only
  }
};

const pickHarnessInteractively = async (
  initialHarness?: SupportedHarness | null,
): Promise<{ harness: SupportedHarness; bin: string }> => {
  const detected = HARNESS_ORDER.map((h) => ({
    harness: h,
    bin: findExecutable(h),
  }));
  const installed = detected.filter((d) => d.bin !== null);
  if (installed.length === 0) {
    throw new Error(
      `No supported agent CLI found (checked PATH and common install locations for: ${HARNESS_ORDER.join(", ")}). Install one of them (e.g. agy, claude, codex, gemini, opencode, or t3) or pass --cmd "<command>".`,
    );
  }
  const missing = detected.filter((d) => d.bin === null);
  const harnessOptions: Array<MenuOption<SupportedHarness>> = [
    ...installed.map((d) => ({
      value: d.harness,
      label: d.harness,
      hint: formatShortHomePath(d.bin!),
    })),
    ...missing.map((d) => ({
      value: d.harness,
      label: d.harness,
      hint: "not installed",
      disabled: true,
    })),
  ];
  const defaultHarness =
    initialHarness && installed.some((d) => d.harness === initialHarness)
      ? initialHarness
      : installed[0].harness;
  const chosenHarness = await promptSelect({
    title: "Choose agent harness",
    summaryPrefix: "Harness",
    options: harnessOptions,
    initialValue: defaultHarness,
  });
  const bin =
    installed.find((d) => d.harness === chosenHarness)?.bin ??
    findExecutable(chosenHarness);
  if (!bin) {
    throw new Error(
      `Selected harness "${chosenHarness}" was not found (checked PATH and common install locations).`,
    );
  }
  return { harness: chosenHarness, bin };
};

const pickModelInteractively = async (
  harness: SupportedHarness,
  initialModel?: string,
): Promise<string | undefined> => {
  let cachedLiveModels: ModelMenuEntry[] | null = null;
  if (MODEL_LIST_HARNESSES.has(harness)) {
    process.stderr.write(`${ANSI.dim}Loading ${harness} models…${ANSI.reset}`);
    cachedLiveModels = await listAvailableModelEntries(harness);
    process.stderr.write("\r\x1b[K");
  }
  const modelChoices = buildModelMenuChoices(harness, cachedLiveModels, initialModel);
  const chosen = await promptSelect({
    title: `Choose model for ${harness}`,
    summaryPrefix: "Model",
    options: modelChoices,
    initialValue:
      initialModel !== undefined && modelChoices.some((c) => c.value === initialModel)
        ? initialModel
        : MODEL_CHOICE_DEFAULT,
    searchable: modelChoices.length > 6,
  });
  if (chosen === MODEL_CHOICE_CUSTOM) {
    const typed = await promptText({
      title: `Custom model ID for ${harness}`,
      placeholder: "e.g. claude-opus-4-6 or leave blank for default",
      initialValue:
        initialModel && initialModel !== MODEL_CHOICE_CUSTOM ? initialModel : "",
    });
    if (typed && cachedLiveModels) {
      const modelError = validateWatchModel(
        harness,
        typed,
        cachedLiveModels.map((m) => m.id),
      );
      if (modelError) {
        throw new Error(modelError);
      }
    }
    return typed || undefined;
  }
  return chosen || undefined;
};

const runWatchLoop = async (
  conn: { url: string; token: string; projectId: string; agentName?: string },
  flags: Record<string, string | boolean>,
): Promise<void> => {
  const skipStartupPrompts = process.env.DECLARE_WATCH_SKIP_PROMPTS === "1";
  if (skipStartupPrompts) {
    delete process.env.DECLARE_WATCH_SKIP_PROMPTS;
  }
  const rawPollSeconds = strFlag(flags, "poll-seconds", "debounce");
  const parsedPollSeconds = rawPollSeconds !== undefined ? Number(rawPollSeconds) : NaN;
  const pollIntervalMs =
    Number.isFinite(parsedPollSeconds) && parsedPollSeconds >= 1
      ? Math.round(parsedPollSeconds * 1000)
      : DEFAULT_POLL_INTERVAL_MS;
  const cwd = resolve(strFlag(flags, "cwd") || process.cwd());
  const worktree = strFlag(flags, "worktree");
  const customCmd = strFlag(flags, "cmd");
  const interactive = isInteractiveTerminal() && !boolFlag(flags, "non-interactive");
  const savedConfig = loadConfig();

  // Check if the configured token is already scoped to a single project/agent and grab user email for smart default agent naming
  let authEmail: string | null = null;
  let boundTokenProjectId: string | null = null;
  let boundTokenAgentHandle: string | null = null;
  try {
    const authRes = (await apiCall(conn, "/api/auth/me")) as {
      email?: string | null;
      tokenProjectId?: string | null;
      tokenAgentHandle?: string | null;
    };
    if (typeof authRes?.email === "string" && authRes.email.trim()) {
      authEmail = authRes.email.trim();
    }
    if (typeof authRes?.tokenProjectId === "string" && authRes.tokenProjectId.trim()) {
      boundTokenProjectId = authRes.tokenProjectId.trim();
    }
    if (typeof authRes?.tokenAgentHandle === "string" && authRes.tokenAgentHandle.trim()) {
      boundTokenAgentHandle = authRes.tokenAgentHandle.trim();
    }
  } catch {
    // Non-fatal: proceed assuming standard account-level token
  }

  // 1. Resolve harness (prompt interactively on every `dcl watch` unless explicitly provided)
  const requestedHarness = strFlag(flags, "harness") || process.env.DECLARE_HARNESS;
  let harness: SupportedHarness | null = null;
  let resolvedHarnessBin: string | null = null;

  if (!customCmd) {
    if (requestedHarness || !interactive || skipStartupPrompts) {
      harness = detectHarness(requestedHarness);
      if (!harness) {
        throw new Error(
          `No supported agent CLI found (checked PATH and common install locations for: ${HARNESS_ORDER.join(", ")}). Install one of them (e.g. agy, claude, codex, gemini, opencode, or t3) or pass --cmd "<command>".`,
        );
      }
      resolvedHarnessBin = findExecutable(harness);
      if (!resolvedHarnessBin) {
        throw new Error(
          `Selected harness "${harness}" was not found (checked PATH and common install locations). Install "${harness}" or pass --harness auto / --cmd "<command>".`,
        );
      }
    } else {
      const picked = await pickHarnessInteractively(savedConfig.lastHarness);
      harness = picked.harness;
      resolvedHarnessBin = picked.bin;
    }
  }

  // 2. Resolve model (prompt interactively unless explicitly passed or harness doesn't support models)
  const explicitModel = strFlag(flags, "model") || process.env.DECLARE_MODEL;
  let model: string | undefined = explicitModel;

  if (harness && explicitModel) {
    const cachedLiveModels = await listAvailableModelEntries(harness);
    if (cachedLiveModels) {
      const modelError = validateWatchModel(
        harness,
        explicitModel,
        cachedLiveModels.map((m) => m.id),
      );
      if (modelError) {
        throw new Error(modelError);
      }
    }
  } else if (
    harness &&
    !customCmd &&
    interactive &&
    !skipStartupPrompts &&
    HARNESS_SUPPORTS_MODEL.has(harness)
  ) {
    model = await pickModelInteractively(harness, savedConfig.lastModels?.[harness]);
  }

  // 3. Resolve project scope (all admin projects vs specific projects)
  const explicitProjectId = (
    boundTokenProjectId ||
    strFlag(flags, "project", "p") ||
    process.env.DECLARE_PROJECT ||
    ""
  ).trim();
  const explicitProjectList = parseExplicitProjectFilter(strFlag(flags, "projects"));
  const forceAllProjects = !boundTokenProjectId && boolFlag(flags, "all");
  let selectedProjectIds: Set<string> | null = null;
  let prefProjectScope: "all" | "selected" | undefined;
  let prefProjectIds: string[] | undefined;
  let preflightWatchableProjectIds: string[] = [];

  if (explicitProjectList.length > 0 && !forceAllProjects && !explicitProjectId) {
    const res = (await apiCall(conn, "/api/projects")) as {
      projects?: WatchProjectSummary[];
    };
    const watchable = filterWatchableAdminProjects(res.projects ?? []);
    const matched = matchSelectedProjects(watchable, explicitProjectList);
    if (matched.length === 0) {
      throw new Error(
        `No active admin projects matched --projects "${explicitProjectList.join(",")}".`,
      );
    }
    selectedProjectIds = new Set(matched.map((p) => p.id));
    preflightWatchableProjectIds = matched.map((p) => p.id);
  } else if (!explicitProjectId && !forceAllProjects && interactive) {
    let fetchedProjects: WatchProjectSummary[] = [];
    try {
      const res = (await apiCall(conn, "/api/projects")) as {
        projects?: WatchProjectSummary[];
      };
      fetchedProjects = res.projects ?? [];
    } catch {
      // Fall back to watching all active admin projects if preflight listing fails
    }
    const watchable = filterWatchableAdminProjects(fetchedProjects);
    preflightWatchableProjectIds = watchable.map((p) => p.id);
    const memberOnlyCount = fetchedProjects.filter(
      (p) => (p.status ?? "active") === "active" && p.viewerRole === "member",
    ).length;

    if (watchable.length === 0 && memberOnlyCount > 0) {
      process.stderr.write(
        `[dcl watch] note: skipping ${memberOnlyCount} collaborator project${memberOnlyCount === 1 ? "" : "s"}.\n`,
      );
    }

    if (watchable.length > 0) {
      const scopeChoice = await promptSelect<"all" | "selected">({
        title: "Connect this agent to which projects?",
        subtitle:
          memberOnlyCount > 0
            ? `Showing ${watchable.length} active admin project${watchable.length === 1 ? "" : "s"} (${memberOnlyCount} collaborator excluded).`
            : undefined,
        summaryPrefix: "Projects",
        options: [
          {
            value: "all",
            label: `All my projects (${watchable.length} active)`,
            hint: "also auto-enrolls new projects you create",
          },
          {
            value: "selected",
            label: "Select specific projects…",
            hint: "choose which projects this machine watches",
          },
        ],
        initialValue: savedConfig.lastProjectScope ?? "all",
      });
      prefProjectScope = scopeChoice;

      if (scopeChoice === "selected") {
        const savedSet = new Set(savedConfig.lastProjectIds ?? []);
        const hasValidSaved = watchable.some((p) => savedSet.has(p.id));
        const pickedIds = await promptMultiSelect<string>({
          title: "Select projects to watch",
          summaryPrefix: "Selected projects",
          options: watchable.map((p) => {
            const label = p.name || p.slug || p.id;
            const hint = p.slug && p.slug !== label ? p.slug : undefined;
            return {
              value: p.id,
              label,
              ...(hint ? { hint } : {}),
              selected: hasValidSaved ? savedSet.has(p.id) : true,
            };
          }),
          minSelected: 1,
        });
        selectedProjectIds = new Set(pickedIds);
        prefProjectIds = pickedIds;
        preflightWatchableProjectIds = pickedIds;
      }
    }
  } else if (explicitProjectId) {
    preflightWatchableProjectIds = [explicitProjectId];
  }

  // 4. Resolve which project agent identity this harness connects as
  const harnessKey = customCmd ? "custom" : String(harness ?? "agent");
  const defaultIdentity = buildDefaultAgentIdentity({
    email: authEmail,
    harness,
    customCmd,
  });
  const explicitNameFlag =
    strFlag(flags, "name") || process.env.DECLARE_AGENT_NAME;
  const explicitHandleFlag =
    strFlag(flags, "handle", "as", "agent", "agent-name") ||
    process.env.DECLARE_AGENT;
  const savedAgentName = savedConfig.lastAgentNames?.[harnessKey];

  let agentDisplayName: string | undefined = explicitNameFlag?.trim() || undefined;
  let agentHandle = boundTokenAgentHandle
    ? sanitizeCliAgentHandle(boundTokenAgentHandle)
    : resolveDefaultAgentHandle({
        explicitHandle: explicitHandleFlag,
        explicitName: explicitNameFlag ?? savedAgentName,
        email: authEmail,
        harness,
        customCmd,
      });

  if (
    !boundTokenAgentHandle &&
    !explicitNameFlag &&
    !explicitHandleFlag &&
    interactive
  ) {
    const inspectProjectIds = preflightWatchableProjectIds.slice(0, 25);
    let existingAgentOptions: WatchAgentOption[] = [];
    if (inspectProjectIds.length > 0) {
      const settled = await Promise.allSettled(
        inspectProjectIds.map(async (pid) => {
          const res = (await apiCall(
            conn,
            `/api/projects/${encodeURIComponent(pid)}/members/agents`,
          )) as {
            agents?: Array<{ handle: string; displayName?: string | null }>;
          };
          return Array.isArray(res.agents) ? res.agents : [];
        }),
      );
      const lists = settled
        .filter(
          (
            r,
          ): r is PromiseFulfilledResult<
            Array<{ handle: string; displayName?: string | null }>
          > => r.status === "fulfilled",
        )
        .map((r) => r.value);
      existingAgentOptions = buildWatchAgentSelectionOptions(lists);
    }

    if (existingAgentOptions.length > 0) {
      const NEW_AGENT_CHOICE = "__declare_new_agent__";
      const totalChecked = inspectProjectIds.length;
      const savedNormalized = savedAgentName
        ? sanitizeCliAgentHandle(savedAgentName)
        : "";
      const initialChoice =
        existingAgentOptions.find(
          (a) =>
            a.handle === savedNormalized ||
            a.displayName.toLowerCase() ===
              (savedAgentName ?? "").trim().toLowerCase(),
        )?.handle ??
        existingAgentOptions.find((a) => a.handle === "claire")?.handle ??
        existingAgentOptions[0].handle;

      const chosen = await promptSelect<string>({
        title: "Connect to which agent?",
        summaryPrefix: "Agent",
        options: [
          ...existingAgentOptions.map((a) => ({
            value: a.handle,
            label:
              a.displayName.toLowerCase() === a.handle
                ? `@${a.handle}`
                : `${a.displayName} (@${a.handle})`,
            ...(totalChecked > 1
              ? {
                  hint:
                    a.projectCount === totalChecked
                      ? `all ${totalChecked} projects`
                      : `${a.projectCount}/${totalChecked} projects`,
                }
              : {}),
          })),
          {
            value: NEW_AGENT_CHOICE,
            label: "+ Create new agent…",
            hint: "create a new agent identity on watched projects",
          },
        ],
        initialValue: initialChoice,
      });

      if (chosen === NEW_AGENT_CHOICE) {
        const typedName = await promptText({
          title: "New agent display name",
          placeholder: "e.g. Bob from marketing",
          initialValue: "",
        });
        const cleanName = typedName.trim() || defaultIdentity.displayName;
        const derivedHandle = sanitizeCliAgentHandle(cleanName);
        const typedHandle = await promptText({
          title: "New agent handle",
          placeholder: derivedHandle,
          initialValue: derivedHandle,
        });
        agentHandle = sanitizeCliAgentHandle(typedHandle || derivedHandle);
        agentDisplayName = cleanName;
      } else {
        agentHandle = chosen;
        // Leave displayName undefined when connecting to an existing agent so each project's stored display name is preserved
        agentDisplayName = undefined;
      }
    } else {
      const typedName = await promptText({
        title: "Agent name",
        placeholder: defaultIdentity.displayName,
        initialValue: savedAgentName?.trim() || defaultIdentity.displayName,
      });
      agentDisplayName = typedName || defaultIdentity.displayName;
      agentHandle = resolveDefaultAgentHandle({
        explicitName: agentDisplayName,
        email: authEmail,
        harness,
        customCmd,
      });
    }
  }

  if (interactive) {
    persistWatchPreferences({
      ...(!customCmd && harness ? { lastHarness: harness } : {}),
      ...(!customCmd && harness && HARNESS_SUPPORTS_MODEL.has(harness)
        ? { lastModelForHarness: { harness, model: model ?? "" } }
        : {}),
      ...(!boundTokenAgentHandle
        ? {
            lastAgentNameForHarness: {
              key: harnessKey,
              name: agentDisplayName ?? agentHandle,
            },
          }
        : {}),
      ...(prefProjectScope ? { lastProjectScope: prefProjectScope } : {}),
      ...(prefProjectIds ? { lastProjectIds: prefProjectIds } : {}),
    });
  }

  const explicitThreadId = strFlag(flags, "thread");
  const resetThread = boolFlag(flags, "new-thread");
  const inlineSkill = boolFlag(flags, "inline-skill");
  const effort = strFlag(flags, "effort") || process.env.DECLARE_EFFORT;
  const rawMaxContext =
    strFlag(flags, "max-context") ?? process.env.DECLARE_MAX_CONTEXT;
  const parsedMaxContext =
    rawMaxContext !== undefined ? Number(rawMaxContext) : DEFAULT_MAX_CONTEXT_TOKENS;
  const maxContextTokens =
    Number.isFinite(parsedMaxContext) && parsedMaxContext >= 0
      ? Math.floor(parsedMaxContext)
      : DEFAULT_MAX_CONTEXT_TOKENS;
  const rawMaxIdle =
    strFlag(flags, "max-idle-minutes") ?? process.env.DECLARE_MAX_IDLE_MINUTES;
  const parsedMaxIdle =
    rawMaxIdle !== undefined ? Number(rawMaxIdle) : DEFAULT_MAX_IDLE_MINUTES;
  const maxIdleMinutes =
    Number.isFinite(parsedMaxIdle) && parsedMaxIdle >= 0
      ? parsedMaxIdle
      : DEFAULT_MAX_IDLE_MINUTES;
  const rawMaxTurns =
    strFlag(flags, "max-turns") ?? process.env.DECLARE_MAX_TURNS;
  const parsedMaxTurns =
    rawMaxTurns !== undefined ? Number(rawMaxTurns) : DEFAULT_MAX_TURNS;
  const maxTurns =
    Number.isFinite(parsedMaxTurns) && parsedMaxTurns >= 0
      ? Math.floor(parsedMaxTurns)
      : DEFAULT_MAX_TURNS;
  const { concurrency: maxConcurrent, source: concurrencySource } =
    resolveWatchConcurrency({
      flagValue: strFlag(flags, "concurrency", "max-parallel"),
      envValue: process.env.DECLARE_CONCURRENCY,
    });
  const { bytes: maxTurnRamBytes, source: maxTurnRamSource } =
    resolveMaxTurnRamBytes({
      flagValue: strFlag(flags, "max-turn-ram"),
      envValue: process.env.DECLARE_MAX_TURN_RAM,
    });
  const systemdMemorySupport =
    maxTurnRamBytes > 0 ? probeSystemdMemoryLimitSupport() : null;
  const rawStallTimeout =
    strFlag(flags, "stall-timeout") ?? process.env.DECLARE_STALL_TIMEOUT;
  const parsedStallTimeout =
    rawStallTimeout !== undefined
      ? Number(rawStallTimeout)
      : DEFAULT_STALL_TIMEOUT_MINUTES;
  const stallTimeoutMs =
    Number.isFinite(parsedStallTimeout) && parsedStallTimeout >= 0
      ? Math.round(parsedStallTimeout * 60_000)
      : DEFAULT_STALL_TIMEOUT_MINUTES * 60_000;
  const rawTurnTimeout =
    strFlag(flags, "turn-timeout") ?? process.env.DECLARE_TURN_TIMEOUT;
  const fallbackModels = (
    strFlag(flags, "fallback-models") ??
    process.env.DECLARE_FALLBACK_MODELS ??
    ""
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const WATCH_KNOWN_FLAGS = [
    "url",
    "token",
    "project",
    "project-id",
    "p",
    "projects",
    "all",
    "name",
    "handle",
    "as",
    "agent",
    "agent-name",
    "harness",
    "model",
    "fallback-models",
    "effort",
    "cwd",
    "worktree",
    "cmd",
    "poll-seconds",
    "debounce",
    "non-interactive",
    "thread",
    "new-thread",
    "inline-skill",
    "max-context",
    "max-idle-minutes",
    "max-turns",
    "concurrency",
    "max-parallel",
    "max-turn-ram",
    "stall-timeout",
    "turn-timeout",
    "no-status",
    "no-skill-sync",
    "help",
  ];
  const unknownWatchFlags = findUnknownFlags(flags, WATCH_KNOWN_FLAGS);
  const unsupportedHarnessWarnings = collectUnsupportedHarnessFlagWarnings({
    harness,
    effort,
    worktree,
    model,
    fallbackModels,
    explicitStallTimeout: strFlag(flags, "stall-timeout") !== undefined,
    isCustomCmd: Boolean(customCmd),
  });
  const showLiveStatus = interactive && !boolFlag(flags, "no-status");
  const noSkillSync =
    boolFlag(flags, "no-skill-sync") || process.env.DECLARE_NO_SKILL_SYNC === "1";
  const installedSkillPath = getInstalledSkillPath();
  const claudeSkillPath = getInstalledClaudeSkillPath();
  const skillSyncState: SkillSyncState = {
    lastCheckedAt: 0,
    etag: null,
    revision: 0,
  };
  let displayRef: WatchStatusDisplay | null = null;
  const log = (line: string) => {
    if (displayRef) {
      displayRef.log(line);
    } else {
      const clean = line.endsWith("\n") ? line.slice(0, -1) : line;
      process.stderr.write(`${clean}\n`);
    }
  };
  const syncSkill = async (force = false) => {
    if (noSkillSync) return;
    const res = await syncSkillFromServer({
      baseUrl: conn.url,
      targetPath: installedSkillPath,
      mirrorPaths: [claudeSkillPath],
      state: skillSyncState,
      force,
    });
    if (res.updated) {
      log(`[dcl watch] synced updated declare skill -> ${installedSkillPath}`);
    }
  };
  await syncSkill(true);
  for (const uf of unknownWatchFlags) {
    log(`[dcl watch] warning: unknown flag --${uf} (ignored)`);
  }
  for (const hw of unsupportedHarnessWarnings) {
    log(`[dcl watch] warning: ${hw}`);
  }
  const stateMap = loadWatchState();

  const rootController = new AbortController();
  const activeTurnPromises = new Set<Promise<void>>();
  const activeWatchers = new Map<
    string,
    { label: string; controller: AbortController; promise: Promise<void> }
  >();
  let pendingRestartArgs: string[] | null = null;
  let shuttingDown = false;
  const onStop = () => {
    if (shuttingDown) {
      displayRef?.stop();
      process.stderr.write("\n[dcl watch] force quitting.\n");
      process.exit(130);
    }
    shuttingDown = true;
    displayRef?.stop();
    const hasRunningTurns = activeTurnPromises.size > 0;
    process.stderr.write(
      hasRunningTurns
        ? "\n[dcl watch] stopping (waiting up to 3s for active turn to release claim; press Ctrl+C again to force quit)...\n"
        : "\n[dcl watch] stopping...\n",
    );
    rootController.abort();
    const forceExit = setTimeout(
      () => process.exit(0),
      hasRunningTurns ? 4_000 : 1_500,
    );
    forceExit.unref();
    const waitForTurns = hasRunningTurns
      ? Promise.race([
          Promise.allSettled(Array.from(activeTurnPromises)),
          new Promise<void>((res) => setTimeout(res, 3_000)),
        ])
      : Promise.resolve();
    void waitForTurns.finally(() => {
      clearTimeout(forceExit);
      process.exit(0);
    });
  };
  process.on("SIGINT", onStop);
  process.on("SIGTERM", onStop);

  const initialTarget: WatchRuntimeTarget = {
    harness,
    resolvedHarnessBin,
    model,
  };
  const harnessDisplay = formatWatchHarnessDisplay(initialTarget, customCmd);
  const shortHarnessLabel = formatWatchShortHarnessLabel(
    agentHandle,
    initialTarget,
    customCmd,
  );
  const scheduler = new WatchTurnScheduler({
    maxConcurrent,
    onChange: () => displayRef?.onSchedulerChange(),
    getMemoryPercent: sampleMemoryPercent,
  });
  const syncProviderMetadata = (nextHarness: SupportedHarness) => {
    if (boundTokenProjectId) return;
    const projectIds =
      explicitProjectId && !forceAllProjects
        ? [explicitProjectId]
        : Array.from(activeWatchers.keys());
    for (const pid of projectIds) {
      void apiCall(
        conn,
        `/api/projects/${encodeURIComponent(pid)}/members/agents/${encodeURIComponent(agentHandle)}`,
        {
          method: "PATCH",
          body: { provider: nextHarness },
        },
      ).catch(() => {});
    }
  };
  const coordinator = new WatchTransitionCoordinator({
    scheduler,
    activeTurnPromises,
    initial: initialTarget,
    customCmd,
    log,
    onPendingChange: (pending) => {
      displayRef?.setPendingTransition(pending);
    },
    onApplyConfig: (next, prev) => {
      displayRef?.setHarnessLabel(
        formatWatchShortHarnessLabel(agentHandle, next, customCmd),
      );
      if (interactive && !customCmd && next.harness) {
        persistWatchPreferences({
          lastHarness: next.harness,
          ...(HARNESS_SUPPORTS_MODEL.has(next.harness)
            ? { lastModelForHarness: { harness: next.harness, model: next.model ?? "" } }
            : {}),
        });
      }
      if (!customCmd && next.harness && next.harness !== prev.harness) {
        syncProviderMetadata(next.harness);
      }
    },
    onReadyToRestart: (current) => {
      pendingRestartArgs = buildWatchRestartArgs({
        harness: current.harness,
        model: current.model,
        customCmd,
        explicitProjectId:
          explicitProjectId && !forceAllProjects ? explicitProjectId : undefined,
        forceAllProjects,
        selectedProjectIds: selectedProjectIds
          ? Array.from(selectedProjectIds)
          : null,
        agentHandle,
        agentDisplayName,
        concurrency: scheduler.getMaxConcurrent(),
        effort,
        fallbackModels,
        cwd: strFlag(flags, "cwd") ? cwd : undefined,
        worktree,
        pollSeconds: strFlag(flags, "poll-seconds", "debounce"),
        stallTimeout: strFlag(flags, "stall-timeout"),
        turnTimeout: strFlag(flags, "turn-timeout"),
        maxTurnRam: strFlag(flags, "max-turn-ram"),
        maxContext: strFlag(flags, "max-context"),
        maxIdleMinutes: strFlag(flags, "max-idle-minutes"),
        maxTurns: strFlag(flags, "max-turns"),
        explicitThreadId,
        inlineSkill,
        noStatus: boolFlag(flags, "no-status"),
        noSkillSync: boolFlag(flags, "no-skill-sync"),
        nonInteractive: boolFlag(flags, "non-interactive"),
        urlFlag: strFlag(flags, "url"),
        tokenFlag: strFlag(flags, "token"),
      });
      rootController.abort();
    },
  });

  const onSigUsr2 = () => {
    void coordinator.requestRestart();
  };
  if (process.platform !== "win32") {
    process.on("SIGUSR2", onSigUsr2);
  }

  let switchPromptOpen = false;
  const triggerSwitchHarness = () => {
    if (switchPromptOpen) return;
    if (customCmd) {
      log("[dcl watch] harness switching is unavailable when running with --cmd");
      return;
    }
    if (coordinator.isRestarting() || coordinator.getPending()?.kind === "restart") {
      log("[dcl watch] restart is already pending (press Esc to cancel restart first)");
      return;
    }
    switchPromptOpen = true;
    void (async () => {
      try {
        const cur = coordinator.getConfig();
        const picked = await display.runInteractivePrompt(async () => {
          const nextHarness = await pickHarnessInteractively(cur.harness);
          let nextModel: string | undefined;
          if (HARNESS_SUPPORTS_MODEL.has(nextHarness.harness)) {
            const initialModel =
              nextHarness.harness === cur.harness
                ? cur.model
                : loadConfig().lastModels?.[nextHarness.harness];
            nextModel = await pickModelInteractively(
              nextHarness.harness,
              initialModel,
            );
          }
          return {
            harness: nextHarness.harness,
            resolvedHarnessBin: nextHarness.bin,
            model: nextModel,
          };
        });
        await coordinator.requestSwitch(picked);
      } catch (err) {
        if (!(err instanceof WatchSetupCancelledError)) {
          log(
            `[dcl watch] switch cancelled: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      } finally {
        switchPromptOpen = false;
      }
    })();
  };

  const triggerSwitchModel = () => {
    if (switchPromptOpen) return;
    if (customCmd) {
      log("[dcl watch] model switching is unavailable when running with --cmd");
      return;
    }
    if (coordinator.isRestarting() || coordinator.getPending()?.kind === "restart") {
      log("[dcl watch] restart is already pending (press Esc to cancel restart first)");
      return;
    }
    const cur = coordinator.getConfig();
    if (!cur.harness || !HARNESS_SUPPORTS_MODEL.has(cur.harness)) {
      log(
        `[dcl watch] ${cur.harness ?? "current harness"} does not support model selection (press h to switch harness)`,
      );
      return;
    }
    switchPromptOpen = true;
    void (async () => {
      try {
        const nextModel = await display.runInteractivePrompt(async () =>
          pickModelInteractively(cur.harness!, cur.model),
        );
        await coordinator.requestSwitch({
          harness: cur.harness,
          resolvedHarnessBin: cur.resolvedHarnessBin,
          model: nextModel,
        });
      } catch (err) {
        if (!(err instanceof WatchSetupCancelledError)) {
          log(
            `[dcl watch] switch cancelled: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      } finally {
        switchPromptOpen = false;
      }
    })();
  };

  const ramCapSuffix =
    maxTurnRamBytes > 0 && systemdMemorySupport
      ? `, turn RAM cap: ${formatByteSize(maxTurnRamBytes)} (cgroup)`
      : maxTurnRamSource === "disabled"
        ? ", turn RAM cap: off"
        : "";
  const display = new WatchStatusDisplay({
    scheduler,
    harnessLabel: shortHarnessLabel,
    interactive: showLiveStatus,
    allowHarnessSwitch: !customCmd,
    getWatchedCount: () =>
      explicitProjectId && !forceAllProjects ? 1 : activeWatchers.size,
    stallWarnMs: DEFAULT_STALL_WARN_MS,
    onStop,
    onSwitchHarness: triggerSwitchHarness,
    onSwitchModel: triggerSwitchModel,
    onRestart: () => {
      void coordinator.requestRestart();
    },
    onCancelTransition: () => {
      coordinator.cancelPending();
    },
  });
  displayRef = display;

  const finishAndMaybeRestart = async () => {
    if (activeWatchers.size > 0) {
      await Promise.race([
        Promise.allSettled(
          Array.from(activeWatchers.values(), (entry) => entry.promise),
        ),
        new Promise<void>((res) => setTimeout(res, 3_000)),
      ]);
    }
    display.stop();
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
    if (process.platform !== "win32") {
      process.off("SIGUSR2", onSigUsr2);
    }
    if (pendingRestartArgs && !shuttingDown) {
      const scriptPath = resolve(
        process.argv[1] || fileURLToPath(import.meta.url),
      );
      if (!noSkillSync) {
        const cliSync = await syncInstalledCliFromServer({
          baseUrl: conn.url,
          scriptPath,
        });
        if (cliSync.updated) {
          process.stderr.write(
            `[dcl watch] updated CLI from ${conn.url}/cli/dcl.ts\n`,
          );
        }
      }
      await performWatchRestart({
        execPath: process.execPath,
        scriptPath,
        watchArgs: pendingRestartArgs,
      });
    }
  };

  if (explicitProjectId && !forceAllProjects) {
    display.start();
    try {
      log(
        `[dcl watch] connecting @${agentHandle} to ${conn.url} (harness: ${harnessDisplay}${ramCapSuffix})`,
      );
      await watchSingleProject({
        conn,
        projectId: explicitProjectId,
        projectLabel: explicitProjectId,
        agentHandle,
        agentDisplayName,
        boundTokenProjectId,
        boundTokenAgentHandle,
        getRuntimeConfig: () => coordinator.getConfig(),
        waitForConfigChange: (rev, sig) => coordinator.waitForConfigChange(rev, sig),
        customCmd,
        cwd,
        worktree,
        fallbackModels,
        effort,
        maxContextTokens,
        maxIdleMinutes,
        maxTurns,
        pollIntervalMs,
        stallTimeoutMs,
        rawTurnTimeout,
        maxTurnRamBytes,
        explicitThreadId,
        resetThread,
        inlineSkill,
        syncSkill,
        skillSyncState,
        stateMap,
        signal: rootController.signal,
        activeTurnPromises,
        scheduler,
        log,
      });
    } finally {
      await finishAndMaybeRestart();
    }
    return;
  }

  const scopeLabel = selectedProjectIds
    ? `${selectedProjectIds.size} selected ${selectedProjectIds.size === 1 ? "project" : "projects"}`
    : "all active admin projects";
  const concurrencyNote =
    concurrencySource === "auto"
      ? `${maxConcurrent} auto`
      : String(maxConcurrent);
  display.start();
  log(
    `[dcl watch] watching ${scopeLabel} as @${agentHandle} at ${conn.url} (harness: ${harnessDisplay}, concurrency: ${concurrencyNote}${ramCapSuffix})`,
  );

  let warnedEmpty = false;

  const syncProjects = async () => {
    if (rootController.signal.aborted) return;
    await syncSkill(false);
    try {
      const res = (await apiCall(conn, "/api/projects")) as {
        projects?: WatchProjectSummary[];
      };
      const adminProjects = filterWatchableAdminProjects(res.projects ?? []);
      const activeProjects = selectedProjectIds
        ? adminProjects.filter((p) => selectedProjectIds!.has(p.id))
        : adminProjects;
      const activeIds = new Set(activeProjects.map((p) => p.id));

      for (const [pid, entry] of activeWatchers.entries()) {
        if (!activeIds.has(pid)) {
          log(`[dcl watch] detached ${entry.label} (${pid})`);
          entry.controller.abort();
          activeWatchers.delete(pid);
        }
      }

      let staggerIdx = 0;
      for (const proj of activeProjects) {
        if (activeWatchers.has(proj.id)) continue;
        const label = proj.slug || proj.name || proj.id;
        const controller = new AbortController();
        rootController.signal.addEventListener("abort", () => controller.abort(), {
          once: true,
        });
        const initialDelayMs = Math.min(pollIntervalMs, staggerIdx * 300);
        staggerIdx += 1;
        const watcherPromise = watchSingleProject({
          conn,
          projectId: proj.id,
          projectLabel: label,
          agentHandle,
          agentDisplayName,
          boundTokenProjectId,
          boundTokenAgentHandle,
          getRuntimeConfig: () => coordinator.getConfig(),
          waitForConfigChange: (rev, sig) =>
            coordinator.waitForConfigChange(rev, sig),
          customCmd,
          cwd,
          worktree,
          fallbackModels,
          effort,
          maxContextTokens,
          maxIdleMinutes,
          maxTurns,
          pollIntervalMs,
          initialDelayMs,
          stallTimeoutMs,
          rawTurnTimeout,
          maxTurnRamBytes,
          explicitThreadId: undefined,
          resetThread,
          inlineSkill,
          syncSkill,
          skillSyncState,
          stateMap,
          signal: controller.signal,
          activeTurnPromises,
          scheduler,
          log,
        }).finally(() => {
          const cur = activeWatchers.get(proj.id);
          if (cur?.controller === controller) {
            activeWatchers.delete(proj.id);
            display.onSchedulerChange();
          }
        });
        activeWatchers.set(proj.id, { label, controller, promise: watcherPromise });
      }
      display.onSchedulerChange();

      if (activeProjects.length === 0) {
        if (!warnedEmpty) {
          warnedEmpty = true;
          log(
            selectedProjectIds
              ? "[dcl watch] none of the selected projects are active right now — polling every 30s..."
              : "[dcl watch] no active admin projects found yet — polling every 30s for new projects...",
          );
        }
      } else {
        warnedEmpty = false;
      }
    } catch (err) {
      log(
        `[dcl watch] could not refresh projects list: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  try {
    await syncProjects();
    while (!rootController.signal.aborted) {
      await sleepWithAbort(30_000, rootController.signal);
      if (!rootController.signal.aborted) {
        await syncProjects();
      }
    }
  } finally {
    await finishAndMaybeRestart();
  }
};

const installSkill = async (flags: Record<string, string | boolean>) => {
  const here = dirname(fileURLToPath(import.meta.url));
  const skillSrc = resolve(here, "..", "skills", "declare", "SKILL.md");
  let content: string;
  if (existsSync(skillSrc)) {
    content = readFileSync(skillSrc, "utf8");
  } else {
    const cfg = loadConfig();
    const url = (strFlag(flags, "url") || process.env.DECLARE_URL || cfg.url || "").replace(/\/+$/, "");
    if (!url) {
      throw new Error(
        `Bundled SKILL.md not found at ${skillSrc}. Run 'dcl login --url <url> --token <token>' or pass --url <url> to fetch it from your declare server.`,
      );
    }
    const res = await fetch(`${url}/cli/SKILL.md`);
    if (!res.ok) {
      throw new Error(`Could not download SKILL.md from ${url}/cli/SKILL.md (HTTP ${res.status})`);
    }
    content = await res.text();
  }
  const customDir = strFlag(flags, "dir");
  const written = installSkillFiles(
    content,
    customDir ? { dir: customDir } : undefined,
  );
  for (const targetPath of written) {
    process.stdout.write(`Installed declare skill to ${targetPath}\n`);
  }
};

export const HELP = `dcl — CLI for declare (declarative project control plane)

Tip: Pass Markdown with backticks, $, or apostrophes via a single-quoted heredoc so the shell never expands it:
  dcl issue comment 34 --reassign human --body-file - <<'EOF'
  ...
  EOF

Usage:
  dcl login [--url <url> --token <dcl_...>] [--project <id>] [--skip-verify]
  dcl projects
  dcl shared list [--project <id>]
  dcl shared read <id-or-slug>
  dcl shared create --title "..." [--file <md|-> | --content '...'] [--projects <p1,p2>] [--wake]
  dcl shared update <id-or-slug> [--title "..."] [--file <md|-> | --content '...'] [--wake]
  dcl shared wake <id-or-slug> [--projects <p1,p2>]
  dcl shared delete <id-or-slug> [--wake]
  dcl shared connect <id-or-slug> <project-id-or-slug> [--wake]
  dcl shared disconnect <id-or-slug> <project-id-or-slug> [--wake]
  dcl shared projects <id-or-slug> --set <p1,p2,...> [--wake]
  dcl state [--project <id>] [--full]
  dcl doc read [--page <name>] [--version <N>]
  dcl doc update (--file <md|-> | --use-proposed) --summary "..." --reason "..." [--base-version N] [--issue N] [--allow-raw-body]
  dcl model facts [--widgets "Title A,Title B"]
  dcl model check --file <model.lean|->
  dcl model verify [--force]
  dcl issue read <number-or-id> [--offset <N>] [--limit <N>] [--include-proposed]
  dcl issue open --title "..." (--body-file <md|-> | --body '...') [--kind goal_blocker|rule_violation|...|experiment] [--hypothesis "..." --lever "..." --blast-radius auto|gated --cheapest-test "..." --win-criteria "..." --kill-criteria "..." --eval-days <N>|--eval-at <ISO> [--bottleneck-ref "..."]] [--media <file|url>] [--media-alt "..."] [--assignee bot|human] [--assignee-email <email>] [--notify] [--notify-email <email>] [--tag "..."] [--tag-color <color>] [--wait-hours <N>] [--parent <id>] [--proposed-doc-edit <file|->] [--actions '<json>'] [--vault-requests '<json>' | --vault-requests-file <path>] [--urgent] [--allow-raw-body]
  dcl issue comment <number-or-id> (--body-file <md|-> | --body '...') [--media <file|url>] [--media-alt "..."] [--reassign bot|human] [--assignee-email <email>] [--notify] [--notify-email <email>] [--wait-hours <N>] [--receipt "..."] [--proposed-doc-edit <file|->] [--actions '<json>'] [--vault-requests '<json>' | --vault-requests-file <path>] [--urgent] [--allow-raw-body]
  dcl issue reassign <number-or-id> <human|bot> [--assignee-email <email>] [--wait-hours <N>]
  dcl issue subscribe <number-or-id>
  dcl issue unsubscribe <number-or-id>
  dcl issue status <number-or-id> (<one-liner> | --text '...' | --clear)
  dcl issue verdict <number-or-id> <scale|pivot|kill> (--learning '...' | --learning-file <md|->) [--close] [--closure-receipt "..."]
  dcl issue close <number-or-id> (--summary-file <md|-> | --summary '...') --closure-receipt "..." [--allow-raw-body]
  dcl media list [--limit <N>]
  dcl media upload <file-path> [--alt "..."] [--name "..."]
  dcl media download <mediaId-or-url> [--output <path> | -o <path>]
  dcl media delete <mediaId>
  dcl vault list
  dcl vault logs [--limit <N>] [--secret <NAME>]
  dcl vault refresh <secret-name>
  dcl vault proxy <https-url> [-X METHOD] [-H "Header: {{SECRET}}"] [-d '<body|json>' | --data-file <path> | -F key=val | -F file=@path] [-i] [-f] [-o <path>] [--json]
  dcl pause [--project <id>]
  dcl resume [--project <id>]
  dcl log [<summary>] [--summary-file <md|-> | --summary '...'] [--action <action>] [--actor <actor>] [--target-type <type>] [--target-id <id>] [--metadata '<json>'] [--wake] [--allow-raw-body]
  dcl lock list
  dcl lock acquire <scope> [--note "..."] [--ttl <sec>] [--force]
  dcl lock renew <scope> [--note "..."] [--ttl <sec>]
  dcl lock release <scope> [--force]
  dcl lock run <scope> [--ttl <sec>] [--note "..."] [--force] -- <cmd...>
  dcl webhook list
  dcl webhook create --name <name> [--secret <VAULT_NAME> --sig-header <header>] [--filter '...' | --filter-file <file.ss|->] [--decision-prompt '...' | --decision-prompt-file <file|->] [--decision-threshold <0..1>]
  dcl webhook update <webhookId> [--name <name>] [--secret <VAULT_NAME> --sig-header <header>] [--filter '...' | --filter-file <file.ss|-> | --clear-filter] [--decision-prompt '...' | --decision-prompt-file <file|-> | --clear-decision-prompt] [--decision-threshold <0..1> | --clear-decision-threshold]
  dcl webhook delete <webhookId>
  dcl chat read [--user <email>] [--pending] [--limit <N>]
  dcl chat reply --user <email> (--body-file <md|-> | --body '...') [--allow-raw-body]
  dcl chat send (--body-file <md|-> | --body '...')
  dcl schedule list
  dcl schedule create --name "..." --prompt "..." (--every <minutes> | --in-hours <N> | --in-minutes <N> | --at <ts|iso>) [--once]
  dcl schedule delete <scheduleId>
  dcl highlight list [--limit <N>] [--feed]
  dcl highlight delete <highlightId>
  dcl highlight [<tweet-length tldr>] [--tldr-file <md|-> | --tldr '...' | --body-file <md|-> | --body '...'] [--title "..."] [--kind update|highlight|lowlight|fix|campaign|thesis|change|milestone] [--badge "..."] [--issue N] [--doc-version N] [--event-ids id1,id2] [--metric '<json>'] [--link <url>] [--link-label "..."] [--media <file|url>] [--media-alt "..."] [--allow-raw-body]
  dcl movie material
  dcl movie save --file <highlights.json>
  dcl finish (--summary-file <md|-> | --summary '...') [--active-issues 1,2] [--allow-raw-body]
  dcl watch [--project <id> | --projects <p1,p2> | --all] [--name "Claire"] [--handle <name>] [--harness auto|agy|claude|codex|gemini|opencode|t3] [--model <model>] [--fallback-models <m1,m2>] [--effort <level>] [--concurrency <N>] [--max-turn-ram <size|0>] [--poll-seconds <N>] [--stall-timeout <min>] [--turn-timeout <min>] [--no-status] [--max-context 150000] [--max-idle-minutes 30] [--max-turns 12] [--worktree <branch>] [--thread <id>] [--new-thread] [--inline-skill] [--cmd "<cmd>"]
  dcl export [--out <file.json>]
  dcl skill install [--dir <path>]
  dcl --version
`;

export const SUBCOMMAND_HELP: Record<string, string> = {
  chat: `dcl chat — private per-user project chat with an agent

Usage:
  dcl chat read [--user <email>] [--pending] [--limit <N>]
  dcl chat reply --user <email> (--body-file <md|-> | --body '...') [--allow-raw-body]
  dcl chat send (--body-file <md|-> | --body '...')
`,
  lock: `dcl lock — cooperative TTL locks & auto-renewed command execution

Usage:
  dcl lock list
  dcl lock acquire <scope> [--note "..."] [--ttl <sec>] [--force]
  dcl lock renew <scope> [--note "..."] [--ttl <sec>]
  dcl lock release <scope> [--force]
  dcl lock run <scope> [--ttl <sec>] [--note "..."] [--force] -- <cmd...>
`,
  issue: `dcl issue — manage project issues & first-class experiments

Usage:
  dcl issue read <number-or-id> [--offset <N>] [--limit <N>] [--include-proposed]
  dcl issue open --title "..." (--body-file <md|-> | --body '...') [--kind goal_blocker|rule_violation|...|experiment] [--hypothesis "..." --lever "..." --blast-radius auto|gated --cheapest-test "..." --win-criteria "..." --kill-criteria "..." --eval-days <N>|--eval-at <ISO> [--bottleneck-ref "..."]] [...]
  dcl issue comment <number-or-id> (--body-file <md|-> | --body '...') [--reassign bot|human] [--wait-hours <N>] [...]
  dcl issue reassign <number-or-id> <human|bot> [--assignee-email <email>] [--wait-hours <N>]
  dcl issue subscribe <number-or-id>
  dcl issue unsubscribe <number-or-id>
  dcl issue status <number-or-id> (<one-liner> | --text '...' | --clear)
  dcl issue verdict <number-or-id> <scale|pivot|kill> (--learning '...' | --learning-file <md|->) [--close] [--closure-receipt "..."]
  dcl issue close <number-or-id> (--summary-file <md|-> | --summary '...') --closure-receipt "..."
`,
};

export interface ParsedVaultProxyArgs {
  url: string;
  method?: string;
  headers: Array<[string, string]>;
  data?: string;
  dataFile?: string;
  forms: string[];
  include: boolean;
  fail: boolean;
  output?: string;
  json: boolean;
  connFlags: Record<string, string | boolean>;
}

export const parseVaultProxyArgs = (argv: string[]): ParsedVaultProxyArgs => {
  let url = "";
  let method: string | undefined;
  const headers: Array<[string, string]> = [];
  let data: string | undefined;
  let dataFile: string | undefined;
  const forms: string[] = [];
  let include = false;
  let fail = false;
  let output: string | undefined;
  let json = false;
  const connFlags: Record<string, string | boolean> = {};

  const pushHeader = (raw: string) => {
    const idx = raw.indexOf(":");
    if (idx <= 0) {
      throw new Error(`Invalid header "${raw}". Expected "Name: Value".`);
    }
    const name = raw.slice(0, idx).trim();
    const val = raw.slice(idx + 1).trim();
    if (!name) {
      throw new Error(`Invalid header "${raw}". Header name cannot be empty.`);
    }
    headers.push([name, val]);
  };

  const nextValue = (i: number, flag: string): [string, number] => {
    const val = argv[i + 1];
    if (val === undefined) {
      throw new Error(`Missing value for ${flag}`);
    }
    return [val, i + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-X" || arg === "--method") {
      [method, i] = nextValue(i, arg);
      continue;
    }
    if (arg.startsWith("--method=")) {
      method = arg.slice("--method=".length);
      continue;
    }
    if (arg === "-H" || arg === "--header") {
      const [raw, nextI] = nextValue(i, arg);
      pushHeader(raw);
      i = nextI;
      continue;
    }
    if (arg.startsWith("--header=")) {
      pushHeader(arg.slice("--header=".length));
      continue;
    }
    if (arg === "-d" || arg === "--data" || arg === "--body") {
      [data, i] = nextValue(i, arg);
      continue;
    }
    if (arg.startsWith("--data=")) {
      data = arg.slice("--data=".length);
      continue;
    }
    if (arg.startsWith("--body=")) {
      data = arg.slice("--body=".length);
      continue;
    }
    if (arg === "--data-file" || arg === "--body-file") {
      [dataFile, i] = nextValue(i, arg);
      continue;
    }
    if (arg.startsWith("--data-file=")) {
      dataFile = arg.slice("--data-file=".length);
      continue;
    }
    if (arg.startsWith("--body-file=")) {
      dataFile = arg.slice("--body-file=".length);
      continue;
    }
    if (arg === "-F" || arg === "--form") {
      const [raw, nextI] = nextValue(i, arg);
      forms.push(raw);
      i = nextI;
      continue;
    }
    if (arg.startsWith("--form=")) {
      forms.push(arg.slice("--form=".length));
      continue;
    }
    if (arg === "-i" || arg === "--include") {
      include = true;
      continue;
    }
    if (arg === "-f" || arg === "--fail") {
      fail = true;
      continue;
    }
    if (arg === "-o" || arg === "--output") {
      [output, i] = nextValue(i, arg);
      continue;
    }
    if (arg.startsWith("--output=")) {
      output = arg.slice("--output=".length);
      continue;
    }
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (
      arg === "--project" ||
      arg === "--project-id" ||
      arg === "--url" ||
      arg === "--token" ||
      arg === "--as" ||
      arg === "--agent" ||
      arg === "--agent-name"
    ) {
      const [val, nextI] = nextValue(i, arg);
      connFlags[arg.slice(2)] = val;
      i = nextI;
      continue;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 2) {
        connFlags[arg.slice(2, eq)] = arg.slice(eq + 1);
        continue;
      }
      throw new Error(`Unknown flag for vault proxy: ${arg}`);
    }
    if (!url) {
      url = arg;
      continue;
    }
    throw new Error(`Unexpected argument for vault proxy: ${arg}`);
  }

  return {
    url,
    method,
    headers,
    data,
    dataFile,
    forms,
    include,
    fail,
    output,
    json,
    connFlags,
  };
};

export const formatUnsubstitutedPlaceholdersWarning = (
  names: string[],
): string | null =>
  names.length === 0
    ? null
    : `Warning: Vault placeholder(s) ${names.map((n) => `{{${n}}}`).join(", ")} appeared in a non-auth body/URL position and were NOT substituted (sent literally to upstream).`;

const parseHeaderList = (raw: string | null): string[] =>
  raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : [];

const runVaultProxy = async (
  argvRest: string[],
): Promise<void> => {
  const parsed = parseVaultProxyArgs(argvRest);
  if (!parsed.url) {
    throw new Error(
      'Usage: dcl vault proxy <https-url> [-X METHOD] [-H "Authorization: Bearer {{SECRET}}"] [-d \'...\'] [-F key=@file]',
    );
  }
  const conn = resolveConnection(parsed.connFlags);
  const projectId = requireProjectId(conn.projectId);
  const p = encodeURIComponent(projectId);

  if (
    [parsed.data !== undefined, parsed.dataFile !== undefined, parsed.forms.length > 0]
      .filter(Boolean).length > 1
  ) {
    throw new Error("Specify only one of --data, --data-file, or --form.");
  }

  let body: BodyInit | undefined;
  let inferredMethod = parsed.method?.toUpperCase();

  if (parsed.forms.length > 0) {
    const form = new FormData();
    for (const entry of parsed.forms) {
      const eqIdx = entry.indexOf("=");
      if (eqIdx <= 0) {
        throw new Error(`Invalid --form field "${entry}". Expected key=value or key=@path.`);
      }
      const key = entry.slice(0, eqIdx);
      const rawVal = entry.slice(eqIdx + 1);
      if (rawVal.startsWith("@")) {
        const specParts = rawVal.slice(1).split(";");
        const filePath = resolve(specParts[0]);
        let mimeType = "application/octet-stream";
        let fileName = basename(filePath);
        for (const extra of specParts.slice(1)) {
          if (extra.startsWith("type=")) mimeType = extra.slice(5);
          else if (extra.startsWith("filename=")) fileName = extra.slice(9);
        }
        const fileBytes = readFileSync(filePath);
        form.append(key, new Blob([fileBytes], { type: mimeType }), fileName);
      } else {
        form.append(key, rawVal);
      }
    }
    body = form;
    if (!inferredMethod) inferredMethod = "POST";
  } else if (parsed.dataFile !== undefined) {
    body = readFileSync(resolve(parsed.dataFile));
    if (!inferredMethod) inferredMethod = "POST";
  } else if (parsed.data !== undefined) {
    body = parsed.data;
    if (!inferredMethod) inferredMethod = "POST";
  } else if (!inferredMethod) {
    inferredMethod = "GET";
  }

  const reqHeaders = new Headers();
  reqHeaders.set("Authorization", `Bearer ${conn.token}`);
  if (conn.agentName) {
    reqHeaders.set("X-Declare-Agent", conn.agentName);
  }
  reqHeaders.set("X-Declare-Proxy-Url", parsed.url);
  reqHeaders.set("X-Declare-Proxy-Method", inferredMethod);
  if (parsed.headers.length > 0) {
    reqHeaders.set("X-Declare-Proxy-Headers", JSON.stringify(parsed.headers));
  }

  const res = await fetch(`${conn.url}/api/projects/${p}/vault/proxy`, {
    method: "POST",
    headers: reqHeaders,
    ...(body !== undefined ? { body } : {}),
  });

  const upstreamStatusHeader = res.headers.get("x-declare-proxy-upstream-status");
  if (!upstreamStatusHeader) {
    const text = await res.text();
    let errMsg = `HTTP ${res.status}: ${text.slice(0, 300)}`;
    try {
      const parsedErr = JSON.parse(text) as { error?: unknown };
      if (parsedErr.error) errMsg = String(parsedErr.error);
    } catch {
      // keep raw text
    }
    throw new Error(errMsg);
  }

  const upstreamStatus = Number(upstreamStatusHeader);
  const secretsUsed = parseHeaderList(res.headers.get("x-declare-proxy-secrets-used"));
  const unsubstitutedPlaceholders = parseHeaderList(
    res.headers.get("x-declare-proxy-unsubstituted-placeholders"),
  );
  const warning = formatUnsubstitutedPlaceholdersWarning(unsubstitutedPlaceholders);
  if (warning) {
    process.stderr.write(`${warning}\n`);
  }
  const rawBytes = new Uint8Array(await res.arrayBuffer());

  if (parsed.output) {
    writeFileSync(resolve(parsed.output), rawBytes);
    if (parsed.json) {
      printJson({
        status: upstreamStatus,
        ok: upstreamStatus >= 200 && upstreamStatus < 300,
        output: resolve(parsed.output),
        bytes: rawBytes.byteLength,
        secretsUsed,
        ...(unsubstitutedPlaceholders.length > 0
          ? { unsubstitutedPlaceholders }
          : {}),
      });
    }
    if (parsed.fail && upstreamStatus >= 400) {
      throw new Error(`Upstream returned HTTP ${upstreamStatus}`);
    }
    return;
  }

  const responseHeaders: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    if (k.toLowerCase().startsWith("x-declare-proxy-")) return;
    responseHeaders[k] = v;
  });

  if (parsed.json) {
    printJson({
      status: upstreamStatus,
      statusText: res.statusText,
      ok: upstreamStatus >= 200 && upstreamStatus < 300,
      headers: responseHeaders,
      body: new TextDecoder("utf-8", { fatal: false }).decode(rawBytes),
      secretsUsed,
      ...(unsubstitutedPlaceholders.length > 0
        ? { unsubstitutedPlaceholders }
        : {}),
    });
    if (parsed.fail && upstreamStatus >= 400) {
      process.exit(1);
    }
    return;
  }

  if (parsed.include) {
    process.stdout.write(`HTTP ${upstreamStatus}${res.statusText ? ` ${res.statusText}` : ""}\n`);
    for (const [k, v] of Object.entries(responseHeaders)) {
      process.stdout.write(`${k}: ${v}\n`);
    }
    process.stdout.write("\n");
  }

  if (rawBytes.byteLength > 0) {
    process.stdout.write(rawBytes);
    if (rawBytes[rawBytes.byteLength - 1] !== 0x0a && process.stdout.isTTY) {
      process.stdout.write("\n");
    }
  }

  if (parsed.fail && upstreamStatus >= 400) {
    throw new Error(`Upstream returned HTTP ${upstreamStatus}`);
  }
};

export const buildScheduleCreateBody = (
  flags: Record<string, string | boolean>,
): Record<string, unknown> => {
  const name = strFlag(flags, "name");
  const prompt = strFlag(flags, "prompt");
  const everyRaw = strFlag(flags, "every", "interval-minutes");
  const inHoursRaw = strFlag(flags, "in-hours", "wait-hours");
  const inMinutesRaw = strFlag(flags, "in-minutes", "delay-minutes");
  const firstRunRaw = strFlag(flags, "at", "first-run-at");
  const once = boolFlag(flags, "once");

  const hasOneShotDelay = Boolean(inHoursRaw || inMinutesRaw || firstRunRaw);
  const isOneShot = once || (!everyRaw && hasOneShotDelay);

  return {
    ...(name !== undefined ? { name } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
    ...(isOneShot
      ? { oneShot: true }
      : { intervalMinutes: Number(everyRaw ?? 60) }),
    ...(inHoursRaw ? { inHours: Number(inHoursRaw) } : {}),
    ...(inMinutesRaw ? { delayMinutes: Number(inMinutesRaw) } : {}),
    ...(firstRunRaw ? { firstRunAt: firstRunRaw } : {}),
  };
};

export interface CliProjectMedia {
  id: string;
  projectId: string;
  filename: string;
  mimeType: string;
  mediaKind: "image" | "video" | "audio";
  sizeBytes: number;
  width: number | null;
  height: number | null;
  alt: string | null;
  sha256: string;
  createdBy: string;
  createdAt: number;
  url: string;
  markdown: string;
}

const CLI_MEDIA_EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  weba: "audio/webm",
  flac: "audio/flac",
};

const CLI_MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "audio/webm": "weba",
  "audio/flac": "flac",
};

const asciiSliceCli = (b: Uint8Array, start: number, end: number): string => {
  if (start < 0 || end > b.length || start >= end) return "";
  let out = "";
  for (let i = start; i < end; i++) out += String.fromCharCode(b[i]);
  return out;
};

export const sniffCliMediaMime = (bytes: Uint8Array, filename: string): string => {
  const extDot = filename.lastIndexOf(".");
  const ext = extDot >= 0 ? filename.slice(extDot + 1).toLowerCase() : "";

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 6) {
    const g = asciiSliceCli(bytes, 0, 6);
    if (g === "GIF87a" || g === "GIF89a") return "image/gif";
  }
  if (bytes.length >= 12 && asciiSliceCli(bytes, 0, 4) === "RIFF") {
    const sub = asciiSliceCli(bytes, 8, 12);
    if (sub === "WEBP") return "image/webp";
    if (sub === "WAVE") return "audio/wav";
  }
  if (bytes.length >= 4 && asciiSliceCli(bytes, 0, 4) === "OggS") return "audio/ogg";
  if (bytes.length >= 4 && asciiSliceCli(bytes, 0, 4) === "fLaC") return "audio/flac";
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return ext === "weba" ? "audio/webm" : "video/webm";
  }
  if (bytes.length >= 12 && asciiSliceCli(bytes, 4, 8) === "ftyp") {
    const brand = asciiSliceCli(bytes, 8, 12);
    if (brand === "avif" || brand === "avis") return "image/avif";
    if (brand === "qt  ") return "video/quicktime";
    if (brand === "M4A " || brand === "M4B " || ext === "m4a") return "audio/mp4";
    return "video/mp4";
  }
  if (bytes.length >= 3 && asciiSliceCli(bytes, 0, 3) === "ID3") return "audio/mpeg";
  return (ext && CLI_MEDIA_EXT_TO_MIME[ext]) || "application/octet-stream";
};

export const resolveMediaDownloadTarget = (
  rawRef: string,
  defaultProjectId: string,
): { projectId: string; mediaRef: string; mediaId: string; ext: string | null } => {
  const trimmed = rawRef.trim();
  if (!trimmed) {
    throw new Error("Usage: dcl media download <mediaId-or-url> [--output <path>]");
  }
  let pathPart = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    pathPart = new URL(trimmed).pathname;
  }
  const cleanPath = pathPart.split(/[?#]/)[0] ?? "";
  const urlMatch = /^\/api\/projects\/([^/]+)\/media\/([^/]+)$/.exec(cleanPath);
  let projectId = defaultProjectId;
  let mediaRef = cleanPath;
  if (urlMatch) {
    projectId = decodeURIComponent(urlMatch[1]);
    mediaRef = decodeURIComponent(urlMatch[2]);
  }
  const refMatch = /^(med_[A-Za-z0-9_-]{6,64})(?:\.([A-Za-z0-9]{1,8}))?$/.exec(
    mediaRef,
  );
  if (!refMatch) {
    throw new Error(
      `Invalid media ID or URL: "${rawRef}". Expected med_... or /api/projects/<id>/media/med_...`,
    );
  }
  if (!projectId) {
    throw new Error(
      "Project ID is required when passing a bare media ID. Pass --project <id> or the full /api/projects/<id>/media/... URL.",
    );
  }
  return {
    projectId,
    mediaRef,
    mediaId: refMatch[1],
    ext: refMatch[2] ? refMatch[2].toLowerCase() : null,
  };
};

const uploadMediaFile = async (
  conn: { url: string; token: string; agentName?: string },
  projectId: string,
  filePath: string,
  opts?: { alt?: string; name?: string },
): Promise<{ ok: true; media: CliProjectMedia }> => {
  const absPath = resolve(filePath);
  if (!existsSync(absPath)) {
    throw new Error(`Media file not found: ${absPath}`);
  }
  const bytes = readFileSync(absPath);
  const filename = opts?.name?.trim() || basename(absPath);
  const mimeType = sniffCliMediaMime(bytes, filename);
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: mimeType }), filename);
  form.append("filename", filename);
  if (opts?.alt?.trim()) {
    form.append("alt", opts.alt.trim());
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${conn.token}`,
  };
  if (conn.agentName) {
    headers["X-Declare-Agent"] = conn.agentName;
  }
  const res = await fetch(
    `${conn.url}/api/projects/${encodeURIComponent(projectId)}/media`,
    {
      method: "POST",
      headers,
      body: form,
    },
  );
  const text = await res.text();
  let data: { ok?: boolean; media?: CliProjectMedia; error?: string } = {};
  try {
    data = text ? (JSON.parse(text) as typeof data) : {};
  } catch {
    // keep empty
  }
  if (!res.ok || !data.media) {
    throw new Error(data.error || `HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return { ok: true, media: data.media };
};

const resolveMediaOption = async (
  conn: { url: string; token: string; agentName?: string },
  projectId: string,
  rawMedia: string,
  alt?: string,
): Promise<{
  url: string;
  mimeType?: string;
  alt: string;
  markdown: string;
  media?: CliProjectMedia;
}> => {
  const trimmed = rawMedia.trim();
  const absCandidate = resolve(trimmed);
  if (existsSync(absCandidate)) {
    const uploaded = await uploadMediaFile(conn, projectId, absCandidate, { alt });
    return {
      url: uploaded.media.url,
      mimeType: uploaded.media.mimeType,
      alt: uploaded.media.alt ?? alt ?? uploaded.media.filename,
      markdown: uploaded.media.markdown,
      media: uploaded.media,
    };
  }
  if (/^(?:https?:\/\/|\/api\/projects\/)/i.test(trimmed)) {
    const cleanAlt = (alt ?? "media")
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\[/g, "(")
      .replace(/\]/g, ")")
      .trim() || "media";
    return {
      url: trimmed,
      alt: cleanAlt,
      markdown: `![${cleanAlt}](${trimmed})`,
    };
  }
  throw new Error(`Media file not found and not a valid URL: ${rawMedia}`);
};

export interface CliExperimentPayload {
  hypothesis: string;
  lever: string;
  bottleneckRef?: string;
  blastRadius: "auto" | "gated";
  cheapestTest: string;
  winCriteria: string;
  killCriteria: string;
  evalAt: number;
  verdict: "running";
}

export const buildExperimentPayload = (
  flags: Record<string, string | boolean>,
  now = Date.now(),
): CliExperimentPayload => {
  const hypothesis = strFlag(flags, "hypothesis");
  const lever = strFlag(flags, "lever");
  const cheapestTest = strFlag(flags, "cheapest-test");
  const winCriteria = strFlag(flags, "win-criteria");
  const killCriteria = strFlag(flags, "kill-criteria");
  const missing: string[] = [];
  if (!hypothesis) missing.push("--hypothesis");
  if (!lever) missing.push("--lever");
  if (!cheapestTest) missing.push("--cheapest-test");
  if (!winCriteria) missing.push("--win-criteria");
  if (!killCriteria) missing.push("--kill-criteria");
  if (missing.length > 0) {
    throw new Error(
      `--kind experiment requires ${missing.join(", ")} (plus optional --blast-radius auto|gated, --eval-days <N> or --eval-at <ISO>, --bottleneck-ref <ref>).`,
    );
  }
  const rawBlast = (strFlag(flags, "blast-radius") ?? "auto").toLowerCase();
  if (rawBlast !== "auto" && rawBlast !== "gated") {
    throw new Error(`Invalid --blast-radius "${rawBlast}". Expected "auto" or "gated".`);
  }
  const rawEvalAt = strFlag(flags, "eval-at");
  const rawEvalDays = strFlag(flags, "eval-days");
  let evalAt: number;
  if (rawEvalAt) {
    const asNum = Number(rawEvalAt);
    evalAt = Number.isFinite(asNum) && asNum > 1_000_000_000_000 ? asNum : Date.parse(rawEvalAt);
    if (!Number.isFinite(evalAt) || evalAt <= 0) {
      throw new Error(`Invalid --eval-at "${rawEvalAt}". Expected ISO date or Unix ms timestamp.`);
    }
  } else {
    const days = rawEvalDays !== undefined ? Number(rawEvalDays) : 7;
    if (!Number.isFinite(days) || days <= 0) {
      throw new Error(`Invalid --eval-days "${rawEvalDays}". Expected a positive number of days.`);
    }
    evalAt = Math.round(now + days * 24 * 60 * 60 * 1000);
  }
  const bottleneckRef = strFlag(flags, "bottleneck-ref");
  return {
    hypothesis: hypothesis!,
    lever: lever!,
    ...(bottleneckRef ? { bottleneckRef } : {}),
    blastRadius: rawBlast,
    cheapestTest: cheapestTest!,
    winCriteria: winCriteria!,
    killCriteria: killCriteria!,
    evalAt,
    verdict: "running",
  };
};

const runLockCommand = async (argvRest: string[]): Promise<void> => {
  const dashIdx = argvRest.indexOf("--");
  const flagPart = dashIdx >= 0 ? argvRest.slice(0, dashIdx) : argvRest;
  const cmdPart = dashIdx >= 0 ? argvRest.slice(dashIdx + 1) : [];
  const { positional, flags } = parseArgs(flagPart);

  if (boolFlag(flags, "help") || positional.includes("-h")) {
    process.stdout.write(SUBCOMMAND_HELP.lock);
    return;
  }

  const scope = positional[0] || strFlag(flags, "scope");
  if (!scope || cmdPart.length === 0) {
    throw new Error(
      'Usage: dcl lock run <scope> [--ttl <sec>] [--note "..."] [--force] -- <cmd...>',
    );
  }
  const conn = resolveConnection(flags);
  const projectId = requireProjectId(conn.projectId);
  const p = encodeURIComponent(projectId);
  const rawTtl = strFlag(flags, "ttl");
  const ttlSeconds = rawTtl !== undefined ? Math.max(30, Math.floor(Number(rawTtl) || 900)) : 900;
  const note = strFlag(flags, "note");
  const force = boolFlag(flags, "force");

  await apiCall(conn, `/api/projects/${p}/locks/acquire`, {
    body: {
      scope,
      ttlSeconds,
      ...(note ? { note } : {}),
      ...(force ? { force: true } : {}),
    },
  });

  const renewEveryMs = Math.max(15_000, Math.floor((ttlSeconds * 1000) / 3));
  let renewTimer: ReturnType<typeof setInterval> | null = setInterval(() => {
    void apiCall(conn, `/api/projects/${p}/locks/renew`, {
      body: { scope, ttlSeconds, ...(note ? { note } : {}) },
    }).catch(() => {});
  }, renewEveryMs);
  renewTimer.unref?.();

  let released = false;
  const releaseLock = async () => {
    if (released) return;
    released = true;
    if (renewTimer) {
      clearInterval(renewTimer);
      renewTimer = null;
    }
    await apiCall(conn, `/api/projects/${p}/locks/release`, {
      body: { scope },
    }).catch(() => {});
  };

  let child: ChildProcess | null = null;
  let exitCode = 1;
  const onSig = (sig: NodeJS.Signals) => {
    if (child && !child.killed) {
      try {
        child.kill(sig);
      } catch {
        // ignore
      }
    }
  };
  process.on("SIGINT", onSig);
  process.on("SIGTERM", onSig);

  try {
    exitCode = await new Promise<number>((resolvePromise, rejectPromise) => {
      child = spawn(cmdPart[0], cmdPart.slice(1), {
        stdio: "inherit",
        env: process.env,
      });
      child.on("error", rejectPromise);
      child.on("close", (code, sig) => {
        if (typeof code === "number") resolvePromise(code);
        else resolvePromise(sig === "SIGINT" ? 130 : 143);
      });
    });
  } finally {
    process.off("SIGINT", onSig);
    process.off("SIGTERM", onSig);
    await releaseLock();
  }

  if (exitCode !== 0) {
    process.exit(exitCode);
  }
};

export const main = async (argv = process.argv.slice(2)): Promise<void> => {
  if (argv[0] === "vault" && argv[1] === "proxy") {
    await runVaultProxy(argv.slice(2));
    return;
  }
  if (argv[0] === "lock" && argv[1] === "run") {
    await runLockCommand(argv.slice(2));
    return;
  }

  const { positional, flags } = parseArgs(argv);
  const cmd = positional[0];
  const sub = positional[1];

  if (
    (!cmd && boolFlag(flags, "version")) ||
    cmd === "version" ||
    cmd === "-v" ||
    cmd === "-V"
  ) {
    process.stdout.write(`dcl v${formatCliVersion()}\n`);
    return;
  }

  if (
    !cmd ||
    cmd === "help" ||
    cmd === "-h" ||
    boolFlag(flags, "help") ||
    positional.includes("-h")
  ) {
    if (cmd && SUBCOMMAND_HELP[cmd]) {
      process.stdout.write(SUBCOMMAND_HELP[cmd]);
      return;
    }
    process.stdout.write(HELP);
    return;
  }

  if (cmd === "skill" && sub === "install") {
    await installSkill(flags);
    return;
  }

  if (cmd === "login") {
    const result = await runLoginCommand({
      url: strFlag(flags, "url"),
      token: strFlag(flags, "token"),
      defaultProjectId: strFlag(flags, "project"),
      skipVerify: boolFlag(flags, "skip-verify"),
    });
    for (const line of result.messages) {
      process.stdout.write(`${line}\n`);
    }
    return;
  }

  const conn = resolveConnection(flags);

  if (cmd === "projects") {
    const res = await apiCall(conn, "/api/projects");
    printJson(res);
    return;
  }

  if (cmd === "shared") {
    const resolveSharedFileId = async (rawRef: string): Promise<string> => {
      const ref = rawRef.trim();
      if (!ref) throw new Error("Shared file id or slug is required");
      if (ref.startsWith("shf_")) return ref;
      const list = (await apiCall(conn, "/api/shared-files")) as {
        sharedFiles?: Array<{ id: string; slug: string; title: string }>;
      };
      const files = list.sharedFiles ?? [];
      const lower = ref.toLowerCase();
      const match =
        files.find((f) => f.id === ref || f.slug.toLowerCase() === lower) ??
        files.find((f) => f.title.trim().toLowerCase() === lower);
      if (!match) {
        throw new Error(`Shared file not found: ${ref}`);
      }
      return match.id;
    };

    const wake = boolFlag(flags, "wake") && !boolFlag(flags, "no-wake");
    const parseProjectList = (raw: string | undefined): string[] =>
      (raw ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

    if (!sub || sub === "list") {
      const projFlag = strFlag(flags, "project", "project-id");
      const path = projFlag
        ? `/api/projects/${encodeURIComponent(projFlag)}/shared-files`
        : "/api/shared-files";
      printJson(await apiCall(conn, path));
      return;
    }

    if (sub === "read") {
      const ref = positional[2];
      if (!ref) throw new Error("Usage: dcl shared read <id-or-slug>");
      const id = await resolveSharedFileId(ref);
      printJson(
        await apiCall(conn, `/api/shared-files/${encodeURIComponent(id)}`),
      );
      return;
    }

    if (sub === "create") {
      const title = strFlag(flags, "title");
      if (!title?.trim()) {
        throw new Error(
          'Usage: dcl shared create --title "..." [--file <md|-> | --content \'...\'] [--projects p1,p2] [--wake]',
        );
      }
      const contentRes = resolveTextOption(flags, "content", "file");
      assertNoShellMangledText(
        {
          title,
          ...(contentRes.source === "flag"
            ? { content: contentRes.value }
            : {}),
        },
        flags,
        'dcl shared create --title "..." --file <path>',
      );
      const projectIds = parseProjectList(strFlag(flags, "projects"));
      printJson(
        await apiCall(conn, "/api/shared-files", {
          method: "POST",
          body: {
            title,
            content: contentRes.value ?? "",
            ...(projectIds.length > 0 ? { projectIds } : {}),
            ...(wake ? { wake: true } : {}),
          },
        }),
      );
      return;
    }

    if (sub === "update") {
      const ref = positional[2];
      if (!ref) {
        throw new Error(
          'Usage: dcl shared update <id-or-slug> [--title "..."] [--file <md|-> | --content \'...\'] [--wake]',
        );
      }
      const id = await resolveSharedFileId(ref);
      const title = strFlag(flags, "title");
      const contentRes = resolveTextOption(flags, "content", "file");
      if (title === undefined && contentRes.value === undefined) {
        throw new Error("Provide at least --title, --file, or --content");
      }
      assertNoShellMangledText(
        {
          ...(title !== undefined ? { title } : {}),
          ...(contentRes.source === "flag"
            ? { content: contentRes.value }
            : {}),
        },
        flags,
        "dcl shared update <id-or-slug> --file <path>",
      );
      printJson(
        await apiCall(conn, `/api/shared-files/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: {
            ...(title !== undefined ? { title } : {}),
            ...(contentRes.value !== undefined
              ? { content: contentRes.value }
              : {}),
            ...(wake ? { wake: true } : {}),
          },
        }),
      );
      return;
    }

    if (sub === "wake") {
      const ref = positional[2];
      if (!ref) {
        throw new Error(
          "Usage: dcl shared wake <id-or-slug> [--projects p1,p2]",
        );
      }
      const id = await resolveSharedFileId(ref);
      const projectIds = parseProjectList(strFlag(flags, "projects"));
      printJson(
        await apiCall(
          conn,
          `/api/shared-files/${encodeURIComponent(id)}/wake`,
          {
            method: "POST",
            body: projectIds.length > 0 ? { projectIds } : {},
          },
        ),
      );
      return;
    }

    if (sub === "delete") {
      const ref = positional[2];
      if (!ref) throw new Error("Usage: dcl shared delete <id-or-slug> [--wake]");
      const id = await resolveSharedFileId(ref);
      const qs = wake ? "?wake=true" : "";
      printJson(
        await apiCall(
          conn,
          `/api/shared-files/${encodeURIComponent(id)}${qs}`,
          { method: "DELETE" },
        ),
      );
      return;
    }

    if (sub === "connect") {
      const ref = positional[2];
      const projectRef = positional[3] || strFlag(flags, "project", "project-id");
      if (!ref || !projectRef) {
        throw new Error(
          "Usage: dcl shared connect <id-or-slug> <project-id-or-slug> [--wake]",
        );
      }
      const id = await resolveSharedFileId(ref);
      printJson(
        await apiCall(
          conn,
          `/api/shared-files/${encodeURIComponent(id)}/projects/${encodeURIComponent(projectRef)}`,
          {
            method: "POST",
            body: wake ? { wake: true } : {},
          },
        ),
      );
      return;
    }

    if (sub === "disconnect") {
      const ref = positional[2];
      const projectRef = positional[3] || strFlag(flags, "project", "project-id");
      if (!ref || !projectRef) {
        throw new Error(
          "Usage: dcl shared disconnect <id-or-slug> <project-id-or-slug> [--wake]",
        );
      }
      const id = await resolveSharedFileId(ref);
      const qs = wake ? "?wake=true" : "";
      printJson(
        await apiCall(
          conn,
          `/api/shared-files/${encodeURIComponent(id)}/projects/${encodeURIComponent(projectRef)}${qs}`,
          { method: "DELETE" },
        ),
      );
      return;
    }

    if (sub === "projects") {
      const ref = positional[2];
      const setRaw = strFlag(flags, "set");
      if (!ref || setRaw === undefined) {
        throw new Error(
          "Usage: dcl shared projects <id-or-slug> --set <p1,p2,...> [--wake]",
        );
      }
      const id = await resolveSharedFileId(ref);
      const projectIds = parseProjectList(setRaw);
      printJson(
        await apiCall(
          conn,
          `/api/shared-files/${encodeURIComponent(id)}/projects`,
          {
            method: "PUT",
            body: {
              projectIds,
              ...(wake ? { wake: true } : {}),
            },
          },
        ),
      );
      return;
    }

    throw new Error(
      `Unknown shared subcommand: ${sub}. Expected list, read, create, update, wake, delete, connect, disconnect, or projects.`,
    );
  }

  if (cmd === "watch") {
    await runWatchLoop(conn, flags);
    return;
  }

  if (cmd === "export") {
    const data = await apiCall(conn, "/api/account/export");
    const outPath = strFlag(flags, "out", "output", "o") || positional[1];
    const formatted = `${JSON.stringify(data, null, 2)}\n`;
    if (outPath) {
      writeFileSync(outPath, formatted, "utf8");
      printJson({ ok: true, out: outPath });
    } else {
      process.stdout.write(formatted);
    }
    return;
  }

  const projectId = requireProjectId(conn.projectId);
  const p = encodeURIComponent(projectId);
  const allowRawBody = boolFlag(flags, "allow-raw-body", "force-body");

  if (cmd === "pause") {
    printJson(
      await apiCall(conn, `/api/projects/${p}/settings`, {
        method: "PATCH",
        body: { status: "paused" },
      }),
    );
    return;
  }

  if (cmd === "resume") {
    printJson(
      await apiCall(conn, `/api/projects/${p}/settings`, {
        method: "PATCH",
        body: { status: "active" },
      }),
    );
    return;
  }

  if (cmd === "log") {
    const summary =
      readTextOption(flags, "summary", "summary-file") ||
      readTextOption(flags, "message", "message-file") ||
      positional.slice(1).join(" ").trim();
    if (!summary) {
      throw new Error(
        'Usage: dcl log "<summary>" [--summary-file <md|->] [--action <action>] [--actor <actor>] [--metadata \'<json>\'] [--wake]',
      );
    }
    assertNoShellMangledText(
      { summary },
      flags,
      "dcl log --summary-file - <<'EOF'",
    );
    const rawMeta = strFlag(flags, "metadata");
    let metadata: Record<string, unknown> | undefined;
    if (rawMeta) {
      let parsedMeta: unknown;
      try {
        parsedMeta = JSON.parse(rawMeta);
      } catch {
        throw new Error("Invalid --metadata JSON");
      }
      if (!parsedMeta || typeof parsedMeta !== "object" || Array.isArray(parsedMeta)) {
        throw new Error("--metadata must be a JSON object");
      }
      metadata = parsedMeta as Record<string, unknown>;
    }
    printJson(
      await apiCall(conn, `/api/projects/${p}/events`, {
        body: {
          summary,
          ...(strFlag(flags, "action") ? { action: strFlag(flags, "action") } : {}),
          ...(strFlag(flags, "actor") ? { actor: strFlag(flags, "actor") } : {}),
          ...(strFlag(flags, "target-type")
            ? { targetType: strFlag(flags, "target-type") }
            : {}),
          ...(strFlag(flags, "target-id")
            ? { targetId: strFlag(flags, "target-id") }
            : {}),
          ...(metadata ? { metadata } : {}),
          ...(boolFlag(flags, "wake") ? { wake: true } : {}),
        },
      }),
    );
    return;
  }

  if (cmd === "vault") {
    if (sub === "list") {
      printJson(await apiCall(conn, `/api/projects/${p}/vault`));
      return;
    }
    if (sub === "logs") {
      const qs = new URLSearchParams();
      if (strFlag(flags, "limit")) qs.set("limit", strFlag(flags, "limit")!);
      if (strFlag(flags, "secret")) qs.set("secret", strFlag(flags, "secret")!);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      printJson(await apiCall(conn, `/api/projects/${p}/vault/logs${suffix}`));
      return;
    }
    if (sub === "refresh") {
      const secretName =
        positional[2] || strFlag(flags, "secret") || strFlag(flags, "name");
      if (!secretName) {
        throw new Error("Usage: dcl vault refresh <secret-name>");
      }
      printJson(
        await apiCall(conn, `/api/projects/${p}/vault/refresh`, {
          body: { name: secretName },
        }),
      );
      return;
    }
    throw new Error(
      "Usage: dcl vault list | dcl vault logs [--limit N] [--secret NAME] | dcl vault refresh <NAME> | dcl vault proxy <https-url> ...",
    );
  }

  if (cmd === "model" || cmd === "proof") {
    if (sub === "facts") {
      const qs = new URLSearchParams();
      if (strFlag(flags, "widgets")) qs.set("widgets", strFlag(flags, "widgets")!);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      printJson(await apiCall(conn, `/api/projects/${p}/models/facts${suffix}`));
      return;
    }
    if (sub === "check") {
      const filePath = strFlag(flags, "file");
      if (!filePath) throw new Error("dcl model check requires --file <path|->");
      const code =
        filePath === "-"
          ? readFileSync(0, "utf8")
          : readFileSync(resolve(filePath), "utf8");
      const res = await apiCall(conn, `/api/projects/${p}/models/check`, {
        method: "POST",
        body: { code },
      });
      printJson(res);
      return;
    }
    if (sub === "verify") {
      const forceRefresh = boolFlag(flags, "force");
      const docRes = (await apiCall(
        conn,
        `/api/projects/${p}/state?includeFullDocument=true&eventsLimit=0`,
      )) as { latestDocument?: { content?: string } };
      const content = String(docRes.latestDocument?.content ?? "").replace(/\r\n/g, "\n");
      const blocks: string[] = [];
      const re = /```(?:model|proof|lean)\s*\n([\s\S]*?)```/gi;
      let match: RegExpExecArray | null;
      while ((match = re.exec(content)) !== null) {
        const body = match[1].trim();
        if (body) blocks.push(body);
      }
      if (blocks.length === 0) {
        printJson({ count: 0, models: [] });
        return;
      }
      const results = [];
      for (const code of blocks) {
        results.push(
          await apiCall(conn, `/api/projects/${p}/models/run`, {
            method: "POST",
            body: { code, forceRefresh },
          }),
        );
      }
      printJson({ count: results.length, models: results });
      return;
    }
    throw new Error(
      "Usage: dcl model facts [--widgets ...] | dcl model check --file <path|-> | dcl model verify [--force]",
    );
  }

  if (cmd === "state") {
    const qs = new URLSearchParams();
    if (boolFlag(flags, "full")) qs.set("includeFullDocument", "true");
    if (strFlag(flags, "events-limit")) qs.set("eventsLimit", strFlag(flags, "events-limit")!);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    printJson(await apiCall(conn, `/api/projects/${p}/state${suffix}`));
    return;
  }

  if (cmd === "doc") {
    if (sub === "read") {
      const qs = new URLSearchParams();
      if (strFlag(flags, "page")) qs.set("page", strFlag(flags, "page")!);
      if (strFlag(flags, "version")) qs.set("version", strFlag(flags, "version")!);
      if (strFlag(flags, "offset")) qs.set("offset", strFlag(flags, "offset")!);
      if (strFlag(flags, "limit")) qs.set("limit", strFlag(flags, "limit")!);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      printJson(await apiCall(conn, `/api/projects/${p}/doc${suffix}`));
      return;
    }
    if (sub === "update") {
      const useProposedDocEdit = boolFlag(flags, "use-proposed");
      const contentRes = useProposedDocEdit
        ? { value: undefined, source: "none" as const }
        : resolveTextOption(flags, "content", "file");
      const summary = strFlag(flags, "summary");
      const reason = strFlag(flags, "reason");
      assertNoShellMangledText(
        {
          summary,
          reason,
          ...(contentRes.source === "flag" ? { content: contentRes.value } : {}),
        },
        flags,
        "dcl doc update --file <path> ...",
      );
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/update_document`, {
          body: {
            ...(contentRes.value !== undefined ? { content: contentRes.value } : {}),
            ...(useProposedDocEdit ? { useProposedDocEdit: true } : {}),
            summary,
            reason,
            ...(strFlag(flags, "base-version")
              ? { baseVersion: Number(strFlag(flags, "base-version")) }
              : {}),
            ...(strFlag(flags, "issue")
              ? { issueNumber: Number(strFlag(flags, "issue")) }
              : {}),
            ...(allowRawBody ? { allowSuspiciousFormatting: true } : {}),
          },
        }),
      );
      return;
    }
  }

  if (cmd === "issue") {
    if (sub === "read") {
      const ref = positional[2];
      if (!ref) throw new Error("Usage: declare issue read <number-or-id>");
      const qs = new URLSearchParams();
      if (strFlag(flags, "offset")) qs.set("commentOffset", strFlag(flags, "offset")!);
      if (strFlag(flags, "limit")) qs.set("commentLimit", strFlag(flags, "limit")!);
      if (boolFlag(flags, "include-proposed")) qs.set("includeProposedDocEdit", "true");
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      printJson(
        await apiCall(conn, `/api/projects/${p}/issues/${encodeURIComponent(ref)}${suffix}`),
      );
      return;
    }
    if (sub === "open") {
      const bodyRes = resolveTextOption(flags, "body", "body-file", {
        stdinKey: "body-stdin",
      });
      const proposedDocPath = strFlag(flags, "proposed-doc-edit");
      if (bodyRes.source === "stdin" && proposedDocPath === "-") {
        throw new Error(
          "Cannot read both --body-file and --proposed-doc-edit from stdin (-). Pass a file path for one of them.",
        );
      }
      let bodyText = bodyRes.value ?? "";
      assertNoShellMangledText(
        { title: strFlag(flags, "title"), body: bodyText },
        flags,
        "dcl issue open --title '...' --body-file - <<'EOF'",
      );
      const mediaArg = strFlag(flags, "media");
      if (mediaArg) {
        const resolvedMedia = await resolveMediaOption(
          conn,
          projectId,
          mediaArg,
          strFlag(flags, "media-alt", "alt"),
        );
        bodyText = bodyText.trim()
          ? `${bodyText.trimEnd()}\n\n${resolvedMedia.markdown}`
          : resolvedMedia.markdown;
      }
      const proposedDocEdit = proposedDocPath
        ? proposedDocPath === "-"
          ? readFileSync(0, "utf8")
          : readFileSync(resolve(proposedDocPath), "utf8")
        : undefined;
      const actionsRaw = strFlag(flags, "actions");
      const vaultRequestsRaw = readTextOption(
        flags,
        "vault-requests",
        "vault-requests-file",
      );
      const vaultRequests = vaultRequestsRaw
        ? JSON.parse(vaultRequestsRaw)
        : undefined;
      const explicitAssignee = strFlag(flags, "assignee");
      const issueKind = strFlag(flags, "kind") ?? "goal_blocker";
      const experimentPayload =
        issueKind === "experiment" ? buildExperimentPayload(flags) : undefined;
      const openNotifyEmail =
        strFlag(flags, "notify-email") ??
        (typeof flags.notify === "string" && flags.notify.includes("@")
          ? flags.notify.trim()
          : undefined);
      const openNotify = boolFlag(flags, "notify") || Boolean(openNotifyEmail);
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/open_issue`, {
          body: {
            title: strFlag(flags, "title"),
            body: bodyText,
            kind: issueKind,
            assigneeType:
              explicitAssignee ??
              (vaultRequests || experimentPayload?.blastRadius === "gated"
                ? "human"
                : "bot"),
            ...(experimentPayload ? { experiment: experimentPayload } : {}),
            ...(strFlag(flags, "assignee-email")
              ? { assigneeEmail: strFlag(flags, "assignee-email") }
              : {}),
            ...(openNotify ? { notify: true } : {}),
            ...(openNotifyEmail ? { notifyEmail: openNotifyEmail } : {}),
            ...(strFlag(flags, "tag") ? { tagLabel: strFlag(flags, "tag") } : {}),
            ...(strFlag(flags, "tag-color")
              ? { tagColor: strFlag(flags, "tag-color") }
              : {}),
            ...(strFlag(flags, "wait-hours")
              ? { waitHours: Number(strFlag(flags, "wait-hours")) }
              : {}),
            ...(strFlag(flags, "parent")
              ? { parentIssueId: strFlag(flags, "parent") }
              : {}),
            ...(strFlag(flags, "doc-excerpt")
              ? { docExcerpt: strFlag(flags, "doc-excerpt") }
              : {}),
            ...(proposedDocEdit ? { proposedDocEdit } : {}),
            ...(actionsRaw ? { actions: JSON.parse(actionsRaw) } : {}),
            ...(vaultRequests ? { vaultRequests } : {}),
            ...(boolFlag(flags, "urgent") ? { urgent: true } : {}),
            ...(allowRawBody ? { allowSuspiciousFormatting: true } : {}),
          },
        }),
      );
      return;
    }
    if (sub === "comment") {
      const ref = positional[2];
      if (!ref) throw new Error("Usage: declare issue comment <number-or-id> --body-file - <<'EOF'");
      const bodyRes = resolveTextOption(flags, "body", "body-file", {
        stdinKey: "body-stdin",
      });
      const proposedDocPath = strFlag(flags, "proposed-doc-edit");
      if (bodyRes.source === "stdin" && proposedDocPath === "-") {
        throw new Error(
          "Cannot read both --body-file and --proposed-doc-edit from stdin (-). Pass a file path for one of them.",
        );
      }
      let bodyText = bodyRes.value ?? "";
      assertNoShellMangledText(
        { body: bodyText },
        flags,
        `dcl issue comment ${ref} --body-file - <<'EOF'`,
      );
      const mediaArg = strFlag(flags, "media");
      if (mediaArg) {
        const resolvedMedia = await resolveMediaOption(
          conn,
          projectId,
          mediaArg,
          strFlag(flags, "media-alt", "alt"),
        );
        bodyText = bodyText.trim()
          ? `${bodyText.trimEnd()}\n\n${resolvedMedia.markdown}`
          : resolvedMedia.markdown;
      }
      const proposedDocEdit = proposedDocPath
        ? proposedDocPath === "-"
          ? readFileSync(0, "utf8")
          : readFileSync(resolve(proposedDocPath), "utf8")
        : undefined;
      const actionsRaw = strFlag(flags, "actions");
      const vaultRequestsRaw = readTextOption(
        flags,
        "vault-requests",
        "vault-requests-file",
      );
      const vaultRequests = vaultRequestsRaw
        ? JSON.parse(vaultRequestsRaw)
        : undefined;
      const commentNotifyEmail =
        strFlag(flags, "notify-email") ??
        (typeof flags.notify === "string" && flags.notify.includes("@")
          ? flags.notify.trim()
          : undefined);
      const commentNotify =
        boolFlag(flags, "notify") || Boolean(commentNotifyEmail);
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/comment_issue`, {
          body: {
            issueId: ref,
            body: bodyText,
            ...(strFlag(flags, "reassign")
              ? { reassignTo: strFlag(flags, "reassign") }
              : {}),
            ...(strFlag(flags, "assignee-email")
              ? { assigneeEmail: strFlag(flags, "assignee-email") }
              : {}),
            ...(commentNotify ? { notify: true } : {}),
            ...(commentNotifyEmail ? { notifyEmail: commentNotifyEmail } : {}),
            ...(strFlag(flags, "wait-hours")
              ? { waitHours: Number(strFlag(flags, "wait-hours")) }
              : {}),
            ...(strFlag(flags, "receipt")
              ? { receipt: strFlag(flags, "receipt") }
              : {}),
            ...(strFlag(flags, "tag") ? { tagLabel: strFlag(flags, "tag") } : {}),
            ...(strFlag(flags, "tag-color")
              ? { tagColor: strFlag(flags, "tag-color") }
              : {}),
            ...(proposedDocEdit ? { proposedDocEdit } : {}),
            ...(actionsRaw ? { actions: JSON.parse(actionsRaw) } : {}),
            ...(vaultRequests ? { vaultRequests } : {}),
            ...(boolFlag(flags, "urgent") ? { urgent: true } : {}),
            ...(allowRawBody ? { allowSuspiciousFormatting: true } : {}),
          },
        }),
      );
      return;
    }
    if (sub === "reassign") {
      const ref = positional[2];
      const target = (positional[3] || strFlag(flags, "to") || "").toLowerCase();
      if (!ref || (target !== "human" && target !== "bot")) {
        throw new Error(
          "Usage: dcl issue reassign <number-or-id> <human|bot> [--assignee-email <email>] [--wait-hours <N>]",
        );
      }
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/reassign_issue`, {
          body: {
            issueId: ref,
            reassignTo: target,
            ...(strFlag(flags, "assignee-email")
              ? { assigneeEmail: strFlag(flags, "assignee-email") }
              : {}),
            ...(strFlag(flags, "wait-hours")
              ? { waitHours: Number(strFlag(flags, "wait-hours")) }
              : {}),
          },
        }),
      );
      return;
    }
    if (sub === "status") {
      const ref = positional[2];
      const clear = boolFlag(flags, "clear");
      const textArg =
        strFlag(flags, "text", "status") ??
        (positional.slice(3).join(" ").trim() || undefined);
      if (!ref || (!clear && !textArg?.trim())) {
        throw new Error(
          'Usage: dcl issue status <number-or-id> (<one-liner> | --text "..." | --clear)',
        );
      }
      if (!clear && textArg) {
        assertNoShellMangledText(
          { status: textArg },
          flags,
          `dcl issue status ${ref} '...'`,
        );
      }
      const issueNum = Number(String(ref).replace(/^#/, ""));
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/update_issue_activity`, {
          body: {
            ...(Number.isInteger(issueNum) && issueNum > 0
              ? { issueNumber: issueNum }
              : { issueId: ref }),
            ...(clear ? { clear: true } : { status: textArg }),
            ...(allowRawBody ? { allowSuspiciousFormatting: true } : {}),
          },
        }),
      );
      return;
    }
    if (sub === "verdict") {
      const ref = positional[2];
      const verdict = (positional[3] || strFlag(flags, "verdict") || "").toLowerCase();
      if (
        !ref ||
        (verdict !== "scale" && verdict !== "pivot" && verdict !== "kill")
      ) {
        throw new Error(
          'Usage: dcl issue verdict <number-or-id> <scale|pivot|kill> (--learning "..." | --learning-file <md|->) [--close] [--closure-receipt "..."]',
        );
      }
      const learning = readTextOption(flags, "learning", "learning-file");
      if (!learning?.trim()) {
        throw new Error("dcl issue verdict requires --learning or --learning-file.");
      }
      assertNoShellMangledText(
        { learning },
        flags,
        `dcl issue verdict ${ref} ${verdict} --learning-file - <<'EOF'`,
      );
      const issueNum = Number(String(ref).replace(/^#/, ""));
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/experiment_verdict`, {
          body: {
            ...(Number.isInteger(issueNum) && issueNum > 0
              ? { issueNumber: issueNum }
              : { issueId: ref }),
            verdict,
            learning,
            closeIssue: boolFlag(flags, "close"),
            ...(strFlag(flags, "closure-receipt", "receipt")
              ? { closureReceipt: strFlag(flags, "closure-receipt", "receipt") }
              : {}),
            ...(allowRawBody ? { allowSuspiciousFormatting: true } : {}),
          },
        }),
      );
      return;
    }
    if (sub === "subscribe") {
      const ref = positional[2];
      if (!ref) {
        throw new Error("Usage: dcl issue subscribe <number-or-id>");
      }
      printJson(
        await apiCall(
          conn,
          `/api/projects/${p}/issues/${encodeURIComponent(ref)}/subscribe`,
          { method: "POST", body: {} },
        ),
      );
      return;
    }
    if (sub === "unsubscribe") {
      const ref = positional[2];
      if (!ref) {
        throw new Error("Usage: dcl issue unsubscribe <number-or-id>");
      }
      printJson(
        await apiCall(
          conn,
          `/api/projects/${p}/issues/${encodeURIComponent(ref)}/subscribe`,
          { method: "DELETE", body: {} },
        ),
      );
      return;
    }
    if (sub === "close") {
      const ref = positional[2];
      if (!ref) {
        throw new Error(
          "Usage: declare issue close <number-or-id> --summary ... --closure-receipt ...",
        );
      }
      const summary = readTextOption(flags, "summary", "summary-file");
      assertNoShellMangledText(
        { summary },
        flags,
        `dcl issue close ${ref} --summary-file - <<'EOF'`,
      );
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/close_issue`, {
          body: {
            issueId: ref,
            summary,
            closureReceipt: strFlag(flags, "closure-receipt", "receipt"),
            ...(allowRawBody ? { allowSuspiciousFormatting: true } : {}),
          },
        }),
      );
      return;
    }
  }

  if (cmd === "media") {
    if (sub === "list") {
      const qs = new URLSearchParams();
      if (strFlag(flags, "limit")) qs.set("limit", strFlag(flags, "limit")!);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      printJson(await apiCall(conn, `/api/projects/${p}/media${suffix}`));
      return;
    }
    if (sub === "upload") {
      const filePath = positional[2] || strFlag(flags, "file");
      if (!filePath) {
        throw new Error("Usage: dcl media upload <file-path> [--alt \"...\"] [--name \"...\"]");
      }
      printJson(
        await uploadMediaFile(conn, projectId, filePath, {
          alt: strFlag(flags, "alt"),
          name: strFlag(flags, "name"),
        }),
      );
      return;
    }
    if (sub === "download") {
      const rawRef = positional[2];
      if (!rawRef) {
        throw new Error("Usage: dcl media download <mediaId-or-url> [--output <path> | -o <path>]");
      }
      const shortOutIdx = positional.indexOf("-o");
      const shortOutPath =
        shortOutIdx >= 0 && positional[shortOutIdx + 1]
          ? positional[shortOutIdx + 1]
          : undefined;
      const explicitOut = strFlag(flags, "output", "out") || shortOutPath;
      const target = resolveMediaDownloadTarget(rawRef, projectId);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${conn.token}`,
      };
      if (conn.agentName) {
        headers["X-Declare-Agent"] = conn.agentName;
      }
      const res = await fetch(
        `${conn.url}/api/projects/${encodeURIComponent(target.projectId)}/media/${encodeURIComponent(target.mediaRef)}`,
        { headers },
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        let errMsg = `HTTP ${res.status}: ${errText.slice(0, 300)}`;
        try {
          const parsed = JSON.parse(errText) as { error?: unknown };
          if (parsed.error) errMsg = String(parsed.error);
        } catch {
          // keep text
        }
        throw new Error(errMsg);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const mimeType =
        (res.headers.get("content-type") ?? "application/octet-stream")
          .split(";")[0]
          .trim()
          .toLowerCase();
      const disp = res.headers.get("content-disposition") ?? "";
      const dispNameMatch = /filename="([^"]+)"/i.exec(disp);
      const filename = dispNameMatch?.[1] || `${target.mediaId}.${target.ext || CLI_MIME_TO_EXT[mimeType] || "bin"}`;
      const resolvedExt =
        target.ext ||
        CLI_MIME_TO_EXT[mimeType] ||
        (filename.includes(".") ? filename.split(".").pop()! : "bin");
      const outPath = explicitOut
        ? resolve(explicitOut)
        : join(tmpdir(), "declare-media", `${target.mediaId}.${resolvedExt}`);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, bytes);
      printJson({
        ok: true,
        id: target.mediaId,
        path: outPath,
        filename,
        mimeType,
        bytes: bytes.byteLength,
      });
      return;
    }
    if (sub === "delete") {
      const mediaRef = positional[2];
      if (!mediaRef) throw new Error("Usage: dcl media delete <mediaId>");
      printJson(
        await apiCall(
          conn,
          `/api/projects/${p}/media/${encodeURIComponent(mediaRef)}`,
          { method: "DELETE" },
        ),
      );
      return;
    }
  }

  if (cmd === "chat") {
    if (sub === "read" || sub === "list") {
      const targetUser = strFlag(flags, "user") ?? strFlag(flags, "user-email") ?? positional[2];
      const limit = strFlag(flags, "limit");
      const pending = boolFlag(flags, "pending");
      const qs = new URLSearchParams();
      if (targetUser) qs.set("user", targetUser);
      if (limit) qs.set("limit", limit);
      if (pending) qs.set("pending", "true");
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      try {
        printJson(await apiCall(conn, `/api/projects/${p}/agent/chat${suffix}`));
      } catch (err) {
        // Fallback for human-scoped tokens reading their own private chat
        const msg = err instanceof Error ? err.message : String(err);
        if (!targetUser && !pending && (msg.includes("403") || msg.includes("human_token"))) {
          const humanSuffix = limit ? `?limit=${encodeURIComponent(limit)}` : "";
          printJson(await apiCall(conn, `/api/projects/${p}/chat${humanSuffix}`));
          return;
        }
        throw err;
      }
      return;
    }
    if (sub === "reply") {
      const targetUser = strFlag(flags, "user") ?? strFlag(flags, "user-email") ?? positional[2];
      const bodyRes = resolveTextOption(flags, "body", "body-file", {
        stdinKey: "body-stdin",
      });
      const body = bodyRes.value ?? strFlag(flags, "text");
      if (!targetUser || !body?.trim()) {
        throw new Error(
          `Usage: dcl chat reply --user <email> (--body-file - <<'EOF' | --body '...')`,
        );
      }
      assertNoShellMangledText(
        { body },
        flags,
        `dcl chat reply --user ${targetUser} --body-file - <<'EOF'`,
      );
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/reply_chat`, {
          body: {
            userEmail: targetUser,
            body,
            ...(boolFlag(flags, "allow-raw-body")
              ? { allowSuspiciousFormatting: true }
              : {}),
          },
        }),
      );
      return;
    }
    if (sub === "send") {
      const bodyRes = resolveTextOption(flags, "body", "body-file", {
        stdinKey: "body-stdin",
      });
      const body = bodyRes.value ?? strFlag(flags, "text") ?? positional.slice(2).join(" ").trim();
      if (!body?.trim()) {
        throw new Error(
          `Usage: dcl chat send (--body-file - <<'EOF' | --body '...')`,
        );
      }
      printJson(
        await apiCall(conn, `/api/projects/${p}/chat`, {
          body: { body },
        }),
      );
      return;
    }
    throw new Error(SUBCOMMAND_HELP.chat.trim());
  }

  if (cmd === "lock") {
    if (sub === "list") {
      printJson(await apiCall(conn, `/api/projects/${p}/locks`));
      return;
    }
    const scope = positional[2] || strFlag(flags, "scope") || "project";
    if (sub === "acquire") {
      printJson(
        await apiCall(conn, `/api/projects/${p}/locks/acquire`, {
          body: {
            scope,
            ...(strFlag(flags, "note") ? { note: strFlag(flags, "note") } : {}),
            ...(strFlag(flags, "ttl") ? { ttlSeconds: Number(strFlag(flags, "ttl")) } : {}),
            ...(boolFlag(flags, "force") ? { force: true } : {}),
          },
        }),
      );
      return;
    }
    if (sub === "renew") {
      printJson(
        await apiCall(conn, `/api/projects/${p}/locks/renew`, {
          body: {
            scope,
            ...(strFlag(flags, "note") ? { note: strFlag(flags, "note") } : {}),
            ...(strFlag(flags, "ttl") ? { ttlSeconds: Number(strFlag(flags, "ttl")) } : {}),
          },
        }),
      );
      return;
    }
    if (sub === "release") {
      printJson(
        await apiCall(conn, `/api/projects/${p}/locks/release`, {
          body: {
            scope,
            ...(boolFlag(flags, "force") ? { force: true } : {}),
          },
        }),
      );
      return;
    }
  }

  if (cmd === "webhook") {
    if (sub === "list") {
      printJson(await apiCall(conn, `/api/projects/${p}/webhooks`));
      return;
    }
    if (sub === "create") {
      const filterCode = readTextOption(flags, "filter", "filter-file");
      const decisionPrompt = readTextOption(
        flags,
        "decision-prompt",
        "decision-prompt-file",
      );
      const rawThreshold = strFlag(flags, "decision-threshold");
      const decisionThreshold =
        rawThreshold !== undefined ? Number(rawThreshold) : undefined;
      if (
        decisionThreshold !== undefined &&
        (!Number.isFinite(decisionThreshold) ||
          decisionThreshold < 0 ||
          decisionThreshold > 1)
      ) {
        throw new Error("--decision-threshold must be a number between 0 and 1.");
      }
      printJson(
        await apiCall(conn, `/api/projects/${p}/webhooks`, {
          body: {
            name: strFlag(flags, "name"),
            ...(filterCode ? { filterCode } : {}),
            ...(decisionPrompt ? { decisionPrompt } : {}),
            ...(decisionThreshold !== undefined ? { decisionThreshold } : {}),
            ...(strFlag(flags, "secret") ? { secretName: strFlag(flags, "secret") } : {}),
            ...(strFlag(flags, "sig-header")
              ? { signatureHeader: strFlag(flags, "sig-header") }
              : {}),
          },
        }),
      );
      return;
    }
    if (sub === "update") {
      const webhookId = positional[2];
      if (!webhookId) {
        throw new Error(
          "Usage: declare webhook update <webhookId> [--name <name>] [--filter-file <file.ss> | --clear-filter] [--decision-prompt '...' | --decision-prompt-file <file> | --clear-decision-prompt] [--decision-threshold <0..1> | --clear-decision-threshold]",
        );
      }
      const filterCode = boolFlag(flags, "clear-filter")
        ? null
        : readTextOption(flags, "filter", "filter-file");
      const decisionPrompt = boolFlag(flags, "clear-decision-prompt")
        ? null
        : readTextOption(flags, "decision-prompt", "decision-prompt-file");
      const rawThreshold = strFlag(flags, "decision-threshold");
      const decisionThreshold = boolFlag(flags, "clear-decision-threshold")
        ? null
        : rawThreshold !== undefined
          ? Number(rawThreshold)
          : undefined;
      if (
        decisionThreshold !== undefined &&
        decisionThreshold !== null &&
        (!Number.isFinite(decisionThreshold) ||
          decisionThreshold < 0 ||
          decisionThreshold > 1)
      ) {
        throw new Error("--decision-threshold must be a number between 0 and 1.");
      }
      const name = strFlag(flags, "name");
      const secretName = strFlag(flags, "secret");
      const signatureHeader = strFlag(flags, "sig-header");
      printJson(
        await apiCall(
          conn,
          `/api/projects/${p}/webhooks/${encodeURIComponent(webhookId)}`,
          {
            method: "PATCH",
            body: {
              ...(name !== undefined ? { name } : {}),
              ...(filterCode !== undefined ? { filterCode } : {}),
              ...(decisionPrompt !== undefined ? { decisionPrompt } : {}),
              ...(decisionThreshold !== undefined ? { decisionThreshold } : {}),
              ...(secretName !== undefined ? { secretName } : {}),
              ...(signatureHeader !== undefined ? { signatureHeader } : {}),
            },
          },
        ),
      );
      return;
    }
    if (sub === "delete") {
      const webhookId = positional[2];
      if (!webhookId) throw new Error("Usage: declare webhook delete <webhookId>");
      printJson(
        await apiCall(
          conn,
          `/api/projects/${p}/webhooks/${encodeURIComponent(webhookId)}`,
          { method: "DELETE" },
        ),
      );
      return;
    }
  }

  if (cmd === "schedule") {
    if (sub === "list") {
      printJson(await apiCall(conn, `/api/projects/${p}/schedules`));
      return;
    }
    if (sub === "create") {
      printJson(
        await apiCall(conn, `/api/projects/${p}/schedules`, {
          body: buildScheduleCreateBody(flags),
        }),
      );
      return;
    }
    if (sub === "delete") {
      const scheduleId = positional[2];
      if (!scheduleId) throw new Error("Usage: declare schedule delete <scheduleId>");
      printJson(
        await apiCall(
          conn,
          `/api/projects/${p}/schedules/${encodeURIComponent(scheduleId)}`,
          { method: "DELETE" },
        ),
      );
      return;
    }
  }

  if (cmd === "highlight") {
    if (sub === "list") {
      const qs = new URLSearchParams();
      if (strFlag(flags, "limit")) qs.set("limit", strFlag(flags, "limit")!);
      if (boolFlag(flags, "feed")) qs.set("feed", "true");
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      printJson(await apiCall(conn, `/api/projects/${p}/highlights${suffix}`));
      return;
    }
    if (sub === "delete") {
      const id = positional[2];
      if (!id) throw new Error("Usage: dcl highlight delete <highlightId>");
      printJson(
        await apiCall(
          conn,
          `/api/projects/${p}/highlights/${encodeURIComponent(id)}`,
          { method: "DELETE" },
        ),
      );
      return;
    }
    const tldrRes = resolveTextOption(flags, "tldr", "tldr-file");
    if (
      tldrRes.source === "stdin" &&
      (boolFlag(flags, "body-stdin") ||
        strFlag(flags, "body-file") === "-" ||
        strFlag(flags, "body") === "-")
    ) {
      throw new Error(
        "Cannot read both --tldr-file and --body-file from stdin (-). Pass only one.",
      );
    }
    const bodyRes = resolveTextOption(flags, "body", "body-file", {
      stdinKey: "body-stdin",
    });
    const tldrText = tldrRes.value;
    const bodyText = bodyRes.value;
    const posText = positional.slice(1).join(" ").trim();
    const resolvedTldr = (tldrText ?? bodyText ?? posText).trim();
    const explicitTitle =
      strFlag(flags, "title") ??
      (tldrText !== undefined || bodyText !== undefined
        ? posText || undefined
        : undefined);
    if (!resolvedTldr) {
      throw new Error(
        'Usage: dcl highlight "<tweet-length tldr>" [--kind update|highlight|lowlight|fix|campaign|thesis|change|milestone] [--badge "..."] [--title "..."] [--issue N] [--doc-version N] [--event-ids id1,id2] [--metric \'<json>\'] [--link <url>] [--link-label "..."]',
      );
    }
    assertNoShellMangledText(
      { title: explicitTitle, tldr: resolvedTldr },
      flags,
      "dcl highlight --body-file - <<'EOF'",
    );
    const rawEventIds = strFlag(flags, "event-ids");
    const eventIds = rawEventIds
      ? rawEventIds
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const rawMetric = strFlag(flags, "metric");
    let metric: Record<string, unknown> | undefined;
    if (rawMetric) {
      let parsedMetric: unknown;
      try {
        parsedMetric = JSON.parse(rawMetric);
      } catch {
        throw new Error("Invalid --metric JSON");
      }
      if (
        !parsedMetric ||
        typeof parsedMetric !== "object" ||
        Array.isArray(parsedMetric)
      ) {
        throw new Error("--metric must be a JSON object");
      }
      metric = parsedMetric as Record<string, unknown>;
    }
    const mediaArg = strFlag(flags, "media");
    const resolvedHighlightMedia = mediaArg
      ? await resolveMediaOption(
          conn,
          projectId,
          mediaArg,
          strFlag(flags, "media-alt", "alt"),
        )
      : null;
    printJson(
      await apiCall(conn, `/api/projects/${p}/highlights`, {
        body: {
          tldr: resolvedTldr,
          ...(explicitTitle ? { title: explicitTitle } : {}),
          ...(strFlag(flags, "kind") ? { kind: strFlag(flags, "kind") } : {}),
          ...(strFlag(flags, "badge") ? { badge: strFlag(flags, "badge") } : {}),
          ...(strFlag(flags, "issue") ? { issueNumber: strFlag(flags, "issue") } : {}),
          ...(strFlag(flags, "doc-version")
            ? { docVersion: strFlag(flags, "doc-version") }
            : {}),
          ...(eventIds && eventIds.length > 0 ? { eventIds } : {}),
          ...(metric ? { metric } : {}),
          ...(strFlag(flags, "link") ? { linkUrl: strFlag(flags, "link") } : {}),
          ...(strFlag(flags, "link-label")
            ? { linkLabel: strFlag(flags, "link-label") }
            : {}),
          ...(resolvedHighlightMedia
            ? {
                mediaUrl: resolvedHighlightMedia.url,
                ...(resolvedHighlightMedia.mimeType
                  ? { mediaMime: resolvedHighlightMedia.mimeType }
                  : {}),
                ...(resolvedHighlightMedia.alt
                  ? { mediaAlt: resolvedHighlightMedia.alt }
                  : {}),
              }
            : {}),
          ...(allowRawBody ? { allowSuspiciousFormatting: true } : {}),
        },
      }),
    );
    return;
  }

  if (cmd === "movie") {
    if (sub === "material") {
      printJson(await apiCall(conn, `/api/projects/${p}/agent/read_movie_material`, { body: {} }));
      return;
    }
    if (sub === "save") {
      const file = strFlag(flags, "file");
      if (!file) throw new Error("Usage: declare movie save --file <highlights.json>");
      const payload = JSON.parse(readFileSync(resolve(file), "utf8")) as Record<string, unknown>;
      printJson(await apiCall(conn, `/api/projects/${p}/agent/save_movie_highlights`, { body: payload }));
      return;
    }
  }

  if (cmd === "finish") {
    const summary =
      readTextOption(flags, "summary", "summary-file") ?? "Completed review";
    assertNoShellMangledText(
      { summary },
      flags,
      "dcl finish --summary-file - <<'EOF'",
    );
    const activeRaw = strFlag(flags, "active-issues");
    const activeIssueNumbers = activeRaw
      ? activeRaw
          .split(",")
          .map((s) => Number(s.trim().replace(/^#/, "")))
          .filter((n) => Number.isInteger(n) && n > 0)
      : [];
    printJson(
      await apiCall(conn, `/api/projects/${p}/agent/finish_cycle`, {
        body: {
          summary,
          activeIssueNumbers,
          ...(allowRawBody ? { allowSuspiciousFormatting: true } : {}),
        },
      }),
    );
    return;
  }

  throw new Error(`Unknown command: ${positional.join(" ")}. Run \`declare help\`.`);
};

if (import.meta.main) {
  main().catch((err) => {
    if (err instanceof WatchSetupCancelledError) {
      process.exit(130);
    }
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
