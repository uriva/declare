import type { Issue, IssueComment, Project } from "../../src/types";
import type { Env } from "../types";
import { escapeHtml, renderEmailMarkdown } from "./emailMarkdown";
import { appendEvent } from "./store";

export const DEFAULT_EMAIL_FROM = "declare <no-reply@example.com>";
const FORWARD_EMAIL_ENDPOINT = "https://api.forwardemail.net/v1/emails";
const MAX_URGENT_BODY_CHARS = 3500;

export interface BuiltEmail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendEmailResult {
  sent: boolean;
  skipped?: string;
  error?: string;
  status?: number;
}

const sendForwardEmail = async (
  env: Pick<Env, "FORWARD_EMAIL_API_KEY">,
  email: BuiltEmail,
  fetcher: typeof fetch = fetch,
): Promise<SendEmailResult> => {
  const apiKey = env.FORWARD_EMAIL_API_KEY?.trim();
  if (!apiKey) {
    return { sent: false, skipped: "FORWARD_EMAIL_API_KEY not configured" };
  }
  const to = email.to?.trim();
  if (!to || !to.includes("@")) {
    return { sent: false, skipped: "Invalid recipient email" };
  }

  try {
    const res = await fetcher(FORWARD_EMAIL_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${apiKey}`,
      },
      body: JSON.stringify({ ...email, to, encoding: "utf-8" }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        sent: false,
        status: res.status,
        error: `Forward Email ${res.status}: ${errText.slice(0, 200)}`.trim(),
      };
    }
    return { sent: true, status: res.status };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
};

export interface MagicLinkEmailInput {
  to: string;
  magicUrl: string;
  code: string;
  ttlMinutes?: number;
  from?: string;
}

export const buildMagicLinkEmail = (
  input: MagicLinkEmailInput,
): BuiltEmail => {
  const ttlMinutes = input.ttlMinutes ?? 30;
  const to = input.to.trim().toLowerCase();
  const code = input.code.trim();
  const text = [
    `Sign in to declare using the link or code below (both expire in ${ttlMinutes} minutes):`,
    "",
    `Code: ${code}`,
    "",
    `Sign-in link: ${input.magicUrl}`,
    "",
    "If you didn't request this email, you can ignore it.",
  ].join("\n");

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#fafafa;color:#171717;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e5e5e5;border-radius:12px;padding:24px;">
      <p style="margin:0 0 12px;font-size:13px;font-weight:600;color:#0a0a0a;letter-spacing:-0.01em;">declare</p>
      <h1 style="margin:0 0 10px;font-size:18px;line-height:1.35;color:#0a0a0a;">Sign in to declare</h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#525252;">Click the button below or enter this code to sign in as <strong>${escapeHtml(to)}</strong>. Both expire in ${ttlMinutes} minutes.</p>
      <p style="margin:0 0 20px;">
        <a href="${escapeHtml(input.magicUrl)}" style="display:inline-block;padding:10px 18px;background:#0a0a0a;color:#ffffff;text-decoration:none;border-radius:9999px;font-size:13px;font-weight:500;">Sign in</a>
      </p>
      <div style="margin:0 0 20px;padding:14px 16px;background:#fafafa;border:1px solid #e5e5e5;border-radius:10px;">
        <p style="margin:0 0 6px;font-size:12px;color:#737373;">Or enter this code</p>
        <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:24px;font-weight:600;letter-spacing:0.22em;color:#0a0a0a;">${escapeHtml(code)}</p>
      </div>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#737373;">If you didn't request this email, you can safely ignore it.</p>
    </div>
  </body>
</html>`;

  return {
    from: input.from?.trim() || DEFAULT_EMAIL_FROM,
    to,
    subject: `Sign in to declare: ${code}`,
    text,
    html,
  };
};

export const sendMagicLinkEmail = async (
  env: Pick<Env, "FORWARD_EMAIL_API_KEY" | "EMAIL_FROM">,
  input: MagicLinkEmailInput,
  fetcher: typeof fetch = fetch,
): Promise<SendEmailResult> => {
  const email = buildMagicLinkEmail({
    ...input,
    from: input.from ?? env.EMAIL_FROM,
  });
  return sendForwardEmail(env, email, fetcher);
};

export interface NewSignupAlertInput {
  adminEmail: string;
  userEmail: string;
  baseUrl: string;
  signedUpAt?: Date;
  from?: string;
}

export const buildNewSignupAlertEmail = (
  input: NewSignupAlertInput,
): BuiltEmail => {
  const cleanBase = input.baseUrl.replace(/\/+$/, "");
  const userEmail = input.userEmail.trim().toLowerCase();
  const timestamp = (input.signedUpAt ?? new Date()).toISOString();

  const text = [
    "New user signed up on declare:",
    "",
    `Email: ${userEmail}`,
    `Time: ${timestamp}`,
    "",
    cleanBase,
  ].join("\n");

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#fafafa;color:#171717;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e5e5e5;border-radius:12px;padding:24px;">
      <p style="margin:0 0 8px;font-size:12px;color:#737373;letter-spacing:0.02em;">declare · new signup</p>
      <h1 style="margin:0 0 12px;font-size:18px;line-height:1.35;color:#0a0a0a;">${escapeHtml(userEmail)}</h1>
      <p style="margin:0 0 18px;font-size:13px;color:#525252;">Signed up at ${escapeHtml(timestamp)}.</p>
      <p style="margin:0;">
        <a href="${escapeHtml(cleanBase)}" style="display:inline-block;padding:8px 14px;background:#0a0a0a;color:#ffffff;text-decoration:none;border-radius:9999px;font-size:12px;font-weight:500;">Open declare</a>
      </p>
    </div>
  </body>
</html>`;

  return {
    from: input.from?.trim() || DEFAULT_EMAIL_FROM,
    to: input.adminEmail.trim().toLowerCase(),
    subject: `[declare] New signup: ${userEmail}`,
    text,
    html,
  };
};

export const sendNewSignupAlertEmail = async (
  env: Pick<Env, "FORWARD_EMAIL_API_KEY" | "EMAIL_FROM">,
  input: NewSignupAlertInput,
  fetcher: typeof fetch = fetch,
): Promise<SendEmailResult> => {
  const email = buildNewSignupAlertEmail({
    ...input,
    from: input.from ?? env.EMAIL_FROM,
  });
  return sendForwardEmail(env, email, fetcher);
};

export interface CollaboratorInviteEmailInput {
  to: string;
  invitedBy: string;
  projectName: string;
  role: "admin" | "member";
  inviteUrl: string;
  ttlDays?: number;
  from?: string;
}

export const buildCollaboratorInviteEmail = (
  input: CollaboratorInviteEmailInput,
): BuiltEmail => {
  const to = input.to.trim().toLowerCase();
  const inviter = input.invitedBy.trim().toLowerCase();
  const roleLabel = input.role === "admin" ? "an admin" : "a collaborator";
  const ttlDays = input.ttlDays ?? 7;
  const ttlLabel = ttlDays === 1 ? "24 hours" : `${ttlDays} days`;

  const text = [
    `${inviter} invited you as ${roleLabel} on "${input.projectName}" in declare.`,
    "",
    `Open ${input.projectName}: ${input.inviteUrl}`,
    "",
    `This sign-in link expires in ${ttlLabel}. You can always sign in later with your email on declare.`,
  ].join("\n");

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#fafafa;color:#171717;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e5e5e5;border-radius:12px;padding:24px;">
      <p style="margin:0 0 8px;font-size:12px;color:#737373;letter-spacing:0.02em;">declare · invitation</p>
      <h1 style="margin:0 0 10px;font-size:18px;line-height:1.35;color:#0a0a0a;">Join ${escapeHtml(input.projectName)}</h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#525252;"><strong>${escapeHtml(inviter)}</strong> invited you as ${escapeHtml(roleLabel)} on <strong>${escapeHtml(input.projectName)}</strong>.</p>
      <p style="margin:0 0 20px;">
        <a href="${escapeHtml(input.inviteUrl)}" style="display:inline-block;padding:10px 18px;background:#0a0a0a;color:#ffffff;text-decoration:none;border-radius:9999px;font-size:13px;font-weight:500;">Open ${escapeHtml(input.projectName)}</a>
      </p>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#737373;">This one-click sign-in link expires in ${escapeHtml(ttlLabel)}. After that, you can sign in anytime with ${escapeHtml(to)}.</p>
    </div>
  </body>
</html>`;

  return {
    from: input.from?.trim() || DEFAULT_EMAIL_FROM,
    to,
    subject: `[${input.projectName}] ${inviter} invited you to collaborate on declare`,
    text,
    html,
  };
};

export const sendCollaboratorInviteEmail = async (
  env: Pick<Env, "FORWARD_EMAIL_API_KEY" | "EMAIL_FROM">,
  input: CollaboratorInviteEmailInput,
  fetcher: typeof fetch = fetch,
): Promise<SendEmailResult> => {
  const email = buildCollaboratorInviteEmail({
    ...input,
    from: input.from ?? env.EMAIL_FROM,
  });
  return sendForwardEmail(env, email, fetcher);
};

export type UrgentIssueEmailReason =
  | "opened"
  | "updated"
  | "reassigned"
  | "kill_proposal";

export interface UrgentIssueEmailInput {
  project: Pick<Project, "name" | "slug" | "ownerEmail">;
  issue: Pick<
    Issue,
    "number" | "title" | "body" | "kind" | "proposedDocEdit"
  > & {
    assigneeType?: Issue["assigneeType"];
    assigneeLabel?: string | null;
  };
  comment?: Pick<IssueComment, "id" | "body" | "proposedDocEdit"> | null;
  reason: UrgentIssueEmailReason;
  baseUrl: string;
  toEmail?: string;
  from?: string;
}

const truncateUrgentBody = (body: string): string => {
  const trimmed = body.trim();
  if (trimmed.length <= MAX_URGENT_BODY_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_URGENT_BODY_CHARS).trimEnd()}\n\n…(truncated — open issue on declare to read the rest)`;
};

const formatUrgentHeadline = (
  issueNumber: number,
  reason: UrgentIssueEmailReason,
  assigneeType?: Issue["assigneeType"],
): string => {
  if (reason === "kill_proposal") {
    return `Claire flagged a kill proposal for this project as urgent in #${issueNumber}.`;
  }
  if (reason === "reassigned") {
    return `Claire updated #${issueNumber} as urgent and assigned it to you.`;
  }
  if (reason === "updated") {
    return `Claire posted an urgent update on #${issueNumber}.`;
  }
  if (assigneeType === "human") {
    return `Claire opened #${issueNumber} as urgent and assigned it to you.`;
  }
  return `Claire flagged #${issueNumber} as urgent.`;
};

