import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HELP,
  installSkillFiles,
  resolveConnection,
  runLogin,
  runLoginCommand,
  syncSkillFromServer,
  type SkillSyncState,
} from "../cli/declare";
import {
  buildCliInstallPowerShellScript,
  buildCliInstallScript,
} from "../worker/lib/controlPlane";

const REPO_ROOT = resolve(__dirname, "..");

describe("CLI onboarding & Claude Code dual-path skill installation", () => {
  it("install.sh installs SKILL.md to both ~/.agents/skills/declare and ~/.claude/skills/declare", () => {
    const sh = buildCliInstallScript("https://declare.example.com/");
    expect(sh).toContain('SKILL_DIR="${DECLARE_SKILL_DIR:-$HOME/.agents/skills/declare}"');
    expect(sh).toContain(
      'CLAUDE_SKILL_DIR="${DECLARE_CLAUDE_SKILL_DIR:-$HOME/.claude/skills/declare}"',
    );
    expect(sh).toContain('cp "$SKILL_DIR/SKILL.md" "$CLAUDE_SKILL_DIR/SKILL.md"');

    if (process.platform === "win32") return;

    const root = mkdtempSync(join(tmpdir(), "declare-onboarding-sh-"));
    try {
      const installerPath = join(root, "install.sh");
      writeFileSync(installerPath, sh, "utf8");

      const syntax = spawnSync("sh", ["-n", installerPath], { encoding: "utf8" });
      expect(syntax.status, syntax.stderr).toBe(0);

      const stubBin = join(root, "stub-bin");
      mkdirSync(stubBin, { recursive: true });

      const mockCurl = join(stubBin, "curl");
      writeFileSync(
        mockCurl,
        `#!/usr/bin/env sh
set -eu
OUT=""
URL=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) OUT="$2"; shift 2 ;;
    -*) shift ;;
    *) URL="$1"; shift ;;
  esac
done
case "$URL" in
  */cli/dcl.ts)
    printf 'console.log("dcl stub")\\n' > "$OUT"
    ;;
  */cli/SKILL.md)
    printf -- '---\\nname: declare\\ndescription: test\\n---\\n# declare skill\\n' > "$OUT"
    ;;
  *)
    echo "unexpected url: $URL" >&2
    exit 1
    ;;
esac
`,
        "utf8",
      );
      chmodSync(mockCurl, 0o755);

      const mockBun = join(stubBin, "bun");
      writeFileSync(mockBun, "#!/usr/bin/env sh\necho bun-stub\n", "utf8");
      chmodSync(mockBun, 0o755);

      const fakeHome = join(root, "home");
      mkdirSync(fakeHome, { recursive: true });

      const res = spawnSync("sh", [installerPath], {
        encoding: "utf8",
        env: {
          HOME: fakeHome,
          PATH: `${stubBin}:/usr/bin:/bin`,
          DECLARE_NO_MODIFY_PATH: "1",
          DECLARE_SKIP_BROWSE: "1",
        },
      });
      expect(res.status, res.stderr).toBe(0);

      const agentsSkillPath = join(fakeHome, ".agents", "skills", "declare", "SKILL.md");
      const claudeSkillPath = join(fakeHome, ".claude", "skills", "declare", "SKILL.md");
      expect(existsSync(agentsSkillPath)).toBe(true);
      expect(existsSync(claudeSkillPath)).toBe(true);
      expect(readFileSync(claudeSkillPath, "utf8")).toBe(
        readFileSync(agentsSkillPath, "utf8"),
      );
      expect(res.stdout).toContain(agentsSkillPath);
      expect(res.stdout).toContain(claudeSkillPath);
      expect(res.stdout).toContain(
        "1. Sign in at https://declare.example.com/#sign-in and create an agent token in Members",
      );
      expect(res.stdout).toContain(
        "2. dcl login --url https://declare.example.com --token <YOUR_TOKEN>   (or just run: dcl login)",
      );
      expect(res.stdout).toContain(
        "3. dcl watch   # interactive menu to choose harness, model, and projects",
      );

      // Same-dir override should succeed without cp self-copy error
      const sameDir = join(root, "same-skill-dir");
      const resSame = spawnSync("sh", [installerPath], {
        encoding: "utf8",
        env: {
          HOME: fakeHome,
          PATH: `${stubBin}:/usr/bin:/bin`,
          DECLARE_NO_MODIFY_PATH: "1",
          DECLARE_SKIP_BROWSE: "1",
          DECLARE_SKILL_DIR: sameDir,
          DECLARE_CLAUDE_SKILL_DIR: sameDir,
        },
      });
      expect(resSame.status, resSame.stderr).toBe(0);
      expect(existsSync(join(sameDir, "SKILL.md"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("install.ps1 installs SKILL.md to both .agents\\skills\\declare and .claude\\skills\\declare", () => {
    const ps1 = buildCliInstallPowerShellScript("https://declare.example.com/");
    expect(ps1).toContain(
      '$SkillDir = if ($env:DECLARE_SKILL_DIR) { $env:DECLARE_SKILL_DIR } else { Join-Path $env:USERPROFILE ".agents\\skills\\declare" }',
    );
    expect(ps1).toContain(
      '$ClaudeSkillDir = if ($env:DECLARE_CLAUDE_SKILL_DIR) { $env:DECLARE_CLAUDE_SKILL_DIR } else { Join-Path $env:USERPROFILE ".claude\\skills\\declare" }',
    );
    expect(ps1).toContain(
      "New-Item -ItemType Directory -Force -Path $ShareDir, $BinDir, $SkillDir, $ClaudeSkillDir | Out-Null",
    );
    expect(ps1).toContain(
      'Copy-Item -Force -Path (Join-Path $SkillDir "SKILL.md") -Destination (Join-Path $ClaudeSkillDir "SKILL.md")',
    );
    expect(ps1).toContain("Join-Path $ClaudeSkillDir 'SKILL.md'");
    expect(ps1).toContain(
      'Write-Host "  1. Sign in at $BaseUrl/#sign-in and create an agent token in Members"',
    );
    expect(ps1).toContain(
      'Write-Host "  2. dcl login --url $BaseUrl --token <YOUR_TOKEN>   (or just run: dcl login)"',
    );
    expect(ps1).toContain(
      'Write-Host "  3. dcl watch   # interactive menu to choose harness, model, and projects"',
    );
  });

  it("dcl skill install writes to both ~/.agents and ~/.claude by default, or single custom --dir", () => {
    const root = mkdtempSync(join(tmpdir(), "declare-skill-install-"));
    try {
      const sampleSkill = "---\nname: declare\ndescription: sample\n---\n# declare\n";
      const writtenDefault = installSkillFiles(sampleSkill, { homeDir: root });
      const agentsPath = join(root, ".agents", "skills", "declare", "SKILL.md");
      const claudePath = join(root, ".claude", "skills", "declare", "SKILL.md");
      expect(writtenDefault).toEqual([agentsPath, claudePath]);
      expect(readFileSync(agentsPath, "utf8")).toBe(sampleSkill);
      expect(readFileSync(claudePath, "utf8")).toBe(sampleSkill);

      const customDir = join(root, "custom-skills");
      const writtenCustom = installSkillFiles(sampleSkill, {
        homeDir: root,
        dir: customDir,
      });
      expect(writtenCustom).toEqual([join(customDir, "SKILL.md")]);
      expect(readFileSync(join(customDir, "SKILL.md"), "utf8")).toBe(sampleSkill);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("syncSkillFromServer mirrors updated SKILL.md to Claude Code skills directory", async () => {
    const root = mkdtempSync(join(tmpdir(), "declare-skill-mirror-"));
    try {
      const agentsPath = join(root, ".agents", "skills", "declare", "SKILL.md");
      const claudePath = join(root, ".claude", "skills", "declare", "SKILL.md");
      const validSkill = `---\nname: declare\ndescription: Declare skill\n---\n\n# declare\n\n${"x".repeat(240)}\n`;
      const state: SkillSyncState = { lastCheckedAt: 0, etag: null, revision: 0 };

      const res = await syncSkillFromServer({
        baseUrl: "https://declare.example.com",
        targetPath: agentsPath,
        mirrorPaths: [claudePath],
        state,
        force: true,
        fetchImpl: (async () =>
          new Response(validSkill, {
            status: 200,
            headers: { etag: '"v1"' },
          })) as typeof fetch,
      });

      expect(res).toEqual({ checked: true, updated: true });
      expect(readFileSync(agentsPath, "utf8")).toBe(validSkill);
      expect(readFileSync(claudePath, "utf8")).toBe(validSkill);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("dcl login credential verification", () => {
  it("verifies a valid agent token via GET /api/auth/me and saves config", async () => {
    const root = mkdtempSync(join(tmpdir(), "declare-login-agent-"));
    try {
      const configPath = join(root, "config.json");
      let seenUrl = "";
      let seenAuth = "";

      const result = await runLogin({
        url: "https://declare.example.com/",
        token: "dcl_test_agent_token",
        configPath,
        fetchImpl: (async (input, init) => {
          seenUrl = String(input);
          seenAuth =
            (init?.headers as Record<string, string> | undefined)?.Authorization ?? "";
          return new Response(
            JSON.stringify({
              authenticated: true,
              email: "alex@example.com",
              authType: "token",
              tokenScope: "agent",
              tokenProjectId: null,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }) as typeof fetch,
      });

      expect(seenUrl).toBe("https://declare.example.com/api/auth/me");
      expect(seenAuth).toBe("Bearer dcl_test_agent_token");
      expect(result.saved).toBe(true);
      expect(result.verified).toBe(true);
      expect(result.email).toBe("alex@example.com");
      expect(result.tokenScope).toBe("agent");
      expect(result.warnings).toEqual([]);
      expect(result.messages[0]).toBe(
        "Verified login for alex@example.com (agent token).",
      );

      const saved = JSON.parse(readFileSync(configPath, "utf8")) as {
        url: string;
        token: string;
      };
      expect(saved).toEqual({
        url: "https://declare.example.com",
        token: "dcl_test_agent_token",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("saves a valid personal API key (human token) with no warnings", async () => {
    const root = mkdtempSync(join(tmpdir(), "declare-login-human-"));
    try {
      const configPath = join(root, "config.json");
      const result = await runLogin({
        url: "https://declare.example.com",
        token: "dcl_test_human_token",
        configPath,
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              authenticated: true,
              email: "sam@example.com",
              authType: "token",
              tokenScope: "human",
              tokenProjectId: null,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          )) as typeof fetch,
      });

      expect(result.saved).toBe(true);
      expect(result.verified).toBe(true);
      expect(result.tokenScope).toBe("human");
      expect(result.messages[0]).toBe(
        "Verified login for sam@example.com (personal API key).",
      );
      expect(result.warnings).toEqual([]);
      expect(existsSync(configPath)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects HTTP 401 and does not overwrite existing valid config", async () => {
    const root = mkdtempSync(join(tmpdir(), "declare-login-401-"));
    try {
      const configPath = join(root, "config.json");
      const originalConfig = JSON.stringify(
        { url: "https://good.example.com", token: "dcl_existing_valid" },
        null,
        2,
      );
      writeFileSync(configPath, originalConfig, "utf8");

      await expect(
        runLogin({
          url: "https://declare.example.com",
          token: "dcl_bad_token",
          configPath,
          fetchImpl: (async () =>
            new Response(
              JSON.stringify({ error: "Invalid or revoked API token" }),
              { status: 401, headers: { "content-type": "application/json" } },
            )) as typeof fetch,
        }),
      ).rejects.toThrow(/HTTP 401/i);

      expect(readFileSync(configPath, "utf8")).toBe(originalConfig);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects network errors and invalid JSON without overwriting existing config", async () => {
    const root = mkdtempSync(join(tmpdir(), "declare-login-err-"));
    try {
      const configPath = join(root, "config.json");
      const originalConfig = JSON.stringify(
        { url: "https://good.example.com", token: "dcl_existing_valid" },
        null,
        2,
      );
      writeFileSync(configPath, originalConfig, "utf8");

      await expect(
        runLogin({
          url: "https://unreachable.example.com",
          token: "dcl_any",
          configPath,
          fetchImpl: (async () => {
            throw new Error("ECONNREFUSED");
          }) as typeof fetch,
        }),
      ).rejects.toThrow(/--skip-verify/);
      expect(readFileSync(configPath, "utf8")).toBe(originalConfig);

      await expect(
        runLogin({
          url: "https://not-declare.example.com",
          token: "dcl_any",
          configPath,
          fetchImpl: (async () =>
            new Response("<html><body>Not Declare</body></html>", {
              status: 200,
              headers: { "content-type": "text/html" },
            })) as typeof fetch,
        }),
      ).rejects.toThrow(/expected JSON/i);
      expect(readFileSync(configPath, "utf8")).toBe(originalConfig);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("supports --skip-verify to save credentials without making a network request", async () => {
    const root = mkdtempSync(join(tmpdir(), "declare-login-skip-"));
    try {
      const configPath = join(root, "config.json");
      let called = false;
      const result = await runLogin({
        url: "https://offline.example.com/",
        token: "dcl_offline_token",
        defaultProjectId: "prj_123",
        skipVerify: true,
        configPath,
        fetchImpl: (async () => {
          called = true;
          throw new Error("fetch should not be called");
        }) as typeof fetch,
      });

      expect(called).toBe(false);
      expect(result.saved).toBe(true);
      expect(result.verified).toBe(false);
      const saved = JSON.parse(readFileSync(configPath, "utf8")) as Record<
        string,
        string
      >;
      expect(saved).toEqual({
        url: "https://offline.example.com",
        token: "dcl_offline_token",
        defaultProjectId: "prj_123",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("prompts interactively for server URL and token when dcl login is run without --token in a TTY", async () => {
    const root = mkdtempSync(join(tmpdir(), "declare-login-tty-"));
    try {
      const configPath = join(root, "config.json");
      let output = "";
      const prompts: string[] = [];
      const answers = ["", "dcl_interactive_token"];
      let seenUrl = "";
      let seenAuth = "";

      const result = await runLoginCommand({
        isTTY: true,
        configPath,
        write: (text) => {
          output += text;
        },
        prompt: async (question) => {
          prompts.push(question);
          return answers.shift() ?? "";
        },
        fetchImpl: (async (input, init) => {
          seenUrl = String(input);
          seenAuth =
            (init?.headers as Record<string, string> | undefined)?.Authorization ?? "";
          return new Response(
            JSON.stringify({
              authenticated: true,
              email: "dev@example.com",
              authType: "token",
              tokenScope: "agent",
              tokenProjectId: null,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }) as typeof fetch,
      });

      expect(output).toContain(
        "Sign in at https://declare.uriv.me/#sign-in and create an agent token in Members",
      );
      expect(prompts).toEqual([
        "Server URL [https://declare.uriv.me]: ",
        "Agent token (dcl_...): ",
      ]);
      expect(seenUrl).toBe("https://declare.uriv.me/api/auth/me");
      expect(seenAuth).toBe("Bearer dcl_interactive_token");
      expect(result.saved).toBe(true);
      expect(result.verified).toBe(true);
      expect(JSON.parse(readFileSync(configPath, "utf8"))).toEqual({
        url: "https://declare.uriv.me",
        token: "dcl_interactive_token",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns actionable sign-in guidance in non-TTY dcl login and unauthenticated resolveConnection", async () => {
    const root = mkdtempSync(join(tmpdir(), "declare-login-nontty-"));
    try {
      const missingConfigPath = join(root, "missing-config.json");

      await expect(
        runLoginCommand({
          isTTY: false,
          configPath: missingConfigPath,
        }),
      ).rejects.toThrow(
        "Sign in at https://declare.uriv.me/#sign-in to create a token, then run: dcl login",
      );

      expect(() =>
        resolveConnection({}, { configPath: missingConfigPath, env: {} }),
      ).toThrow(
        "Sign in at https://declare.uriv.me/#sign-in to create a token, then run: dcl login",
      );

      expect(() =>
        resolveConnection(
          { url: "https://declare.uriv.me" },
          { configPath: missingConfigPath, env: {} },
        ),
      ).toThrow(
        "Sign in at https://declare.uriv.me/#sign-in to create a token, then run: dcl login",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("CLI HELP, SKILL.md, and ConnectAgentModal consistency", () => {
  it("documents [--wake] (not [--no-wake]) for dcl shared commands and --skip-verify for dcl login", () => {
    expect(HELP).not.toContain("[--no-wake]");
    expect(HELP).toContain(
      'dcl shared create --title "..." [--file <md|-> | --content \'...\'] [--projects <p1,p2>] [--wake]',
    );
    expect(HELP).toContain(
      'dcl shared update <id-or-slug> [--title "..."] [--file <md|-> | --content \'...\'] [--wake]',
    );
    expect(HELP).toContain("dcl shared delete <id-or-slug> [--wake]");
    expect(HELP).toContain(
      "dcl shared connect <id-or-slug> <project-id-or-slug> [--wake]",
    );
    expect(HELP).toContain(
      "dcl shared disconnect <id-or-slug> <project-id-or-slug> [--wake]",
    );
    expect(HELP).toContain(
      "dcl shared projects <id-or-slug> --set <p1,p2,...> [--wake]",
    );
    expect(HELP).toContain("[--skip-verify]");
  });

  it("keeps SKILL.md dcl watch flags and Unix PATH install snippet in sync", () => {
    const skillMd = readFileSync(
      join(REPO_ROOT, "skills", "declare", "SKILL.md"),
      "utf8",
    );
    const watchLine = skillMd
      .split(/\r?\n/)
      .find((line) => line.startsWith("dcl watch "));
    expect(watchLine).toBeDefined();
    expect(watchLine).toContain("--projects");
    expect(watchLine).toContain("--all");
    expect(watchLine).toContain("--thread");
    expect(watchLine).toContain("--new-thread");
    expect(skillMd).toContain('&& export PATH="$HOME/.local/bin:$PATH"');
  });
});
