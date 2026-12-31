import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildAgentLlmsTxt,
  buildHumanLlmsTxt,
  buildIntegrationsLlmsTxt,
  buildLlmsTxt,
  createApiToken,
  isAllowedForHumanToken,
  mentionsClaire,
  resolveApiToken,
  sanitizeApiTokenScope,
  shouldWakeClaireOnHumanComment,
  shouldWakeClaireOnHumanIssueOpen,
} from "../worker/lib/controlPlane";
import {
  addIssueComment,
  closeIssueByHuman,
  reopenIssueByHuman,
  resolveIssueByRef,
} from "../worker/lib/store";

const SKILL_MD = readFileSync(
  resolve(process.cwd(), "skills/declare/SKILL.md"),
  "utf8",
);

describe("human-scoped API tokens & route allow-list", () => {
  it("defaults invalid scopes to agent and accepts human", () => {
    expect(sanitizeApiTokenScope(undefined)).toBe("agent");
    expect(sanitizeApiTokenScope("")).toBe("agent");
    expect(sanitizeApiTokenScope("admin")).toBe("agent");
    expect(sanitizeApiTokenScope("agent")).toBe("agent");
    expect(sanitizeApiTokenScope("human")).toBe("human");
    expect(sanitizeApiTokenScope(" HUMAN ")).toBe("human");
  });

  it("persists and resolves token scopes cleanly via api_tokens", async () => {
    const stored = new Map<string, Record<string, unknown>>();
    const db = {
      prepare(sql: string) {
        const exec = (args: unknown[]) => ({
          async first() {
            if (sql.includes("FROM api_tokens") && sql.includes("WHERE token_hash")) {
              const hash = String(args[0]);
              for (const row of stored.values()) {
                if (row.token_hash === hash && row.revoked_at == null) {
                  return { ...row };
                }
              }
            }
            return null;
          },
          async run() {
            if (sql.includes("INSERT INTO api_tokens")) {
              const id = String(args[0]);
              stored.set(id, {
                id,
                user_email: args[1],
                project_id: args[2],
                name: args[3],
                scope: args[4],
                token_hash: args[5],
                token_prefix: args[6],
                last_used_at: null,
                created_at: args[7],
                revoked_at: null,
              });
            }
            return { success: true, meta: { changes: 1 } };
          },
        });
        return { bind: (...args: unknown[]) => exec(args) };
      },
    } as unknown as D1Database;

    const humanCreated = await createApiToken(db, {
      userEmail: "nitzan@example.com",
      name: "Nitzan script",
      scope: "human",
    });
    expect(humanCreated.info.scope).toBe("human");
    expect(humanCreated.token.startsWith("dcl_")).toBe(true);

    const agentCreated = await createApiToken(db, {
      userEmail: "owner@example.com",
      name: "Claire laptop",
    });
    expect(agentCreated.info.scope).toBe("agent");

    const resolvedHuman = await resolveApiToken(db, humanCreated.token);
    expect(resolvedHuman?.scope).toBe("human");
    expect(resolvedHuman?.userEmail).toBe("nitzan@example.com");

    const resolvedAgent = await resolveApiToken(db, agentCreated.token);
    expect(resolvedAgent?.scope).toBe("agent");
  });

  it("allows human participation routes and blocks agent/admin control-plane routes", () => {
    // Allowed routes for human tokens
    expect(isAllowedForHumanToken("GET", "/api/health")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/auth/me")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/tokens")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/highlights")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/highlights/seen")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/highlights/unseen")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/projects")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/state")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/doc")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/highlights")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/media")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/media")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/media/med_abc123.png")).toBe(true);
    expect(isAllowedForHumanToken("HEAD", "/api/projects/prj_1/media/med_abc123.png")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/doc")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/highlights")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/issues/54")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/issues")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/issues/read-all")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/issues/54/comments")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/issues/iss_1/close")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/issues/iss_1/reopen")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/issues/54/override")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/issues/54/read")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/issues/54/unread")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/wake")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/claire/wake")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/widgets/run")).toBe(true);

    // Blocked routes (privilege escalation / agent impersonation / admin ops)
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/agent/open_issue")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/agent/post_highlight")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/agent/update_document")).toBe(false);
    expect(isAllowedForHumanToken("DELETE", "/api/projects/prj_1/highlights/hl_1")).toBe(false);
    expect(isAllowedForHumanToken("DELETE", "/api/projects/prj_1/media/med_abc123.png")).toBe(false);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/vault")).toBe(false);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/vault/logs")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/vault/proxy")).toBe(false);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/events/wake")).toBe(false);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/events/stream")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/events/ack")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/events/disconnect")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/events")).toBe(false);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/locks")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/locks/acquire")).toBe(false);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/webhooks")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/webhooks")).toBe(false);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/schedules")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/schedules")).toBe(false);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/usage")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/usage")).toBe(false);
    expect(isAllowedForHumanToken("PATCH", "/api/projects/prj_1/settings")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/members")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/secrets")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects")).toBe(false);
    expect(isAllowedForHumanToken("DELETE", "/api/projects/prj_1")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/tokens")).toBe(false);
    expect(isAllowedForHumanToken("DELETE", "/api/tokens/tok_123")).toBe(false);
  });
});

