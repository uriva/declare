import { describe, expect, it } from "vitest";
import { injectDecisionModel, type DecisionQuestion } from "@uriv/chaff";
import { buildWakePrompt } from "../cli/declare";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import { sha256Hex } from "../worker/lib/crypto";
import {
  createProjectWebhook,
  executeWebhookSafescriptFilter,
  updateProjectWebhook,
} from "../worker/lib/controlPlane";
import { buildCompactProjectState } from "../worker/lib/projectState";
import {
  DEFAULT_WEBHOOK_DECISION_THRESHOLD,
  evaluateWebhookDecision,
  MAX_SAFESCRIPT_DECISION_CALLS_PER_RUN,
  sanitizeDecisionPrompt,
  sanitizeDecisionThreshold,
} from "../worker/lib/webhookDecision";

describe("webhookDecision validation & chaff execution", () => {
  it("sanitizes decisionPrompt and decisionThreshold", () => {
    expect(sanitizeDecisionPrompt(undefined)).toBeNull();
    expect(sanitizeDecisionPrompt("   ")).toBeNull();
    expect(sanitizeDecisionPrompt("  Wake on outage?  ")).toBe(
      "Wake on outage?",
    );
    expect(() => sanitizeDecisionPrompt("a".repeat(4001))).toThrow(/4000/);

    expect(sanitizeDecisionThreshold(undefined)).toBeNull();
    expect(sanitizeDecisionThreshold(null)).toBeNull();
    expect(sanitizeDecisionThreshold("")).toBeNull();
    expect(sanitizeDecisionThreshold(0.75)).toBe(0.75);
    expect(sanitizeDecisionThreshold("0.5")).toBe(0.5);
    expect(() => sanitizeDecisionThreshold(-0.1)).toThrow(/between 0 and 1/);
    expect(() => sanitizeDecisionThreshold(1.2)).toThrow(/between 0 and 1/);
    expect(() => sanitizeDecisionThreshold("abc")).toThrow(/between 0 and 1/);
  });

  it("evaluates noul score against threshold using chaff callDecisionModel", async () => {
    const seen: { state: unknown; question: DecisionQuestion | null } = {
      state: null,
      question: null,
    };

    const high = await injectDecisionModel(async (state, questions) => {
      seen.state = state;
      seen.question = questions.decision;
      return { decision: { type: "noul", noul: 0.88 } };
    })(() =>
      evaluateWebhookDecision({
        question: "Is this an urgent outage?",
        context: { severity: "critical" },
      }),
    )();

    expect(high).toEqual({
      trigger: true,
      score: 0.88,
      threshold: DEFAULT_WEBHOOK_DECISION_THRESHOLD,
      source: "decision_model",
    });
    expect(seen.state).toEqual({ severity: "critical" });
    expect(seen.question?.type).toBe("noul");

    const low = await injectDecisionModel(async () => ({
      decision: { type: "noul", noul: 0.6 },
    }))(() =>
      evaluateWebhookDecision({
        question: "Is this an urgent outage?",
        context: { severity: "info" },
        threshold: 0.7,
      }),
    )();

    expect(low).toEqual({
      trigger: false,
      score: 0.6,
      threshold: 0.7,
      source: "decision_model",
    });
  });

  it("fails closed when no API key or injected decision model is configured", async () => {
    await expect(
      evaluateWebhookDecision({
        question: "Should we wake?",
        context: { ok: true },
        apiKey: null,
      }),
    ).rejects.toThrow(/Decision model is not configured/);
  });
});

