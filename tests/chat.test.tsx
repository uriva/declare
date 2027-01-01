import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatTab } from "../src/components/ChatTab";
import { MetricWidget } from "../src/components/MetricWidget";
import {
  buildWakePrompt,
  computeInterruptCoalesceMs,
  computeWakeDebounceMs,
  describeWakeReason,
  isInterruptingWake,
  type WakeEventMsg,
} from "../cli/declare";
import {
  appendUserChatMessage,
  deleteProjectChatData,
  getUserChatLiveSummary,
  getUserChatState,
  listProjectChatThreads,
  listUserChatMessages,
  markUserChatRead,
} from "../worker/lib/chat";
import { isAllowedForHumanToken } from "../worker/lib/controlPlane";
import { wakeProjectAgents } from "../worker/lib/orchestrator";
import type { Project } from "../src/types";
import type { Env } from "../worker/types";

interface StoredMsg {
  id: string;
  project_id: string;
  user_email: string;
  agent_handle: string;
  author_type: string;
  author_name: string;
  body: string;
  model: string | null;
  turn_id: string | null;
  created_at: number;
}

const createChatMockDb = () => {
  const messages: StoredMsg[] = [];
  const reads = new Map<string, number>();
  const events: Array<Record<string, unknown>> = [];
  const wakeEvents: Array<Record<string, unknown>> = [];
  const runs: Array<Record<string, unknown>> = [];
  const watchers: Array<Record<string, unknown>> = [
    {
      project_id: "prj_1",
      watcher_id: "w_1",
      label: "laptop",
      connected_at: 1_000,
      last_seen_at: Date.now(),
    },
  ];
  let nextWakeId = 1;

  const db = {
    prepare(sql: string) {
      const exec = (args: unknown[]) => ({
        async all() {
          if (sql.includes("FROM project_chat_messages")) {
            const projectId = String(args[0]);
            const hasAgentFilter = sql.includes("AND agent_handle = ?");
            if (sql.includes("GROUP BY user_email")) {
              const hasUser = sql.includes("AND user_email = ?");
              const onlyUser = hasUser ? String(args[1]) : null;
              const agentHandle = hasAgentFilter
                ? String(args[hasUser ? 2 : 1])
                : null;
              const byUser = new Map<string, { count: number; maxAt: number }>();
              for (const m of messages) {
                if (m.project_id !== projectId) continue;
                if (onlyUser && m.user_email !== onlyUser) continue;
                if (agentHandle && m.agent_handle !== agentHandle) continue;
                const cur = byUser.get(m.user_email) ?? { count: 0, maxAt: 0 };
                cur.count += 1;
                cur.maxAt = Math.max(cur.maxAt, m.created_at);
                byUser.set(m.user_email, cur);
              }
              const results = [...byUser.entries()]
                .sort((a, b) => b[1].maxAt - a[1].maxAt)
                .map(([email, stat]) => ({
                  user_email: email,
                  message_count: stat.count,
                  latest_at: stat.maxAt,
                }));
              return { results };
            }
            const userEmail = String(args[1]);
            const agentHandle = hasAgentFilter ? String(args[2]) : null;
            const tailOffset = hasAgentFilter ? 3 : 2;
            const filtered = messages.filter(
              (m) =>
                m.project_id === projectId &&
                m.user_email === userEmail &&
                (!agentHandle || m.agent_handle === agentHandle),
            );
            if (sql.includes("ORDER BY created_at DESC")) {
              const limit = Number(args[tailOffset] ?? 80);
              const desc = [...filtered].sort((a, b) => b.created_at - a.created_at);
              return { results: desc.slice(0, limit) };
            }
            const since = Number(args[tailOffset] ?? 0);
            const limit = Number(args[tailOffset + 1] ?? 80);
            const asc = filtered
              .filter((m) => m.created_at > since)
              .sort((a, b) => a.created_at - b.created_at);
            return { results: asc.slice(0, limit) };
          }
          if (sql.includes("FROM agent_watchers")) {
            return { results: watchers };
          }
          return { results: [] };
        },
        async first() {
          if (sql.includes("FROM project_chat_agent_reads")) {
            const key = `${args[0]}::${args[1]}::${args[2]}`;
            const val = reads.get(key);
            return val != null ? { last_read_at: val } : null;
          }
          if (sql.includes("FROM project_chat_reads")) {
            const key = `${args[0]}::${args[1]}`;
            const val = reads.get(key);
            return val != null ? { last_read_at: val } : null;
          }
          if (sql.includes("AS latest_at") && sql.includes("FROM project_chat_messages")) {
            const projectId = String(args[0]);
            const userEmail = String(args[1]);
            let maxAt = 0;
            for (const m of messages) {
              if (m.project_id === projectId && m.user_email === userEmail) {
                maxAt = Math.max(maxAt, m.created_at);
              }
            }
            return { latest_at: maxAt };
          }
          if (sql.includes("INSERT INTO wake_events")) {
            const id = nextWakeId++;
            const row = {
              id,
              project_id: args[0],
              kind: args[1],
              actor: args[2],
              summary: args[3],
              payload_json: args[4],
              cause_event_id: args[5] ?? null,
              target_agent: args.length >= 8 ? args[6] : null,
              created_at: args[args.length - 1],
            };
            wakeEvents.push(row);
            return row;
          }
          if (sql.includes("COUNT(*) AS cnt") && sql.includes("FROM project_chat_messages")) {
            const projectId = String(args[0]);
            const userEmail = String(args[1]);
            const cutoff = Number(args[2] ?? 0);
            const cnt = messages.filter(
              (m) =>
                m.project_id === projectId &&
                m.user_email === userEmail &&
                m.author_type === "agent" &&
                m.created_at > cutoff,
            ).length;
            return { cnt };
          }
          if (sql.includes("FROM project_agent_state")) {
            return {
              project_id: String(args[0]),
              active_watcher_id: "w_1",
              active_watcher_label: "laptop",
              connected_at: 1_000,
              last_seen_at: Date.now(),
              last_ack_event_id: 0,
              updated_at: Date.now(),
            };
          }
          if (sql.includes("FROM agent_runs")) {
            return runs[0] ?? null;
          }
          return null;
        },
        async run() {
          if (sql.includes("INSERT INTO project_chat_messages")) {
            const hasAgentCol = sql.includes("agent_handle");
            if (hasAgentCol) {
              messages.push({
                id: String(args[0]),
                project_id: String(args[1]),
                user_email: String(args[2]),
                agent_handle: String(args[3]),
                author_type: String(args[4]),
                author_name: String(args[5]),
                body: String(args[6]),
                model: args[7] ? String(args[7]) : null,
                turn_id: args[8] ? String(args[8]) : null,
                created_at: Number(args[9]),
              });
            } else {
              messages.push({
                id: String(args[0]),
                project_id: String(args[1]),
                user_email: String(args[2]),
                agent_handle: "claire",
                author_type: String(args[3]),
                author_name: String(args[4]),
                body: String(args[5]),
                model: args[6] ? String(args[6]) : null,
                turn_id: args[7] ? String(args[7]) : null,
                created_at: Number(args[8]),
              });
            }
          } else if (sql.includes("INSERT INTO project_chat_agent_reads")) {
            const key = `${args[0]}::${args[1]}::${args[2]}`;
            const ts = Number(args[3]);
            const prev = reads.get(key) ?? 0;
            reads.set(key, Math.max(prev, ts));
          } else if (sql.includes("INSERT INTO project_chat_reads")) {
            const key = `${args[0]}::${args[1]}`;
            const ts = Number(args[2]);
            const prev = reads.get(key) ?? 0;
            reads.set(key, Math.max(prev, ts));
          } else if (sql.includes("DELETE FROM project_chat_messages")) {
            const pid = String(args[0]);
            for (let i = messages.length - 1; i >= 0; i--) {
              if (messages[i].project_id === pid) messages.splice(i, 1);
            }
          } else if (
            sql.includes("DELETE FROM project_chat_reads") ||
            sql.includes("DELETE FROM project_chat_agent_reads")
          ) {
            const pid = String(args[0]);
            for (const key of [...reads.keys()]) {
              if (key.startsWith(`${pid}::`)) reads.delete(key);
            }
          } else if (sql.includes("INSERT INTO events")) {
            events.push({ id: args[0], action: args[4], summary: args[5] });
          } else if (sql.includes("INSERT INTO wake_events")) {
            const id = nextWakeId++;
            wakeEvents.push({
              id,
              project_id: args[0],
              kind: args[1],
              actor: args[2],
              summary: args[3],
              payload_json: args[4],
            });
            return { success: true, meta: { last_row_id: id, changes: 1 } };
          } else if (sql.includes("INSERT INTO agent_runs")) {
            runs.unshift({
              id: args[0],
              project_id: args[1],
              agent_name: args[2],
              role: args[3],
              status: "running",
              current_step: args[5],
            });
          }
          return { success: true, meta: { changes: 1 } };
        },
      });
      return { bind: (...args: unknown[]) => exec(args) };
    },
  } as unknown as D1Database;

  return { db, messages, reads, events, wakeEvents, runs };
};

