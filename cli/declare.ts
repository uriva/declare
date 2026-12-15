#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

interface CliConfig {
  url: string;
  token: string;
  defaultProjectId?: string;
}

interface WatchProjectState {
  harness?: SupportedHarness;
  threadId?: string;
  lastEventId: number;
}

type WatchStateMap = Record<string, WatchProjectState>;

const CONFIG_DIR = join(homedir(), ".config", "declare");
const CONFIG_PATH = join(CONFIG_DIR, "config.json");
const WATCH_STATE_PATH = join(CONFIG_DIR, "watch-state.json");

const loadConfig = (): Partial<CliConfig> => {
  try {
    if (!existsSync(CONFIG_PATH)) return {};
    return JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as Partial<CliConfig>;
  } catch {
    return {};
  }
};

const saveConfig = (cfg: CliConfig): void => {
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(CONFIG_PATH, `${JSON.stringify(cfg, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    chmodSync(CONFIG_PATH, 0o600);
  } catch {
    // ignore on platforms without POSIX chmod
  }
};

const loadWatchState = (): WatchStateMap => {
  try {
    if (!existsSync(WATCH_STATE_PATH)) return {};
    return JSON.parse(readFileSync(WATCH_STATE_PATH, "utf8")) as WatchStateMap;
  } catch {
    return {};
  }
};

const saveWatchState = (state: WatchStateMap): void => {
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(WATCH_STATE_PATH, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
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

const resolveConnection = (flags: Record<string, string | boolean>) => {
  const saved = loadConfig();
  const url = (
    strFlag(flags, "url") ||
    process.env.DECLARE_URL ||
    saved.url ||
    ""
  ).replace(/\/+$/, "");
  const token =
    strFlag(flags, "token") || process.env.DECLARE_TOKEN || saved.token || "";
  const projectId =
    strFlag(flags, "project", "project-id") ||
    process.env.DECLARE_PROJECT ||
    saved.defaultProjectId ||
    "";
  const agentName =
    strFlag(flags, "as", "agent", "agent-name") ||
    process.env.DECLARE_AGENT ||
    undefined;

  if (!url) {
    throw new Error(
      "Missing declare server URL. Run `dcl login --url https://... --token dcl_...` or set DECLARE_URL.",
    );
  }
  if (!token) {
    throw new Error(
      "Missing API token. Run `dcl login --url https://... --token dcl_...` or set DECLARE_TOKEN.",
    );
  }
  return { url, token, projectId, agentName };
};

const requireProjectId = (projectId: string): string => {
  if (!projectId) {
    throw new Error(
      "Project ID is required. Pass --project <id>, set DECLARE_PROJECT, or configure a default in `dcl login --project <id>`.",
    );
  }
  return projectId;
};