describe("Safescript webhook filter decisionModel op", () => {
  it("supports decisionModel({ question, data, threshold }) and unary decision alias", async () => {
    const calls: Array<{ state: unknown; question: DecisionQuestion }> = [];

    const runWithScore = (score: number, code: string) =>
      injectDecisionModel(async (state, questions) => {
        calls.push({ state, question: questions.decision });
        return { decision: { type: "noul", noul: score } };
      })(() =>
        executeWebhookSafescriptFilter({
          code,
          request: {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: { subject: "Checkout broken", text: "500 error on pay" },
            rawBody: '{"subject":"Checkout broken","text":"500 error on pay"}',
          },
          vaultSecrets: [],
        }),
      )();

    const code = `
      main = (body) => {
        urgent = decisionModel({
          question: "Is this a customer bug report?",
          data: body,
          threshold: 0.7
        })
        return { notify: urgent, summary: body.subject }
      }
    `;

    const triggered = await runWithScore(0.91, code);
    expect(triggered.notify).toBe(true);
    expect(triggered.summary).toBe("Checkout broken");
    expect(calls).toHaveLength(1);
    expect(calls[0].state).toEqual({
      subject: "Checkout broken",
      text: "500 error on pay",
    });

    const skipped = await runWithScore(0.3, code);
    expect(skipped.notify).toBe(false);
    expect(skipped.log).toBe(false);

    // Unary shorthand alias `decision("...")`
    const unaryRes = await runWithScore(
      0.8,
      `main = (body) => { ok = decision("Urgent?"); return { notify: ok, summary: "unary ok" } }`,
    );
    expect(unaryRes.notify).toBe(true);
    expect(unaryRes.summary).toBe("unary ok");
  });

  it("blocks Vault secrets from flowing into decisionModel and enforces per-run call budget", async () => {
    let modelCalled = false;
    await expect(
      injectDecisionModel(async () => {
        modelCalled = true;
        return { decision: { type: "noul", noul: 1 } };
      })(() =>
        executeWebhookSafescriptFilter({
          code: `main = (body, api_key) => { return { notify: decisionModel({ question: "leak?", data: api_key }) } }`,
          request: { method: "POST", headers: {}, body: {}, rawBody: "{}" },
          vaultSecrets: [
            {
              name: "API_KEY",
              value: "sk_live_super_secret_12345",
              hosts: ["api.example.com"],
            },
          ],
        }),
      )(),
    ).rejects.toThrow(/opaque handles/);
    expect(modelCalled).toBe(false);

    // Enforce MAX_SAFESCRIPT_DECISION_CALLS_PER_RUN
    const callsExpr = Array.from(
      { length: MAX_SAFESCRIPT_DECISION_CALLS_PER_RUN + 1 },
      (_, i) => `d${i} = decisionModel({ question: "q${i}", data: body })`,
    ).join("\n");
    await expect(
      injectDecisionModel(async () => ({
        decision: { type: "noul", noul: 0.9 },
      }))(() =>
        executeWebhookSafescriptFilter({
          code: `main = (body) => {\n${callsExpr}\nreturn { notify: true }\n}`,
          request: { method: "POST", headers: {}, body: { a: 1 }, rawBody: "{}" },
          vaultSecrets: [],
        }),
      )(),
    ).rejects.toThrow(/Decision model call limit/);
  });
});