describe("Claire wake guards for human-owned issues", () => {
  it("detects explicit @claire mentions accurately without false positives on emails", () => {
    expect(mentionsClaire("Hey @claire can you pull the numbers?")).toBe(true);
    expect(mentionsClaire("@Claire please help")).toBe(true);
    expect(mentionsClaire("Reach out to test@claire.example")).toBe(false);
    expect(mentionsClaire("Working on ticketing partnerships today.")).toBe(false);
  });

  it("does not wake Claire on human-assigned issue comments unless asked or reassigned", () => {
    expect(
      shouldWakeClaireOnHumanComment({
        projectStatus: "active",
        resultingAssigneeType: "human",
        body: "Sent initial outreach to go-out.co and eventer.",
      }),
    ).toBe(false);

    expect(
      shouldWakeClaireOnHumanComment({
        projectStatus: "active",
        resultingAssigneeType: "human",
        body: "@claire can you pull the last 30d click count here?",
      }),
    ).toBe(true);

    expect(
      shouldWakeClaireOnHumanComment({
        projectStatus: "active",
        resultingAssigneeType: "human",
        body: "Quick question",
        wakeClaire: true,
      }),
    ).toBe(true);

    expect(
      shouldWakeClaireOnHumanComment({
        projectStatus: "active",
        resultingAssigneeType: "bot",
        body: "Over to Claire now.",
      }),
    ).toBe(true);

    expect(
      shouldWakeClaireOnHumanComment({
        projectStatus: "active",
        resultingAssigneeType: "bot",
        body: "No wake note",
        wakeClaire: false,
      }),
    ).toBe(false);

    expect(
      shouldWakeClaireOnHumanComment({
        projectStatus: "paused",
        resultingAssigneeType: "bot",
        body: "Handing off",
      }),
    ).toBe(false);
  });

  it("only wakes Claire on newly opened human issues when assigned to bot or explicitly asked", () => {
    expect(
      shouldWakeClaireOnHumanIssueOpen({
        projectStatus: "active",
        assigneeType: "human",
        title: "Verify spybot SIM is active",
        body: "Checking with partner this week.",
      }),
    ).toBe(false);

    expect(
      shouldWakeClaireOnHumanIssueOpen({
        projectStatus: "active",
        assigneeType: "human",
        title: "Verify spybot SIM is active",
        body: "@claire please keep an eye on alerts.",
      }),
    ).toBe(true);

    expect(
      shouldWakeClaireOnHumanIssueOpen({
        projectStatus: "active",
        assigneeType: "bot",
        title: "Investigate webhook retries",
        body: "Saw 502s.",
      }),
    ).toBe(true);

    expect(
      shouldWakeClaireOnHumanIssueOpen({
        projectStatus: "paused",
        assigneeType: "bot",
        title: "Investigate webhook retries",
        body: "Saw 502s.",
      }),
    ).toBe(false);
  });
});