const apiCall = async <T = unknown>(
  conn: { url: string; token: string; agentName?: string },
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<T> => {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${conn.token}`,
    "Content-Type": "application/json",
  };
  if (conn.agentName) {
    headers["X-Declare-Agent"] = conn.agentName;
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

const readTextOption = (
  flags: Record<string, string | boolean>,
  textKey: string,
  fileKey: string,
): string | undefined => {
  const filePath = strFlag(flags, fileKey);
  if (filePath) {
    return readFileSync(resolve(filePath), "utf8");
  }
  return strFlag(flags, textKey);
};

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
  createdAt: number;
}

export const resolveSkillPath = (): string => {
  const installed = join(homedir(), ".agents", "skills", "declare", "SKILL.md");
  if (existsSync(installed)) return installed;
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
  },
): string => {
  const lines = events.map(
    (e) => `- [#${e.id} ${e.kind}] (${e.actor}) ${e.summary}`,
  );
  const base = [
    `New activity in declare (project ${projectId}):`,
    ...lines,
    "",
    `Run \`dcl state --project ${projectId}\`, inspect active locks, webhooks, and schedules, and handle these updates following the \`declare\` skill.`,
  ];

  if (!options?.isNewThread) {
    return base.join("\n");
  }

  const skillPath = options.skillPath ?? resolveSkillPath();
  if (options.inlineSkillText) {
    return [
      `You are the coordinator agent (\`claire\`) for project \`${projectId}\`.`,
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
    `You are the coordinator agent (\`claire\`) for project \`${projectId}\`.`,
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

const findExecutable = (bin: string): string | null => {
  const bunGlobal = (globalThis as { Bun?: { which?: (cmd: string) => string | null } }).Bun;
  if (bunGlobal?.which) {
    return bunGlobal.which(bin) ?? null;
  }
  const pathEnv = process.env.PATH || "";
  const sep = process.platform === "win32" ? ";" : ":";
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  for (const dir of pathEnv.split(sep)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir, `${bin}${ext}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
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

export const extractThreadId = (stdout: string): string | null => {
  const trimmed = stdout.trim();
  if (!trimmed) return null;

  const pickId = (obj: unknown): string | null => {
    if (!obj || typeof obj !== "object") return null;
    const rec = obj as Record<string, unknown>;
    for (const key of [
      "conversation_id",
      "conversationId",
      "session_id",
      "sessionId",
      "sessionID",
      "thread_id",
      "threadId",
      "id",
    ]) {
      const val = rec[key];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
    return null;
  };

  try {
    const parsed = JSON.parse(trimmed);
    const found = pickId(parsed);
    if (found) return found;
  } catch {
    // try JSONL lines (e.g. codex exec --json, opencode run --format json)
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const parsed = JSON.parse(lines[i]);
      const found = pickId(parsed);
      if (found) return found;
    } catch {
      // ignore non-JSON line
    }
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
  worktree?: string;
}): { bin: string; args: string[]; stdin?: string } => {
  const { harness, cwd, prompt, threadId, worktree } = opts;
  switch (harness) {
    case "agy": {
      const args = [
        "--dangerously-skip-permissions",
        "--output-format",
        "json",
      ];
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
        "json",
        "--permission-mode",
        "bypassPermissions",
      ];
      if (threadId) {
        args.push("--resume", threadId);
      }
      return { bin: "claude", args };
    }
    case "codex": {
      const args = threadId
        ? ["exec", "resume", threadId, "--json", "--full-auto", "-"]
        : ["exec", "--json", "--full-auto", "-"];
      return { bin: "codex", args, stdin: prompt };
    }
    case "gemini": {
      const args = ["-p", prompt, "--output-format", "json", "--yolo"];
      if (threadId) {
        args.push("--resume", threadId);
      }
      return { bin: "gemini", args };
    }
    case "opencode": {
      const args = ["run", "--format", "json", "--auto"];
      if (threadId) {
        args.push("--session", threadId);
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

const runHarnessProcess = async (opts: {
  bin: string;
  args: string[];
  cwd: string;
  stdin?: string;
}): Promise<{ stdout: string; stderr: string }> => {
  const resolvedBin = findExecutable(opts.bin) ?? opts.bin;
  const isWinCmd =
    process.platform === "win32" && /\.(cmd|bat)$/i.test(resolvedBin);
  const spawnBin = isWinCmd ? "cmd.exe" : resolvedBin;
  const spawnArgs = isWinCmd ? ["/c", resolvedBin, ...opts.args] : opts.args;

  return await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(spawnBin, spawnArgs, {
      cwd: opts.cwd,
      stdio: [opts.stdin !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += String(chunk);
    });
    child.on("error", rejectPromise);
    child.on("close", (code) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr });
      } else {
        const detail = (stderr.trim() || stdout.trim()).slice(0, 600);
        rejectPromise(
          new Error(
            `${opts.bin} exited with code ${code}${detail ? `: ${detail}` : ""}`,
          ),
        );
      }
    });
    if (opts.stdin !== undefined && child.stdin) {
      child.stdin.write(opts.stdin);
      child.stdin.end();
    }
  });
};

const detectHarnessJsonError = (stdout: string): string | null => {
  const lines = stdout.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let lastError: string | null = null;
  let sawSuccess = false;
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      if (parsed.status === "SUCCESS" || parsed.type === "text") {
        sawSuccess = true;
      }
      if (parsed.status === "ERROR" && typeof parsed.error === "string") {
        lastError = parsed.error;
      } else if (parsed.type === "error" && parsed.error && typeof parsed.error === "object") {
        const msg = (parsed.error as Record<string, unknown>).message;
        if (typeof msg === "string" && msg.trim()) lastError = msg.trim();
      }
    } catch {
      // ignore non-JSON line
    }
  }
  return !sawSuccess && lastError ? lastError : null;
};

const dispatchToHarness = async (opts: {
  harness: SupportedHarness;
  cwd: string;
  threadId?: string;
  worktree?: string;
  prompt: string;
}): Promise<string | undefined> => {
  const inv = buildHarnessInvocation(opts);
  const { stdout } = await runHarnessProcess({
    bin: inv.bin,
    args: inv.args,
    cwd: opts.cwd,
    stdin: inv.stdin,
  });
  const jsonErr = detectHarnessJsonError(stdout);
  if (jsonErr) {
    throw new Error(`${opts.harness} error: ${jsonErr}`);
  }
  const id = extractThreadId(stdout) ?? opts.threadId;
  return id || undefined;
};

const dispatchToCustomCmd = async (opts: {
  cmd: string;
  cwd: string;
  projectId: string;
  events: WakeEventMsg[];
  prompt: string;
}): Promise<void> => {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn("sh", ["-lc", opts.cmd], {
      cwd: opts.cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        DECLARE_PROJECT: opts.projectId,
        DECLARE_WAKE_PROMPT: opts.prompt,
        DECLARE_EVENTS_JSON: JSON.stringify(opts.events),
      },
    });
    child.on("error", rejectPromise);
    child.on("exit", (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`Custom command exited with code ${code}`));
    });
  });
};

interface WatchSingleProjectOpts {
  conn: { url: string; token: string; agentName?: string };
  projectId: string;
  projectLabel: string;
  harness: SupportedHarness | null;
  customCmd?: string;
  cwd: string;
  worktree?: string;
  debounceMs: number;
  explicitThreadId?: string;
  resetThread: boolean;
  takeoverOnConnect: boolean;
  skillPath: string;
  inlineSkillText: string | null;
  stateMap: WatchStateMap;
  signal: AbortSignal;
  throwOnConflict: boolean;
}

const sleepWithAbort = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolvePromise) => {
    if (signal.aborted) {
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
    harness,
    customCmd,
    cwd,
    worktree,
    debounceMs,
    explicitThreadId,
    resetThread,
    skillPath,
    inlineSkillText,
    stateMap,
    signal,
    throwOnConflict,
  } = opts;
  let takeoverOnConnect = opts.takeoverOnConnect;
  const prefix = `[dcl watch:${projectLabel}]`;

  const projectState: WatchProjectState = stateMap[projectId] ?? {
    lastEventId: 0,
  };
  if (harness && projectState.harness && projectState.harness !== harness) {
    delete projectState.threadId;
  }
  if (harness) projectState.harness = harness;
  if (explicitThreadId) projectState.threadId = explicitThreadId;
  if (resetThread) delete projectState.threadId;

  let pendingEvents: WakeEventMsg[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let flushing = false;
  let stopped = false;
  let consecutiveFailures = 0;

  const stopLocal = () => {
    stopped = true;
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };
  signal.addEventListener("abort", stopLocal, { once: true });

  const flushBatch = async () => {
    if (stopped || flushing || pendingEvents.length === 0) return;
    flushing = true;
    const batch = pendingEvents;
    pendingEvents = [];
    const isNewThread = !projectState.threadId;
    const prompt = buildWakePrompt(projectId, batch, {
      isNewThread,
      skillPath,
      inlineSkillText,
    });
    try {
      const maxId = batch[batch.length - 1].id;
      const startedAt = Date.now();
      process.stderr.write(
        `${prefix} waking ${customCmd ? "custom cmd" : harness} with ${batch.length} event(s) (up to #${maxId})...\n`,
      );
      if (customCmd) {
        await dispatchToCustomCmd({
          cmd: customCmd,
          cwd,
          projectId,
          events: batch,
          prompt,
        });
      } else if (harness) {
        const nextThreadId = await dispatchToHarness({
          harness,
          cwd,
          threadId: projectState.threadId,
          worktree,
          prompt,
        });
        if (nextThreadId && nextThreadId !== projectState.threadId) {
          projectState.threadId = nextThreadId;
          process.stderr.write(
            `${prefix} bound -> ${harness} thread ${nextThreadId}\n`,
          );
        }
      }
      consecutiveFailures = 0;
      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
      process.stderr.write(
        `${prefix} turn finished in ${elapsedSec}s (up to #${maxId})\n`,
      );
      projectState.lastEventId = Math.max(projectState.lastEventId, maxId);
      stateMap[projectId] = projectState;
      saveWatchState(stateMap);
      await apiCall(conn, `/api/projects/${encodeURIComponent(projectId)}/events/ack`, {
        body: { eventId: projectState.lastEventId },
      }).catch(() => {});
    } catch (err) {
      consecutiveFailures += 1;
      process.stderr.write(
        `${prefix} dispatch failed: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      pendingEvents = [...batch, ...pendingEvents];
    } finally {
      flushing = false;
      if (pendingEvents.length > 0 && !stopped && !signal.aborted) {
        const delay =
          consecutiveFailures > 0
            ? Math.min(60_000, Math.max(debounceMs, 5_000) * 2 ** (consecutiveFailures - 1))
            : debounceMs;
        scheduleFlush(delay);
      }
    }
  };

  const scheduleFlush = (delayMs = debounceMs) => {
    if (stopped || signal.aborted) return;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushBatch();
    }, delayMs);
  };

  process.stderr.write(
    `${prefix} attached (${
      customCmd
        ? "custom cmd"
        : projectState.threadId
          ? `${harness}, thread ${projectState.threadId}`
          : `${harness}, auto-thread`
    })\n`,
  );

  const watcherId = `${hostname()}-${projectId}`.slice(0, 120);
  const watcherLabel = conn.agentName || hostname();
  let retryMs = 1_500;

  while (!stopped && !signal.aborted) {
    try {
      const streamParams = new URLSearchParams({
        watcherId,
        watcherLabel,
      });
      if (takeoverOnConnect) {
        streamParams.set("takeover", "true");
      }
      if (projectState.lastEventId > 0) {
        streamParams.set("afterId", String(projectState.lastEventId));
      }
      const res = await fetch(
        `${conn.url}/api/projects/${encodeURIComponent(projectId)}/events/stream?${streamParams.toString()}`,
        {
          signal,
          headers: {
            Authorization: `Bearer ${conn.token}`,
            Accept: "text/event-stream",
            "X-Declare-Agent": watcherLabel,
            ...(projectState.lastEventId > 0
              ? { "Last-Event-ID": String(projectState.lastEventId) }
              : {}),
          },
        },
      );
      if (res.status === 409) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          `CONFLICT: ${errBody.error || "Another agent is already connected. Pass --takeover to replace it."}`,
        );
      }
      if (!res.ok || !res.body) {
        throw new Error(`SSE HTTP ${res.status}`);
      }
      takeoverOnConnect = false;
      retryMs = 1_500;

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "message";
      let currentData: string[] = [];

      const handleFrame = () => {
        if (currentData.length === 0) return;
        const raw = currentData.join("\n");
        currentData = [];
        const evName = currentEvent;
        currentEvent = "message";

        try {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (evName === "evicted") {
            stopLocal();
            process.stderr.write(
              `${prefix} disconnected: ${String(parsed.reason ?? "another watcher took over")}\n`,
            );
            return;
          }
          if (evName === "connected") {
            const latestId = Number(parsed.latestId ?? 0);
            if (latestId > projectState.lastEventId) {
              projectState.lastEventId = latestId;
              stateMap[projectId] = projectState;
              saveWatchState(stateMap);
            }
            return;
          }
          if (evName === "wake") {
            const wake = parsed as unknown as WakeEventMsg;
            if (wake.id > projectState.lastEventId) {
              if (!pendingEvents.some((p) => p.id === wake.id)) {
                pendingEvents.push(wake);
                scheduleFlush();
              }
            }
          }
        } catch {
          // ignore malformed SSE data
        }
      };

      while (!stopped && !signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl = buffer.indexOf("\n");
        while (nl !== -1) {
          const line = buffer.slice(0, nl).replace(/\r$/, "");
          buffer = buffer.slice(nl + 1);
          if (line === "") {
            handleFrame();
          } else if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            currentData.push(line.slice(5).trim());
          }
          nl = buffer.indexOf("\n");
        }
      }
    } catch (err) {
      if (stopped || signal.aborted) break;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith("CONFLICT: ")) {
        const cleanMsg = msg.slice("CONFLICT: ".length);
        if (throwOnConflict) {
          throw new Error(cleanMsg);
        }
        process.stderr.write(`${prefix} skipped: ${cleanMsg}\n`);
        return;
      }
      process.stderr.write(
        `${prefix} stream disconnected (${msg}), reconnecting in ${Math.round(retryMs / 1000)}s...\n`,
      );
      await sleepWithAbort(retryMs, signal);
      retryMs = Math.min(30_000, Math.round(retryMs * 1.6));
    }
  }
};

const runWatchLoop = async (
  conn: { url: string; token: string; projectId: string; agentName?: string },
  flags: Record<string, string | boolean>,
): Promise<void> => {
  const debounceMs = Math.max(
    0,
    Math.round((Number(strFlag(flags, "debounce")) || 5) * 1000),
  );
  const cwd = resolve(strFlag(flags, "cwd") || process.cwd());
  const worktree = strFlag(flags, "worktree");
  const customCmd = strFlag(flags, "cmd");
  const requestedHarness = strFlag(flags, "harness") || process.env.DECLARE_HARNESS;
  const harness = customCmd ? null : detectHarness(requestedHarness);
  if (!customCmd && !harness) {
    throw new Error(
      `No supported agent CLI found on PATH (checked: ${HARNESS_ORDER.join(", ")}). Install one of them (e.g. agy, claude, codex, gemini, opencode, or t3) or pass --cmd "<command>".`,
    );
  }
  if (harness && !findExecutable(harness)) {
    throw new Error(
      `Selected harness "${harness}" was not found on PATH. Install "${harness}" or pass --harness auto / --cmd "<command>".`,
    );
  }
  const explicitThreadId = strFlag(flags, "thread");
  const resetThread = boolFlag(flags, "new-thread");
  const inlineSkill = boolFlag(flags, "inline-skill");
  const takeoverOnConnect = boolFlag(flags, "takeover", "force");
  const skillPath = resolveSkillPath();
  const inlineSkillText =
    inlineSkill && existsSync(skillPath) ? readFileSync(skillPath, "utf8") : null;
  const stateMap = loadWatchState();

  const rootController = new AbortController();
  const attachedWatcherIds = new Map<string, string>();
  let shuttingDown = false;
  const disconnectAll = async () => {
    const entries = Array.from(attachedWatcherIds.entries());
    if (entries.length === 0) return;
    await Promise.all(
      entries.map(([pid, wid]) =>
        apiCall(conn, `/api/projects/${encodeURIComponent(pid)}/events/disconnect`, {
          body: { watcherId: wid },
        }).catch(() => {}),
      ),
    );
  };
  const onStop = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stderr.write("\n[dcl watch] stopping...\n");
    rootController.abort();
    const forceExit = setTimeout(() => process.exit(0), 1_500);
    forceExit.unref();
    void disconnectAll().finally(() => {
      clearTimeout(forceExit);
      process.exit(0);
    });
  };
  process.on("SIGINT", onStop);
  process.on("SIGTERM", onStop);

  // Only restrict to a single project when explicitly requested via --project or DECLARE_PROJECT
  const explicitProjectId = (
    strFlag(flags, "project", "p") ||
    process.env.DECLARE_PROJECT ||
    ""
  ).trim();

  if (explicitProjectId && !boolFlag(flags, "all")) {
    attachedWatcherIds.set(
      explicitProjectId,
      `${hostname()}-${explicitProjectId}`.slice(0, 120),
    );
    process.stderr.write(
      `[dcl watch] connecting to ${conn.url} (harness: ${customCmd ? "custom cmd" : harness})\n`,
    );
    await watchSingleProject({
      conn,
      projectId: explicitProjectId,
      projectLabel: explicitProjectId,
      harness,
      customCmd,
      cwd,
      worktree,
      debounceMs,
      explicitThreadId,
      resetThread,
      takeoverOnConnect,
      skillPath,
      inlineSkillText,
      stateMap,
      signal: rootController.signal,
      throwOnConflict: true,
    });
    return;
  }

  process.stderr.write(
    `[dcl watch] watching all active projects at ${conn.url} (harness: ${customCmd ? "custom cmd" : harness})\n`,
  );

  const activeWatchers = new Map<
    string,
    { label: string; controller: AbortController }
  >();
  let warnedEmpty = false;

  const syncProjects = async () => {
    if (rootController.signal.aborted) return;
    try {
      const res = (await apiCall(conn, "/api/projects")) as {
        projects?: Array<{ id: string; slug?: string; name?: string; status?: string }>;
      };
      const activeProjects = (res.projects ?? []).filter(
        (p) => (p.status ?? "active") === "active",
      );
      const activeIds = new Set(activeProjects.map((p) => p.id));

      for (const [pid, entry] of activeWatchers.entries()) {
        if (!activeIds.has(pid)) {
          process.stderr.write(`[dcl watch] detached ${entry.label} (${pid})\n`);
          entry.controller.abort();
          activeWatchers.delete(pid);
          const wid = attachedWatcherIds.get(pid);
          attachedWatcherIds.delete(pid);
          if (wid) {
            void apiCall(conn, `/api/projects/${encodeURIComponent(pid)}/events/disconnect`, {
              body: { watcherId: wid },
            }).catch(() => {});
          }
        }
      }

      for (const proj of activeProjects) {
        if (activeWatchers.has(proj.id)) continue;
        const label = proj.slug || proj.name || proj.id;
        const controller = new AbortController();
        rootController.signal.addEventListener("abort", () => controller.abort(), {
          once: true,
        });
        activeWatchers.set(proj.id, { label, controller });
        attachedWatcherIds.set(proj.id, `${hostname()}-${proj.id}`.slice(0, 120));
        void watchSingleProject({
          conn,
          projectId: proj.id,
          projectLabel: label,
          harness,
          customCmd,
          cwd,
          worktree,
          debounceMs,
          explicitThreadId: undefined,
          resetThread,
          takeoverOnConnect,
          skillPath,
          inlineSkillText,
          stateMap,
          signal: controller.signal,
          throwOnConflict: false,
        }).finally(() => {
          const cur = activeWatchers.get(proj.id);
          if (cur?.controller === controller) {
            activeWatchers.delete(proj.id);
            attachedWatcherIds.delete(proj.id);
          }
        });
      }

      if (activeProjects.length === 0) {
        if (!warnedEmpty) {
          warnedEmpty = true;
          process.stderr.write(
            "[dcl watch] no active projects found yet — polling every 30s for new projects...\n",
          );
        }
      } else {
        warnedEmpty = false;
      }
    } catch (err) {
      process.stderr.write(
        `[dcl watch] could not refresh projects list: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
  };

  await syncProjects();
  while (!rootController.signal.aborted) {
    await sleepWithAbort(30_000, rootController.signal);
    if (!rootController.signal.aborted) {
      await syncProjects();
    }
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
  const targetDir = resolve(
    strFlag(flags, "dir") || join(homedir(), ".agents", "skills", "declare"),
  );
  mkdirSync(targetDir, { recursive: true });
  const targetPath = join(targetDir, "SKILL.md");
  writeFileSync(targetPath, content, "utf8");
  process.stdout.write(`Installed declare skill to ${targetPath}\n`);
};

const HELP = `dcl — CLI for declare (declarative project control plane)

Usage:
  dcl login --url <url> --token <dcl_...> [--project <id>]
  dcl projects
  dcl state [--project <id>] [--full]
  dcl doc read [--page <name>] [--version <N>]
  dcl doc update (--file <md> | --use-proposed) --summary "..." --reason "..." [--base-version N] [--issue N]
  dcl issue read <number-or-id> [--include-proposed]
  dcl issue open --title "..." (--body "..." | --body-file <md>) [--assignee bot|human] [--assignee-email <email>] [--tag "..."] [--tag-color <color>] [--wait-hours <N>] [--parent <id>] [--proposed-doc-edit <file>] [--actions '<json>'] [--urgent]
  dcl issue comment <number-or-id> (--body "..." | --body-file <md>) [--reassign bot|human] [--assignee-email <email>] [--wait-hours <N>] [--receipt "..."] [--proposed-doc-edit <file>] [--actions '<json>'] [--urgent]
  dcl issue close <number-or-id> --summary "..." --closure-receipt "..."
  dcl lock list
  dcl lock acquire <scope> [--note "..."] [--ttl <sec>] [--force]
  dcl lock renew <scope> [--note "..."] [--ttl <sec>]
  dcl lock release <scope> [--force]
  dcl webhook list
  dcl webhook create --name <name> [--secret <VAULT_NAME> --sig-header <header>] [--filter-file <file.ss>]
  dcl webhook delete <webhookId>
  dcl schedule list
  dcl schedule create --name "..." --every <minutes> --prompt "..."
  dcl schedule delete <scheduleId>
  dcl movie material
  dcl movie save --file <highlights.json>
  dcl finish --summary "..." [--active-issues 1,2]
  dcl watch [--project <id>] [--harness auto|agy|claude|codex|gemini|opencode|t3] [--debounce 5] [--worktree <branch>] [--thread <id>] [--new-thread] [--takeover] [--inline-skill] [--cmd "<cmd>"]
  dcl skill install [--dir <path>]
`;

export const main = async (argv = process.argv.slice(2)): Promise<void> => {
  const { positional, flags } = parseArgs(argv);
  const cmd = positional[0];
  const sub = positional[1];

  if (!cmd || cmd === "help" || cmd === "-h" || boolFlag(flags, "help")) {
    process.stdout.write(HELP);
    return;
  }

  if (cmd === "skill" && sub === "install") {
    await installSkill(flags);
    return;
  }

  if (cmd === "login") {
    const url = strFlag(flags, "url")?.replace(/\/+$/, "");
    const token = strFlag(flags, "token");
    if (!url || !token) {
      throw new Error("Usage: dcl login --url <https://...> --token <dcl_...>");
    }
    const defaultProjectId = strFlag(flags, "project");
    saveConfig({
      url,
      token,
      ...(defaultProjectId ? { defaultProjectId } : {}),
    });
    process.stdout.write(`Saved declare credentials to ${CONFIG_PATH}\n`);
    return;
  }

  const conn = resolveConnection(flags);

  if (cmd === "projects") {
    const res = await apiCall(conn, "/api/projects");
    printJson(res);
    return;
  }

  if (cmd === "watch") {
    await runWatchLoop(conn, flags);
    return;
  }

  const projectId = requireProjectId(conn.projectId);
  const p = encodeURIComponent(projectId);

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
      const content = useProposedDocEdit
        ? undefined
        : readTextOption(flags, "content", "file");
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/update_document`, {
          body: {
            ...(content !== undefined ? { content } : {}),
            ...(useProposedDocEdit ? { useProposedDocEdit: true } : {}),
            summary: strFlag(flags, "summary"),
            reason: strFlag(flags, "reason"),
            ...(strFlag(flags, "base-version")
              ? { baseVersion: Number(strFlag(flags, "base-version")) }
              : {}),
            ...(strFlag(flags, "issue")
              ? { issueNumber: Number(strFlag(flags, "issue")) }
              : {}),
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
      if (boolFlag(flags, "include-proposed")) qs.set("includeProposedDocEdit", "true");
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      printJson(
        await apiCall(conn, `/api/projects/${p}/issues/${encodeURIComponent(ref)}${suffix}`),
      );
      return;
    }
    if (sub === "open") {
      const bodyText = readTextOption(flags, "body", "body-file") ?? "";
      const proposedDocEdit = strFlag(flags, "proposed-doc-edit")
        ? readFileSync(resolve(strFlag(flags, "proposed-doc-edit")!), "utf8")
        : undefined;
      const actionsRaw = strFlag(flags, "actions");
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/open_issue`, {
          body: {
            title: strFlag(flags, "title"),
            body: bodyText,
            kind: strFlag(flags, "kind") ?? "goal_blocker",
            assigneeType: strFlag(flags, "assignee") ?? "bot",
            ...(strFlag(flags, "assignee-email")
              ? { assigneeEmail: strFlag(flags, "assignee-email") }
              : {}),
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
            ...(boolFlag(flags, "urgent") ? { urgent: true } : {}),
          },
        }),
      );
      return;
    }
    if (sub === "comment") {
      const ref = positional[2];
      if (!ref) throw new Error("Usage: declare issue comment <number-or-id> --body ...");
      const bodyText = readTextOption(flags, "body", "body-file") ?? "";
      const proposedDocEdit = strFlag(flags, "proposed-doc-edit")
        ? readFileSync(resolve(strFlag(flags, "proposed-doc-edit")!), "utf8")
        : undefined;
      const actionsRaw = strFlag(flags, "actions");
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
            ...(boolFlag(flags, "urgent") ? { urgent: true } : {}),
          },
        }),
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
      printJson(
        await apiCall(conn, `/api/projects/${p}/agent/close_issue`, {
          body: {
            issueId: ref,
            summary: strFlag(flags, "summary"),
            closureReceipt: strFlag(flags, "closure-receipt", "receipt"),
          },
        }),
      );
      return;
    }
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
      printJson(
        await apiCall(conn, `/api/projects/${p}/webhooks`, {
          body: {
            name: strFlag(flags, "name"),
            ...(filterCode ? { filterCode } : {}),
            ...(strFlag(flags, "secret") ? { secretName: strFlag(flags, "secret") } : {}),
            ...(strFlag(flags, "sig-header")
              ? { signatureHeader: strFlag(flags, "sig-header") }
              : {}),
          },
        }),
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
          body: {
            name: strFlag(flags, "name"),
            prompt: strFlag(flags, "prompt"),
            intervalMinutes: Number(strFlag(flags, "every", "interval-minutes") ?? 60),
          },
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
          summary: strFlag(flags, "summary") ?? "Completed review",
          activeIssueNumbers,
        },
      }),
    );
    return;
  }

  throw new Error(`Unknown command: ${positional.join(" ")}. Run \`declare help\`.`);
};

if (import.meta.main) {
  main().catch((err) => {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