describe("Webhook CRUD & POST /hooks/:token post-filter decision gate", () => {
  const createWebhookTestEnv = async (opts?: {
    filterCode?: string | null;
    decisionPrompt?: string | null;
    decisionThreshold?: number | null;
  }) => {
    const rawHookToken = "whk_test_decision_tok";
    const hookTokenHash = await sha256Hex(rawHookToken);
    const agentToken = "dcl_agent_decision_tok";
    const agentTokenHash = await sha256Hex(agentToken);

    const webhookRow: Record<string, unknown> = {
      id: "whk_1",
      project_id: "prj_1",
      name: "support-email",
      token_hash: hookTokenHash,
      token_prefix: rawHookToken.slice(0, 12),
      filter_code: opts?.filterCode ?? null,
      decision_prompt: opts?.decisionPrompt ?? null,
      decision_threshold: opts?.decisionThreshold ?? null,
      secret_name: null,
      signature_header: null,
      created_by: "claire",
      last_triggered_at: null,
      trigger_count: 0,
      created_at: 1000,
      updated_at: 1000,
    };

    const events: Array<Record<string, unknown>> = [];
    const wakeEvents: Array<Record<string, unknown>> = [];
    let wakeIdSeq = 1;

    const db = {
      prepare(sql: string) {
        const exec = (args: unknown[]) => ({
          async first() {
            if (sql.includes("FROM api_tokens")) {
              if (args[0] === agentTokenHash) {
                return {
                  id: "tok_1",
                  user_email: "owner@example.com",
                  project_id: null,
                  scope: "agent",
                  revoked_at: null,
                };
              }
              return null;
            }
            if (sql.includes("FROM projects WHERE id = ? OR slug = ?")) {
              return {
                id: "prj_1",
                slug: "alpha",
                name: "Alpha",
                owner_email: "owner@example.com",
                status: "active",
                repo_slug: null,
                github_webhook_secret: "sec",
                claire_bot_id: null,
                claire_chat_link: null,
                claire_conversations_link: null,
                claire_view_chat_group_id: null,
                max_open_issues: 10,
                max_human_issues: 3,
                created_at: 1000,
                updated_at: 1000,
              };
            }
            if (sql.includes("FROM projects WHERE id = ?")) {
              return {
                id: "prj_1",
                slug: "alpha",
                name: "Alpha",
                owner_email: "owner@example.com",
                status: "active",
                repo_slug: null,
                github_webhook_secret: "sec",
                claire_bot_id: null,
                claire_chat_link: null,
                claire_conversations_link: null,
                claire_view_chat_group_id: null,
                max_open_issues: 10,
                max_human_issues: 3,
                created_at: 1000,
                updated_at: 1000,
              };
            }
            if (
              sql.includes("FROM project_webhooks") &&
              sql.includes("token_hash")
            ) {
              return args[0] === webhookRow.token_hash ? { ...webhookRow } : null;
            }
            if (
              sql.includes("FROM project_webhooks") &&
              sql.includes("WHERE id = ? AND project_id = ?")
            ) {
              return args[0] === webhookRow.id && args[1] === webhookRow.project_id
                ? { ...webhookRow }
                : null;
            }
            if (sql.includes("INSERT INTO wake_events")) {
              const id = wakeIdSeq++;
              const row = {
                id,
                project_id: args[0],
                kind: args[1],
                actor: args[2],
                summary: args[3],
                payload_json: args[4],
                cause_event_id: args[5],
                created_at: args[6],
              };
              wakeEvents.push({
                id,
                kind: args[1],
                summary: args[3],
                payload: args[4] ? JSON.parse(String(args[4])) : null,
              });
              return row;
            }
            if (sql.includes("FROM wake_events") && sql.includes("COUNT")) {
              return { cnt: 0 };
            }
            if (sql.includes("FROM project_agent_state")) {
              return null;
            }
            return null;
          },
          async all() {
            if (sql.includes("FROM vault_secrets")) return { results: [] };
            if (sql.includes("FROM project_webhooks")) {
              return { results: [{ ...webhookRow }] };
            }
            return { results: [] };
          },
          async run() {
            if (sql.includes("UPDATE project_webhooks") && sql.includes("trigger_count")) {
              webhookRow.trigger_count = Number(webhookRow.trigger_count) + 1;
              webhookRow.last_triggered_at = args[0];
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE project_webhooks")) {
              webhookRow.name = args[0];
              webhookRow.filter_code = args[1];
              webhookRow.secret_name = args[2];
              webhookRow.signature_header = args[3];
              webhookRow.updated_at = args[4];
              webhookRow.decision_prompt = args[5];
              webhookRow.decision_threshold = args[6];
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("INSERT INTO project_webhooks")) {
              webhookRow.id = args[0];
              webhookRow.project_id = args[1];
              webhookRow.name = args[2];
              webhookRow.token_hash = args[3];
              webhookRow.token_prefix = args[4];
              webhookRow.filter_code = args[5];
              webhookRow.secret_name = args[6];
              webhookRow.signature_header = args[7];
              webhookRow.created_by = args[8];
              webhookRow.created_at = args[9];
              webhookRow.updated_at = args[10];
              webhookRow.decision_prompt = args[11];
              webhookRow.decision_threshold = args[12];
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("INSERT INTO events")) {
              events.push({
                id: args[0],
                action: args[4],
                summary: args[5],
                metadata_json: args[9],
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("INSERT INTO wake_events")) {
              const id = wakeIdSeq++;
              wakeEvents.push({
                id,
                kind: args[1],
                summary: args[3],
                payload: args[4] ? JSON.parse(String(args[4])) : null,
              });
              return { success: true, meta: { last_row_id: id, changes: 1 } };
            }
            return { success: true, meta: { changes: 1 } };
          },
        });
        return { bind: (...args: unknown[]) => exec(args) };
      },
    } as unknown as D1Database;

    const env = {
      DB: db,
      AUTH_SECRET: "auth_secret",
      TOOL_SECRET: "tool_secret",
    } as unknown as Env;

    return { env, db, rawHookToken, agentToken, webhookRow, events, wakeEvents };
  };

  it("gates waking the agent at the end of POST /hooks/:token based on decisionPrompt", async () => {
    const { env, rawHookToken, events, wakeEvents } =
      await createWebhookTestEnv({
        filterCode:
          'main = (body) => { if (body.kind == "ping") { return { notify: false } }; return { notify: true, summary: body.subject, text: body.text } }',
        decisionPrompt:
          "Does this email report a real bug or billing issue that requires engineering action?",
        decisionThreshold: 0.7,
      });

    // 1. Deterministic filter suppresses ping BEFORE decision model is called
    let decisionCalls = 0;
    const pingRes = await injectDecisionModel(async () => {
      decisionCalls += 1;
      return { decision: { type: "noul", noul: 0.99 } };
    })(() =>
      worker.fetch(
        new Request(`https://declare.test/hooks/${rawHookToken}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "ping" }),
        }),
        env,
      ),
    )();
    expect(pingRes.status).toBe(200);
    expect(decisionCalls).toBe(0);
    expect(wakeEvents).toHaveLength(0);

    // 2. Non-actionable email passes filterCode but is rejected by decision model -> no wake, no event log spam
    const spamRes = await injectDecisionModel(async (state) => {
      decisionCalls += 1;
      expect(JSON.stringify(state)).toContain("Newsletter");
      return { decision: { type: "noul", noul: 0.12 } };
    })(() =>
      worker.fetch(
        new Request(`https://declare.test/hooks/${rawHookToken}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "email",
            subject: "Weekly Newsletter",
            text: "Buy our mugs!",
          }),
        }),
        env,
      ),
    )();
    expect(spamRes.status).toBe(200);
    const spamJson = (await spamRes.json()) as {
      ok: boolean;
      ignored: boolean;
      triggered: boolean;
      reason: string;
      decision: { trigger: boolean; score: number; threshold: number };
    };
    expect(spamJson.ignored).toBe(true);
    expect(spamJson.triggered).toBe(false);
    expect(spamJson.reason).toBe("decision_model_rejected");
    expect(spamJson.decision.score).toBe(0.12);
    expect(spamJson.decision.threshold).toBe(0.7);
    expect(decisionCalls).toBe(1);
    expect(wakeEvents).toHaveLength(0);
    expect(events).toHaveLength(0);

    // 3. Actionable bug report passes decision model -> wakes agent with decision metadata
    const bugRes = await injectDecisionModel(async () => {
      decisionCalls += 1;
      return { decision: { type: "noul", noul: 0.94 } };
    })(() =>
      worker.fetch(
        new Request(`https://declare.test/hooks/${rawHookToken}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "email",
            subject: "Double charged on Pro plan",
            text: "Stripe charged me twice today.",
          }),
        }),
        env,
      ),
    )();
    expect(bugRes.status).toBe(200);
    const bugJson = (await bugRes.json()) as {
      ok: boolean;
      wakeEventId: number;
      decision: { trigger: boolean; score: number };
    };
    expect(bugJson.ok).toBe(true);
    expect(bugJson.wakeEventId).toBe(1);
    expect(bugJson.decision.trigger).toBe(true);
    expect(bugJson.decision.score).toBe(0.94);
    expect(wakeEvents).toHaveLength(1);
    expect(events).toHaveLength(1);

    // 4. Decision model failure fails closed (502) and does NOT wake agent
    const failRes = await injectDecisionModel(async () => {
      throw new Error("upstream unavailable");
    })(() =>
      worker.fetch(
        new Request(`https://declare.test/hooks/${rawHookToken}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "email",
            subject: "Something",
            text: "Body",
          }),
        }),
        env,
      ),
    )();
    expect(failRes.status).toBe(502);
    expect(wakeEvents).toHaveLength(1);
  });

  it("lets Claire create, inspect in dcl state, and tweak webhook decisionPrompt & filterCode in-place", async () => {
    const { env, db, agentToken } = await createWebhookTestEnv();

    // Create via store helper
    const created = await createProjectWebhook(db, {
      projectId: "prj_1",
      name: "inbox",
      filterCode:
        'main = (body) => { ok = decisionModel({ question: "Important?", data: body }); return { notify: ok } }',
      decisionPrompt: "Only wake for paying customers",
      decisionThreshold: 0.75,
      createdBy: "claire",
    });
    expect(created.webhook.decisionPrompt).toBe("Only wake for paying customers");
    expect(created.webhook.decisionThreshold).toBe(0.75);

    // Compact project state exposes decisionPrompt & decisionThreshold for Claire
    const state = buildCompactProjectState({
      project: {
        id: "prj_1",
        slug: "alpha",
        name: "Alpha",
        ownerEmail: "owner@example.com",
        status: "active",
        repoSlug: null,
        githubWebhookSecret: "sec",
        claireBotId: null,
        claireChatLink: null,
        claireConversationsLink: null,
        claireViewChatGroupId: null,
        maxOpenIssues: 10,
        maxHumanIssues: 3,
        createdAt: 1000,
        updatedAt: 1000,
      },
      members: [],
      vaultSecrets: [],
      latest: null,
      previous: null,
      issues: [],
      events: [],
      webhooks: [created.webhook],
    });
    const stateWebhooks = (state as { webhooks?: Array<Record<string, unknown>> })
      .webhooks;
    expect(stateWebhooks?.[0]).toMatchObject({
      hasFilter: true,
      hasDecisionPrompt: true,
      decisionPrompt: "Only wake for paying customers",
      decisionThreshold: 0.75,
    });

    // Claire tweaks prompt & threshold in-place via PATCH API
    const patchRes = await worker.fetch(
      new Request(
        `https://declare.test/api/projects/prj_1/webhooks/${created.webhook.id}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${agentToken}`,
          },
          body: JSON.stringify({
            decisionPrompt: "Wake for paying customers or security reports",
            decisionThreshold: 0.6,
          }),
        },
      ),
      env,
    );
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      webhook: { decisionPrompt: string | null; decisionThreshold: number | null };
    };
    expect(patchJson.webhook.decisionPrompt).toBe(
      "Wake for paying customers or security reports",
    );
    expect(patchJson.webhook.decisionThreshold).toBe(0.6);

    // Clear decisionPrompt in-place
    const cleared = await updateProjectWebhook(db, {
      projectId: "prj_1",
      webhookId: created.webhook.id,
      decisionPrompt: null,
      decisionThreshold: null,
    });
    expect(cleared?.decisionPrompt).toBeNull();
    expect(cleared?.decisionThreshold).toBeNull();
  });

  it("instructs Claire in wake prompts to use and self-tune webhook decision models", () => {
    const prompt = buildWakePrompt("prj_1", [
      {
        id: 42,
        projectId: "prj_1",
        kind: "webhook.received",
        actor: "webhook:support-inbox",
        summary: 'Webhook "support-inbox" received',
        payload: {
          webhookId: "whk_support_1",
          webhookName: "support-inbox",
        },
        createdAt: 1_750_000_000_000,
      },
    ]);

    expect(prompt).toContain("WEBHOOK RECEIVED (whk_support_1)");
    expect(prompt).toContain("dcl webhook update whk_support_1 --decision-prompt");
    expect(prompt).toContain("--decision-prompt");
    expect(prompt).toContain("decisionModel({ question, data, threshold? })");
  });
});