describe("resolveIssueByRef & closeIssueByHuman", () => {
  it("resolves both issue numbers (#N / N) and issue IDs (iss_...) and closes human issues cleanly", async () => {
    const issueRow: Record<string, unknown> = {
      id: "iss_54",
      project_id: "prj_1",
      number: 54,
      title: "Explore ticketing partnerships",
      body: "Reach out to providers.",
      kind: "goal_blocker",
      tag_label: "partnerships",
      tag_color: "indigo",
      status: "open",
      assignee_type: "human",
      assignee_label: "nitzan@example.com",
      worker_bot_id: null,
      worker_conversations_link: null,
      parent_issue_id: null,
      doc_excerpt: null,
      proposed_doc_edit: null,
      actions_json: null,
      closure_receipt: null,
      last_checked_at: null,
      next_wake_at: null,
      created_at: 1000,
      updated_at: 1000,
      closed_at: null,
    };
    const comments: Array<Record<string, unknown>> = [];
    const events: Array<Record<string, unknown>> = [];

    const db = {
      prepare(sql: string) {
        const exec = (args: unknown[]) => ({
          async first() {
            if (sql.includes("FROM issues WHERE project_id = ? AND number = ?")) {
              return args[0] === "prj_1" && Number(args[1]) === 54
                ? { ...issueRow }
                : null;
            }
            if (sql.includes("FROM issues WHERE project_id = ? AND id = ?")) {
              return args[0] === "prj_1" && args[1] === "iss_54"
                ? { ...issueRow }
                : null;
            }
            return null;
          },
          async all() {
            if (sql.includes("FROM issue_comments")) {
              return { results: comments };
            }
            return { results: [] };
          },
          async run() {
            if (sql.includes("UPDATE issues") && sql.includes("status = 'closed'")) {
              issueRow.status = "closed";
              issueRow.closure_receipt = args[0];
              issueRow.next_wake_at = null;
              issueRow.closed_at = args[1];
              issueRow.updated_at = args[2];
            } else if (sql.includes("UPDATE issues") && sql.includes("status = 'open'")) {
              issueRow.status = "open";
              issueRow.assignee_type = "human";
              issueRow.assignee_label = args[0];
              issueRow.closure_receipt = null;
              issueRow.next_wake_at = null;
              issueRow.closed_at = null;
              issueRow.updated_at = args[1];
            } else if (sql.includes("UPDATE issues")) {
              issueRow.assignee_type = args[0];
              issueRow.assignee_label = args[1];
              issueRow.next_wake_at = args[2];
              issueRow.tag_label = args[3];
              issueRow.tag_color = args[4];
              issueRow.updated_at = args[5];
            } else if (sql.includes("INSERT INTO issue_comments")) {
              const hasExtraCols = sql.includes("vault_requests_json");
              comments.push({
                id: args[0],
                issue_id: args[1],
                project_id: args[2],
                author: args[3],
                body: args[4],
                receipt: args[5],
                proposed_doc_edit: hasExtraCols ? args[6] : null,
                actions_json: hasExtraCols ? args[7] : null,
                created_at: hasExtraCols ? args[8] : args[6],
              });
            } else if (sql.includes("INSERT INTO events")) {
              events.push({
                id: args[0],
                project_id: args[1],
                actor: args[2],
                action: args[3],
                summary: args[4],
                target_type: args[5],
                target_id: args[6],
                metadata_json: args[7],
                timestamp: args[8],
              });
            }
            return { success: true, meta: { changes: 1 } };
          },
        });
        return { bind: (...args: unknown[]) => exec(args) };
      },
    } as unknown as D1Database;

    expect((await resolveIssueByRef(db, "prj_1", "#54"))?.id).toBe("iss_54");
    expect((await resolveIssueByRef(db, "prj_1", "54"))?.id).toBe("iss_54");
    expect((await resolveIssueByRef(db, "prj_1", "iss_54"))?.number).toBe(54);
    expect(await resolveIssueByRef(db, "prj_1", "999")).toBeNull();

    const closed = await closeIssueByHuman(db, {
      projectId: "prj_1",
      issueId: "iss_54",
      actorEmail: "Nitzan@example.com",
      summary: "Signed affiliate tracking deal with go-out.co",
    });

    expect(closed.issue.status).toBe("closed");
    expect(closed.issue.closureReceipt).toBe(
      "Closed by nitzan@example.com: Signed affiliate tracking deal with go-out.co",
    );
    expect(closed.event.actor).toBe("nitzan@example.com");
    expect(closed.event.action).toBe("issue.closed");
    expect(comments).toHaveLength(1);
    expect(comments[0].author).toBe("nitzan@example.com");

    const followUp = await addIssueComment(db, {
      projectId: "prj_1",
      issueId: "iss_54",
      author: "uri@example.com",
      body: "Actually, let's also track clicks from this deal.",
    });

    expect(followUp.issue.status).toBe("closed");
    expect(followUp.comment.author).toBe("uri@example.com");
    expect(followUp.comment.body).toBe(
      "Actually, let's also track clicks from this deal.",
    );
    expect(followUp.event.action).toBe("issue.commented");
    expect(comments).toHaveLength(2);

    const reopened = await reopenIssueByHuman(db, {
      projectId: "prj_1",
      issueId: "iss_54",
      actorEmail: "Uri@example.com",
    });

    expect(reopened.issue.status).toBe("open");
    expect(reopened.issue.assigneeType).toBe("human");
    expect(reopened.issue.assigneeLabel).toBe("uri@example.com");
    expect(reopened.issue.closedAt).toBeNull();
    expect(reopened.issue.closureReceipt).toBeNull();
    expect(reopened.event.action).toBe("issue.reopened");
    expect(reopened.event.actor).toBe("uri@example.com");

    const closedWithoutSummary = await closeIssueByHuman(db, {
      projectId: "prj_1",
      issueId: "iss_54",
      actorEmail: "Uri@example.com",
    });

    expect(closedWithoutSummary.issue.status).toBe("closed");
    expect(closedWithoutSummary.issue.closureReceipt).toBe(
      "Closed by uri@example.com",
    );
    expect(closedWithoutSummary.event.action).toBe("issue.closed");
    expect(comments[comments.length - 1].body).toBe("Closed issue");
  });
});

