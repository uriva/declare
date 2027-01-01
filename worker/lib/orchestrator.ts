import type { Env } from "../types";
import type { AgentRun, Project, WakeDeliveryMode, WakeEvent } from "../../src/types";
import { deleteProjectChatData } from "./chat";
import { dispatchAgentPushPings } from "./agentMembers";
import {
  advanceProjectSchedule,
  enqueueWakeEvent,
  listConnectedAgentWatchers,
  listDueProjectSchedules,
} from "./controlPlane";
import { runProactiveChecks } from "./proactive";
import {
  appendEvent,
  getProjectById,
  touchIssueWorkerRun,
  updateClaireRunStep,
} from "./store";

export const resolveBaseUrl = (env: Env, fallbackOrigin?: string): string =>
  (env.BASE_URL || fallbackOrigin || "http://localhost:8787").replace(/\/+$/, "");

export const MAX_DIRECT_WAKE_PROMPT_LENGTH = 8_000;

export const buildDirectWakePayload = (input: {
  actorEmail: string;
  prompt?: string | null;
}): {
  reason: string;
  taskDescription: string;
  eventMetadata: Record<string, unknown>;
} => {
  const trimmed = (input.prompt ?? "").trim();
  if (!trimmed) {
    return {
      reason: "Manual ping",
      taskDescription: `Manual ping from ${input.actorEmail}: check project state, open issues, active locks, and unmet Goals.`,
      eventMetadata: { requestedBy: input.actorEmail },
    };
  }

  const singleLine = trimmed.replace(/\s+/g, " ");
  const snippet =
    singleLine.length > 130 ? `${singleLine.slice(0, 127)}...` : singleLine;

  return {
    reason: `Request: ${snippet}`,
    taskDescription: `Direct request from ${input.actorEmail}:\n\n${trimmed}`,
    eventMetadata: {
      requestedBy: input.actorEmail,
      prompt: trimmed,
    },
  };
};

export const markClaireStartingIfWatched = async (
  db: D1Database,
  projectId: string,
  reason: string,
): Promise<AgentRun | null> => {
  try {
    const watchers = await listConnectedAgentWatchers(db, projectId);
    if (watchers.length === 0) return null;
    const cleanReason = reason.replace(/\s+/g, " ").trim().slice(0, 200);
    return await updateClaireRunStep(
      db,
      projectId,
      cleanReason ? `Starting: ${cleanReason}` : "Starting...",
      null,
      "claire",
    );
  } catch {
    // Non-fatal: run status is best-effort visibility
    return null;
  }
};