describe("per-user private project chat", () => {
  it("strictly isolates chat history and unread counts between collaborators in the same project", async () => {
    const { db } = createChatMockDb();

    await appendUserChatMessage(db, {
      projectId: "prj_1",
      userEmail: "Rachel@Example.com",
      authorType: "human",
      authorName: "rachel@example.com",
      body: "Can you show users per store?",
      createdAt: 1_000,
    });
    await appendUserChatMessage(db, {
      projectId: "prj_1",
      userEmail: "uri@example.com",
      authorType: "human",
      authorName: "uri@example.com",
      body: "Why did D1 queries spike?",
      createdAt: 1_500,
    });
    await appendUserChatMessage(db, {
      projectId: "prj_1",
      userEmail: "rachel@example.com",
      authorType: "agent",
      authorName: "claire",
      body: "I added a per-store breakdown table to the Dashboard.",
      createdAt: 2_000,
    });

    const rachelState = await getUserChatState(db, "prj_1", "rachel@example.com");
    const uriState = await getUserChatState(db, "prj_1", "uri@example.com");

    // Zero cross-user visibility
    expect(rachelState.messages.map((m) => m.body)).toEqual([
      "Can you show users per store?",
      "I added a per-store breakdown table to the Dashboard.",
    ]);
    expect(rachelState.unreadCount).toBe(1);

    expect(uriState.messages.map((m) => m.body)).toEqual([
      "Why did D1 queries spike?",
    ]);
    expect(uriState.unreadCount).toBe(0);

    // Live summary reflects unread only for Rachel, never Uri
    expect(await getUserChatLiveSummary(db, "prj_1", "rachel@example.com")).toEqual({
      latestChatAt: 2_000,
      unreadChatCount: 1,
    });
    expect(await getUserChatLiveSummary(db, "prj_1", "uri@example.com")).toEqual({
      latestChatAt: 1_500,
      unreadChatCount: 0,
    });

    // Marking Rachel's chat read clears only Rachel's unread count
    await markUserChatRead(db, "prj_1", "rachel@example.com", 2_500);
    expect((await getUserChatState(db, "prj_1", "rachel@example.com")).unreadCount).toBe(0);

    // Pending chats for Claire only lists Uri (awaiting reply), not Rachel (already replied)
    const pending = await listProjectChatThreads(db, "prj_1", { pendingOnly: true });
    expect(pending.map((t) => t.userEmail)).toEqual(["uri@example.com"]);

    // Scoped query for Rachel never returns Uri
    const onlyRachel = await listProjectChatThreads(db, "prj_1", {
      onlyUserEmail: "rachel@example.com",
    });
    expect(onlyRachel.map((t) => t.userEmail)).toEqual(["rachel@example.com"]);

    // Deleting project chat data cleans both users
    await deleteProjectChatData(db, "prj_1");
    expect(await listUserChatMessages(db, "prj_1", "rachel@example.com")).toEqual([]);
    expect(await listUserChatMessages(db, "prj_1", "uri@example.com")).toEqual([]);
  });

  it("wakes Claire privately with skipLedgerEvent so private chat never leaks to shared Log or live step", async () => {
    const { db, events, wakeEvents, runs } = createChatMockDb();
    const project: Project = {
      id: "prj_1",
      slug: "ensemble",
      name: "Ensemble",
      ownerEmail: "rachel@example.com",
      status: "active",
      repoSlug: null,
      githubWebhookSecret: "",
      claireBotId: null,
      claireChatLink: null,
      claireConversationsLink: null,
      claireViewChatGroupId: null,
      maxOpenIssues: 20,
      maxHumanIssues: 3,
      createdAt: 1_000,
      updatedAt: 1_000,
    };

    const res = await wakeProjectAgents({ DB: db } as unknown as Env, project, {
      kind: "chat.message",
      reason: "Private chat message from uri@example.com",
      actorEmail: "uri@example.com",
      skipLedgerEvent: true,
      liveStep: "Replying in chat",
      eventMetadata: {
        userEmail: "uri@example.com",
        body: "Super private question about pricing",
      },
    });

    expect(res.woken).toBe(true);
    // Nothing written into shared project events (Log tab)
    expect(events).toHaveLength(0);
    // Wake event queued for Claire with full private context
    expect(wakeEvents).toHaveLength(1);
    expect(wakeEvents[0].kind).toBe("chat.message");
    // Live run step is generic — never leaks private message body
    expect(res.run?.currentStep).toBe("Starting: Replying in chat");
    expect(String(res.run?.currentStep ?? "")).not.toContain("Super private");
  });

  it("allows human-scoped tokens on /chat and blocks /agent/chat and /agent/reply_chat", () => {
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/chat")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/chat")).toBe(true);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/chat/read")).toBe(true);
    expect(isAllowedForHumanToken("GET", "/api/projects/prj_1/agent/chat")).toBe(false);
    expect(isAllowedForHumanToken("POST", "/api/projects/prj_1/agent/reply_chat")).toBe(false);
  });

  it("treats chat.message as a fast interrupting wake in dcl watch and formats private reply instructions", () => {
    const wake: WakeEventMsg = {
      id: 42,
      projectId: "prj_1",
      kind: "chat.message",
      actor: "rachel@example.com",
      summary: "Private chat message from rachel@example.com",
      payload: {
        userEmail: "rachel@example.com",
        body: "How many shoppers picked Zara today?",
      },
      createdAt: 1_000,
    };

    expect(isInterruptingWake(wake)).toBe(true);
    expect(computeWakeDebounceMs([wake], 5_000)).toBe(250);
    expect(computeInterruptCoalesceMs([wake], 1_500, 5_000)).toBe(250);
    expect(describeWakeReason([wake])).toBe("chat message");

    const prompt = buildWakePrompt("prj_1", [wake]);
    expect(prompt).toContain("PRIVATE CHAT MESSAGE(S)");
    expect(prompt).toContain("rachel@example.com");
    expect(prompt).toContain("How many shoppers picked Zara today?");
    expect(prompt).toContain("dcl chat reply --project prj_1 --user rachel@example.com");
    expect(prompt).toContain("Never quote or disclose one user's private chat");
  });

  it("renders ChatTab without the redundant top banner or Open issue button, and shows quoted highlight context cleanly", () => {
    const html = renderToStaticMarkup(
      <ChatTab
        projectId="prj_1"
        projectSlug="ensemble"
        projectName="Ensemble"
        projectStatus="active"
        quotedHighlight={{
          id: "hl:1",
          type: "highlight",
          source: "explicit",
          kind: "highlight",
          badge: "Highlight",
          projectId: "prj_1",
          projectSlug: "ensemble",
          projectName: "Ensemble",
          timestamp: 1_750_000_000_000,
          author: "claire",
          title: "Zara leads",
          tldr: "Zara leads with 42 shoppers this week.",
          issueNumber: null,
        }}
        onClearQuotedHighlight={() => {}}
        messages={[
          {
            id: "cht_1",
            projectId: "prj_1",
            userEmail: "uri@example.com",
            authorType: "human",
            authorName: "uri@example.com",
            body: "> [Highlight] Zara leads with 42 shoppers.\n\nShow me users per store",
            createdAt: 1_750_000_000_000,
          },
          {
            id: "cht_2",
            projectId: "prj_1",
            userEmail: "uri@example.com",
            authorType: "agent",
            authorName: "claire",
            body: "Zara leads with 42 shoppers.",
            model: "claude-sonnet-4-6",
            createdAt: 1_750_000_005_000,
          },
        ]}
        issues={[]}
        runs={[]}
        onSendMessage={async () => {}}
        onMarkRead={() => {}}
        onOpenIssueNumber={() => {}}
      />,
    );

    expect(html).not.toContain("Private chat with Claire");
    expect(html).not.toContain("only visible to you");
    expect(html).not.toContain("Open issue");
    expect(html).toContain('data-quoted-highlight="hl:1"');
    expect(html).toContain("Zara leads with 42 shoppers this week.");
    expect(html).toContain("Say something about this highlight…");
    expect(html).toContain("Show me users per store");
    expect(html).toContain("Zara leads with 42 shoppers.");
  });

  it("renders MetricWidget table and horizontal breakdown views cleanly", () => {
    const tableJson = JSON.stringify({
      title: "Users & clicks per store",
      value: "12 stores",
      subtitle: "Shoppers selecting each store vs outbound clicks",
      chart: "table",
      rows: Array.from({ length: 12 }, (_, idx) => ({
        store: idx === 0 ? "Zara" : `Store ${idx + 1}`,
        users: 50 - idx * 3,
        clicks: 20 - idx,
      })),
    });
    const tableHtml = renderToStaticMarkup(<MetricWidget rawCode={tableJson} />);
    expect(tableHtml).toContain("Users &amp; clicks per store");
    expect(tableHtml).toContain("Zara");
    expect(tableHtml).toContain("Show all 12 rows (+2 more)");

    const rankedBarsJson = JSON.stringify({
      title: "Clicks by store",
      value: "120 clicks",
      chart: "bar",
      series: Array.from({ length: 8 }, (_, idx) => ({
        label: idx === 0 ? "Terminal X" : `Brand ${idx + 1}`,
        value: 30 - idx * 2,
      })),
    });
    const barsHtml = renderToStaticMarkup(<MetricWidget rawCode={rankedBarsJson} />);
    expect(barsHtml).toContain("Terminal X");
    expect(barsHtml).toContain('aria-label="Breakdown"');
  });

  it("omits live badge and header refresh button on Safescript MetricWidget while keeping inspect button", () => {
    const safescriptCode = `// title: Daily visits\nmain = () => ({ value: "42", chart: "none" })`;
    const html = renderToStaticMarkup(
      <MetricWidget rawCode={safescriptCode} projectId="prj_1" />,
    );
    expect(html).toContain("Daily visits");
    expect(html).not.toContain(">live<");
    expect(html).not.toContain("Refresh live metric");
    expect(html).toContain('aria-label="Inspect Safescript"');
  });

  it("keeps all React hooks in App.tsx strictly above early returns (no React #310)", () => {
    const appSource = readFileSync(resolve(process.cwd(), "src/App.tsx"), "utf8");
    const appBodyStart = appSource.indexOf("export const App = () => {");
    expect(appBodyStart).toBeGreaterThan(-1);
    const appBody = appSource.slice(appBodyStart);
    const firstEarlyReturn = appBody.search(/\n  if \([^)]*\) \{\n    return \(/);
    expect(firstEarlyReturn).toBeGreaterThan(-1);
    const afterEarlyReturn = appBody.slice(firstEarlyReturn);
    expect(afterEarlyReturn).not.toMatch(/\buse(State|Effect|Memo|Callback|Ref)\s*\(/);
  });
});