const resolveUrgentRecipient = (
  input: Pick<UrgentIssueEmailInput, "project" | "issue" | "toEmail">,
): string => {
  const candidate =
    input.toEmail?.trim() ||
    (input.issue.assigneeLabel?.includes("@")
      ? input.issue.assigneeLabel.trim()
      : "") ||
    input.project.ownerEmail;
  return candidate.toLowerCase();
};

export const buildUrgentIssueEmail = (
  input: UrgentIssueEmailInput,
): BuiltEmail => {
  const cleanBase = input.baseUrl.replace(/\/+$/, "");
  const issueUrl = `${cleanBase}/projects/${encodeURIComponent(input.project.slug)}/issues/${input.issue.number}${
    input.comment ? `#comment-${encodeURIComponent(input.comment.id)}` : ""
  }`;

  const subjectPrefix =
    input.reason === "kill_proposal" || input.issue.kind === "kill_proposal"
      ? `[Urgent · ${input.project.name}] Kill proposal #${input.issue.number}`
      : `[Urgent · ${input.project.name}] #${input.issue.number}`;
  const subject = `${subjectPrefix}: ${input.issue.title}`;

  const headline = formatUrgentHeadline(
    input.issue.number,
    input.reason,
    input.issue.assigneeType,
  );
  const rawContent = input.comment ? input.comment.body : input.issue.body;
  const content = truncateUrgentBody(rawContent);
  const hasDocDiff = Boolean(
    input.comment?.proposedDocEdit ?? input.issue.proposedDocEdit,
  );

  const textParts = [
    headline,
    "",
    `#${input.issue.number} ${input.issue.title}`,
    "",
    content,
  ];
  if (hasDocDiff) {
    textParts.push("", "Includes a proposed document diff for your review.");
  }
  textParts.push("", `Open on declare: ${issueUrl}`);

  const renderedBodyHtml = renderEmailMarkdown(content, {
    issueUrlForNumber: (num) =>
      `${cleanBase}/projects/${encodeURIComponent(input.project.slug)}/issues/${num}`,
    issueUrl,
  });
  const diffNoteHtml = hasDocDiff
    ? `<p style="margin:16px 0 0;padding:10px 12px;border-radius:8px;background:#f5f5f5;color:#171717;font-size:13px;">Includes a proposed document diff for your review.</p>`
    : "";

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#fafafa;color:#171717;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e5e5;border-radius:12px;padding:24px;">
      <p style="margin:0 0 8px;font-size:12px;letter-spacing:0.02em;"><span style="color:#dc2626;font-weight:600;">Urgent</span> <span style="color:#737373;">· ${escapeHtml(input.project.name)} · declare</span></p>
      <p style="margin:0 0 16px;font-size:14px;color:#525252;">${escapeHtml(headline)}</p>
      <h1 style="margin:0 0 14px;font-size:18px;line-height:1.35;color:#0a0a0a;">#${input.issue.number} ${escapeHtml(input.issue.title)}</h1>
      <div style="font-size:14px;line-height:1.6;color:#262626;white-space:normal;word-break:break-word;">${renderedBodyHtml}</div>
      ${diffNoteHtml}
      <p style="margin:24px 0 0;">
        <a href="${escapeHtml(issueUrl)}" style="display:inline-block;padding:10px 16px;background:#0a0a0a;color:#ffffff;text-decoration:none;border-radius:9999px;font-size:13px;font-weight:500;">Open #${input.issue.number} on declare</a>
      </p>
    </div>
  </body>