export const wakeProjectAgents = async (
  env: Env,
  project: Project,
  input: {
    kind?: string;
    reason: string;
    taskDescription?: string;
    actorEmail?: string | null;
    eventMetadata?: Record<string, unknown> | null;
    causeEventId?: string | null;
    targetAgent?: string | null;
    deliveryMode?: WakeDeliveryMode | null;
    skipLedgerEvent?: boolean;
    liveStep?: string | null;
  },
): Promise<{
  woken: boolean;
  wakeEvent?: WakeEvent;
  run?: AgentRun | null;
  message?: string;
}> => {
  if (project.status !== "active") {
    return {
      woken: false,
      message: `Project is ${project.status}; wake event was not queued.`,
    };
  }

  const actor = input.actorEmail || "system";
  const kind = input.kind || "project.wake";

  let causeEventId = input.causeEventId ?? null;
  if (!input.skipLedgerEvent) {
    const ledgerEvent = await appendEvent(env.DB, {
      projectId: project.id,
      actor,
      action: "agent.wake_queued",
      summary: input.actorEmail
        ? `Queued wake: ${input.reason}`
        : `Wake queued: ${input.reason}`,
      targetType: "project",
      targetId: project.id,
      causeEventId: input.causeEventId ?? null,
      metadata: input.eventMetadata ?? null,
    });
    causeEventId = input.causeEventId ?? ledgerEvent.id;
  }

  const wakeEvent = await enqueueWakeEvent(env.DB, {
    projectId: project.id,
    kind,
    actor,
    summary: input.reason,
    payload: {
      ...(input.eventMetadata ?? {}),
      ...(input.taskDescription ? { instructions: input.taskDescription } : {}),
    },
    causeEventId,
    ...(input.targetAgent ? { targetAgent: input.targetAgent } : {}),
    ...(input.deliveryMode ? { deliveryMode: input.deliveryMode } : {}),
  });

  // Best-effort signed push ping to subscribed cloud agents (e.g. prompt2bot, muse, instinct)
  void dispatchAgentPushPings(env.DB, wakeEvent).catch(() => {});

  let run: AgentRun | null = null;
  try {
    run = await markClaireStartingIfWatched(
      env.DB,
      project.id,
      input.liveStep?.trim() || input.reason,
    );
    if (run) {
      const meta = input.eventMetadata;
      const issueId =
        meta && typeof meta.issueId === "string" && meta.issueId.trim()
          ? meta.issueId.trim()
          : null;
      const issueNumber =
        meta &&
        typeof meta.issueNumber === "number" &&
        Number.isInteger(meta.issueNumber) &&
        meta.issueNumber > 0
          ? meta.issueNumber
          : null;
      const assigneeType =
        meta && typeof meta.assigneeType === "string" ? meta.assigneeType : null;
      const issueStatus =
        meta && typeof meta.issueStatus === "string"
          ? meta.issueStatus
          : "open";
      if (
        issueId &&
        issueNumber &&
        issueStatus === "open" &&
        assigneeType === "bot"
      ) {
        const step =
          input.kind === "issue.human_opened"
            ? "Picked up new issue"
            : input.kind === "issue.human_replied"
              ? "Responding to reply"
              : input.reason.slice(0, 120);
        await touchIssueWorkerRun(env.DB, {
          projectId: project.id,
          issueId,
          issueNumber,
          currentStep: step,
          agentName: "claire",
        });
      }
    }
  } catch {
    // Non-fatal: run status is best-effort visibility
  }

  return {
    woken: true,
    wakeEvent,
    run,
  };
};

// Backwards-compatible alias while callers migrate to wakeProjectAgents
export const wakeClaire = wakeProjectAgents;

export const deleteProject = async (
  env: Env,
  project: Project,
): Promise<void> => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM api_tokens WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM project_agent_state WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM agent_watchers WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM wake_events WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM project_locks WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM project_webhooks WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM project_schedules WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM issue_comments WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM agent_runs WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM issues WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM project_members WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM issue_reads WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM pending_issue_emails WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM widget_cache WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM project_movie_cuts WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM project_movie_highlights WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM subscriptions WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM project_secrets WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM doc_versions WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM events WHERE project_id = ?").bind(project.id),
    env.DB.prepare("DELETE FROM projects WHERE id = ?").bind(project.id),
  ]);
  await env.DB
    .prepare("DELETE FROM project_turn_issues WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM project_usage WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM vault_access_logs WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM project_highlights WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare(
      "DELETE FROM project_media_chunks WHERE media_id IN (SELECT id FROM project_media WHERE project_id = ?)",
    )
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM project_media WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM oauth_pending_states WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM graph_failures WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await deleteProjectChatData(env.DB, project.id);
  await env.DB
    .prepare("DELETE FROM shared_file_projects WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM issue_snoozes WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM issue_notifications WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM project_agents WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM board_messages WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
  await env.DB
    .prepare("DELETE FROM proactive_state WHERE project_id = ?")
    .bind(project.id)
    .run()
    .catch(() => {});
};