describe("broken-down llms.txt & human-ownership rules in SKILL.md", () => {
  it("breaks llms documentation cleanly across use cases and substitutes live origin", () => {
    const overview = buildLlmsTxt(SKILL_MD, "https://declare.uriv.me/");
    const human = buildHumanLlmsTxt("https://declare.uriv.me/");
    const agent = buildAgentLlmsTxt(SKILL_MD, "https://declare.uriv.me/");
    const integrations = buildIntegrationsLlmsTxt("https://declare.uriv.me/");

    for (const doc of [overview, human, agent, integrations]) {
      expect(doc).not.toContain("https://your-declare-url");
      expect(doc).toContain("https://declare.uriv.me");
    }

    expect(overview).toContain("https://declare.uriv.me/llms-human.txt");
    expect(overview).toContain("https://declare.uriv.me/llms-agent.txt");
    expect(overview).toContain("https://declare.uriv.me/llms-integrations.txt");
    expect(overview).toContain("POST /api/projects/:id/issues");

    expect(human).toContain("human`-scoped API token");
    expect(human).toContain("/api/projects/:id/issues/:ref/comments");
    expect(human).toContain("/api/projects/:id/issues/:ref/close");
    expect(human).toContain("/api/highlights");
    expect(human).toContain("/api/projects/:id/highlights");
    expect(human).toContain("/api/projects/:id/media");
    expect(human).toContain("**does not** wake Claire");

    expect(agent).toContain("Agent / CLI (`agent`-scoped)");
    expect(agent).toContain("Respect human-owned issues");

    expect(integrations).toContain("/api/projects/:id/events");
    expect(integrations).toContain("/api/projects/:id/vault/proxy");
    expect(integrations).toContain("/hooks/:token");
  });

  it("explicitly instructs Claire never to take over human-owned issues unless asked", () => {
    expect(SKILL_MD).toContain("Respect human-owned issues");
    expect(SKILL_MD).toContain("assigneeType: \"human\"");
    expect(SKILL_MD).toContain("unless a human explicitly reassigns it");
  });

  it("routes all /llms*.txt docs through the Worker before SPA fallback in wrangler.jsonc", () => {
    const wrangler = JSON.parse(
      readFileSync(resolve(process.cwd(), "wrangler.jsonc"), "utf8"),
    ) as { assets?: { run_worker_first?: string[] } };
    const routes = wrangler.assets?.run_worker_first ?? [];
    for (const path of [
      "/llms.txt",
      "/llms-human.txt",
      "/llms-agent.txt",
      "/llms-integrations.txt",
    ]) {
      expect(routes).toContain(path);
    }
  });
});