</html>`;

  return {
    from: input.from?.trim() || DEFAULT_EMAIL_FROM,
    to: resolveUrgentRecipient(input),
    subject,
    text: textParts.join("\n"),
    html,
  };
};

export const sendUrgentIssueEmail = async (
  env: Pick<Env, "FORWARD_EMAIL_API_KEY" | "EMAIL_FROM">,
  input: UrgentIssueEmailInput,
  fetcher: typeof fetch = fetch,
): Promise<SendEmailResult> => {
  const email = buildUrgentIssueEmail({
    ...input,
    from: input.from ?? env.EMAIL_FROM,
  });
  return sendForwardEmail(env, email, fetcher);
};

export const notifyUrgentIssueEmail = async (
  env: Env,
  input: UrgentIssueEmailInput & {
    projectId: string;
    issueId: string;
    causeEventId?: string | null;
  },
  fetcher: typeof fetch = fetch,
): Promise<SendEmailResult> => {
  const recipient = resolveUrgentRecipient(input);
  const result = await sendUrgentIssueEmail(
    env,
    { ...input, toEmail: recipient },
    fetcher,
  );
  if (result.sent) {
    await appendEvent(env.DB, {
      projectId: input.projectId,
      actor: "system",
      action: "email.sent",
      summary: `Emailed ${recipient} (urgent) about #${input.issue.number}`,
      targetType: "issue",
      targetId: input.issueId,
      causeEventId: input.causeEventId ?? null,
      metadata: {
        to: recipient,
        issueNumber: input.issue.number,
        reason: input.reason,
        urgent: true,
        commentId: input.comment?.id ?? null,
      },
    }).catch(() => undefined);
  } else if (result.error) {
    await appendEvent(env.DB, {
      projectId: input.projectId,
      actor: "system",
      action: "email.failed",
      summary: `Failed to email ${recipient} (urgent) about #${input.issue.number}: ${result.error}`,
      targetType: "issue",
      targetId: input.issueId,
      causeEventId: input.causeEventId ?? null,
      metadata: {
        to: recipient,
        issueNumber: input.issue.number,
        reason: input.reason,
        urgent: true,
        error: result.error,
      },
    }).catch(() => undefined);
  }
  return result;
};