export const runCronTick = async (env: Env, now = Date.now()): Promise<void> => {
  const { results } = await env.DB
    .prepare("SELECT id FROM projects WHERE status = 'active'")
    .all();

  for (const raw of results as Array<Record<string, unknown>>) {
    const project = await getProjectById(env.DB, String(raw.id));
    if (!project) continue;

    // 1. Wake agents on open agent-assigned issues whose scheduled follow-up time is due
    let dueIssueRows: unknown[] = [];
    try {
      const res = await env.DB
        .prepare(
          `SELECT id, number, title, assignee_label, kind, experiment_json
           FROM issues
           WHERE project_id = ?
             AND status = 'open'
             AND assignee_type = 'bot'
             AND next_wake_at IS NOT NULL
             AND next_wake_at <= ?
           ORDER BY next_wake_at ASC`,
        )
        .bind(project.id, now)
        .all();
      dueIssueRows = res.results;
    } catch {
      const res = await env.DB
        .prepare(
          `SELECT id, number, title, assignee_label, kind
           FROM issues
           WHERE project_id = ?
             AND status = 'open'
             AND assignee_type = 'bot'
             AND next_wake_at IS NOT NULL
             AND next_wake_at <= ?
           ORDER BY next_wake_at ASC`,
        )
        .bind(project.id, now)
        .all();
      dueIssueRows = res.results;
    }

    const dueIssues = dueIssueRows as Array<{
      id: string;
      number: number;
      title: string;
      assignee_label: string;
      kind?: string;
      experiment_json?: string | null;
    }>;

    const dueExperiments = dueIssues.filter((i) => i.kind === "experiment");
    const dueRegular = dueIssues.filter((i) => i.kind !== "experiment");

    if (dueExperiments.length > 0) {
      for (const item of dueExperiments) {
        await env.DB
          .prepare(
            "UPDATE issues SET next_wake_at = NULL, updated_at = ? WHERE id = ?",
          )
          .bind(now, item.id)
          .run();
        await touchIssueWorkerRun(env.DB, {
          projectId: project.id,
          issueId: item.id,
          issueNumber: item.number,
          currentStep: "Experiment evaluation due",
          agentName: item.assignee_label || "claire",
        });

        let expMeta: Record<string, unknown> | null = null;
        if (typeof item.experiment_json === "string" && item.experiment_json.trim()) {
          try {
            expMeta = JSON.parse(item.experiment_json) as Record<string, unknown>;
          } catch {
            expMeta = null;
          }
        }
        const evt = await appendEvent(env.DB, {
          projectId: project.id,
          actor: "cron",
          action: "experiment.eval_due",
          summary: `Experiment evaluation due for #${item.number}: "${item.title}"`,
          targetType: "issue",
          targetId: item.id,
        });
        const baselineLine =
          expMeta?.baseline && typeof expMeta.baseline === "object"
            ? `Baseline: ${JSON.stringify(expMeta.baseline)}`
            : "Baseline: compare against live widget metrics";
        await wakeProjectAgents(env, project, {
          kind: "experiment.eval_due",
          reason: `Experiment eval due (#${item.number}): ${item.title}`,
          causeEventId: evt.id,
          eventMetadata: {
            issueId: item.id,
            issueNumber: item.number,
            experiment: expMeta,
          },
          taskDescription: [
            `Experiment #${item.number} ("${item.title}") has reached its evaluation time.`,
            expMeta?.hypothesis ? `Hypothesis: ${String(expMeta.hypothesis)}` : "",
            baselineLine,
            expMeta?.winCriteria ? `Win criteria: ${String(expMeta.winCriteria)}` : "",
            expMeta?.killCriteria ? `Kill criteria: ${String(expMeta.killCriteria)}` : "",
            "",
            `Compare live widget/external metrics against the baseline and win/kill criteria, then record an explicit verdict with \`dcl issue verdict ${item.number} scale|pivot|kill --learning "..."\` and commit a dated 2-line learning to \`# Strategy\`.`,
          ]
            .filter(Boolean)
            .join("\n"),
        });
      }
    }

    if (dueRegular.length > 0) {
      for (const item of dueRegular) {
        await env.DB
          .prepare(
            "UPDATE issues SET next_wake_at = NULL, updated_at = ? WHERE id = ?",
          )
          .bind(now, item.id)
          .run();
        await touchIssueWorkerRun(env.DB, {
          projectId: project.id,
          issueId: item.id,
          issueNumber: item.number,
          currentStep: "Scheduled follow-up due",
          agentName: item.assignee_label || "claire",
        });
      }

      const nums = dueRegular.map((i) => `#${i.number}`).join(", ");
      const evt = await appendEvent(env.DB, {
        projectId: project.id,
        actor: "cron",
        action: "issue.wake_due",
        summary: `Scheduled follow-up due for ${nums}`,
        targetType: "project",
        targetId: project.id,
      });

      const issueLines = dueRegular
        .map((i) => `- #${i.number} (${i.id}): "${i.title}"`)
        .join("\n");

      await wakeProjectAgents(env, project, {
        kind: "issue.wake_due",
        reason: `Scheduled follow-up due (${nums})`,
        causeEventId: evt.id,
        eventMetadata: {
          issueNumbers: dueRegular.map((i) => i.number),
        },
        taskDescription: `Scheduled issue follow-ups are now due:\n${issueLines}\n\nInspect external state, verify whether the awaited change landed, and update/close or escalate accordingly.`,
      });
    }

    // 2. Fire any due recurring or one-shot D1 schedules for this project
    const dueSchedules = await listDueProjectSchedules(env.DB, project.id, now);
    for (const schedule of dueSchedules) {
      const isOneShot = schedule.intervalMinutes <= 0;
      await advanceProjectSchedule(env.DB, schedule, now);
      const evt = await appendEvent(env.DB, {
        projectId: project.id,
        actor: "cron",
        action: "schedule.due",
        summary: isOneShot
          ? `One-shot wakeup due: ${schedule.name}`
          : `Scheduled check due: ${schedule.name}`,
        targetType: "project",
        targetId: project.id,
        metadata: {
          scheduleId: schedule.id,
          name: schedule.name,
          intervalMinutes: schedule.intervalMinutes,
          oneShot: isOneShot,
        },
      });
      await wakeProjectAgents(env, project, {
        kind: "schedule.due",
        reason: isOneShot
          ? `Scheduled wakeup: ${schedule.name}`
          : `Scheduled check: ${schedule.name}`,
        causeEventId: evt.id,
        eventMetadata: {
          scheduleId: schedule.id,
          scheduleName: schedule.name,
          intervalMinutes: schedule.intervalMinutes,
          oneShot: isOneShot,
        },
        taskDescription: schedule.prompt,
      });
    }
    // 3. Clean up expired human snoozes and surface them as unread again
    try {
      const { results: expiredSnoozeRows } = await env.DB
        .prepare(
          `SELECT s.user_email, s.issue_id, i.status
           FROM issue_snoozes s
           INNER JOIN issues i ON i.id = s.issue_id
           WHERE s.project_id = ?
             AND s.snoozed_until <= ?`,
        )
        .bind(project.id, now)
        .all();

      for (const row of expiredSnoozeRows as Array<{
        user_email: string;
        issue_id: string;
        status: string;
      }>) {
        if (row.status === "open") {
          await env.DB.batch([
            env.DB
              .prepare(
                `INSERT INTO issue_reads (user_email, issue_id, project_id, last_read_at)
                 VALUES (?, ?, ?, 0)
                 ON CONFLICT(user_email, issue_id) DO UPDATE SET last_read_at = 0`,
              )
              .bind(row.user_email, row.issue_id, project.id),
            env.DB
              .prepare(
                "DELETE FROM issue_snoozes WHERE user_email = ? AND issue_id = ?",
              )
              .bind(row.user_email, row.issue_id),
          ]);
        } else {
          await env.DB
            .prepare(
              "DELETE FROM issue_snoozes WHERE user_email = ? AND issue_id = ?",
            )
            .bind(row.user_email, row.issue_id)
            .run();
        }
      }
    } catch {
      // Table may not exist yet during rolling migration
    }
  }

  // 4. Anti-waste proactive stagnation, empty-pipeline, stale-model, and swarm-stall checks
  await runProactiveChecks(env, now).catch(() => []);
};
