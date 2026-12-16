import { describe, expect, it } from "vitest";
import {
  buildCollaboratorInviteEmail,
  buildMagicLinkEmail,
  buildNewSignupAlertEmail,
  buildUrgentIssueEmail,
  DEFAULT_EMAIL_FROM,
  notifyUrgentIssueEmail,
  sendCollaboratorInviteEmail,
  sendMagicLinkEmail,
  sendNewSignupAlertEmail,
  sendUrgentIssueEmail,
} from "../worker/lib/email";
import type { Env } from "../worker/types";

describe("auth, invite, and signup emails", () => {
  it("builds and sends a collaborator invite email with a 7-day one-click join link", async () => {
    const built = buildCollaboratorInviteEmail({
      to: "Alex@Example.com",
      invitedBy: "owner@example.com",
      projectName: "acme-app",
      role: "member",
      inviteUrl:
        "https://declare.example.com/auth/magic?token=abc&next=%2Fprojects%2Facme-app",
    });

    expect(built.from).toBe(DEFAULT_EMAIL_FROM);
    expect(built.to).toBe("alex@example.com");
    expect(built.subject).toContain("acme-app");
    expect(built.subject).toContain("owner@example.com");
    expect(built.text).toContain("a collaborator");
    expect(built.text).toContain("expires in 7 days");
    expect(built.html).toContain(
      "https://declare.example.com/auth/magic?token=abc",
    );
    expect(built.html).toContain("expires in 7 days");

    let postedTo = "";
    const sent = await sendCollaboratorInviteEmail(
      { FORWARD_EMAIL_API_KEY: "ZmFrZV9rZXk6" },
      {
        to: "Alex@Example.com",
        invitedBy: "owner@example.com",
        projectName: "acme-app",
        role: "member",
        inviteUrl:
          "https://declare.example.com/auth/magic?token=abc&next=%2Fprojects%2Facme-app",
      },
      async (_url, init) => {
        postedTo = JSON.parse(String(init?.body)).to;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    );
    expect(sent.sent).toBe(true);
    expect(postedTo).toBe("alex@example.com");
  });

  it("skips cleanly when FORWARD_EMAIL_API_KEY is unset and reports API errors safely", async () => {
    let called = false;
    const skipped = await sendMagicLinkEmail(
      {},
      {
        to: "alice@example.com",
        magicUrl: "https://declare.example.com/auth/magic?token=abc",
        code: "482913",
      },
      async () => {
        called = true;
        return new Response("ok", { status: 200 });
      },
    );
    expect(called).toBe(false);
    expect(skipped.sent).toBe(false);
    expect(skipped.skipped).toContain("FORWARD_EMAIL_API_KEY");

    const failed = await sendMagicLinkEmail(
      { FORWARD_EMAIL_API_KEY: "ZmFrZV9rZXk6" },
      {
        to: "alice@example.com",
        magicUrl: "https://declare.example.com/auth/magic?token=abc",
        code: "482913",
      },
      async () => new Response("rate limited", { status: 429 }),
    );
    expect(failed.sent).toBe(false);
    expect(failed.status).toBe(429);
    expect(failed.error).toContain("429");
  });

  it("builds and sends a clean sign-in email with both magic link and 6-digit code", async () => {
    const built = buildMagicLinkEmail({
      to: "NewUser@Example.com",
      magicUrl:
        "https://declare.example.com/auth/magic?token=tok_123&next=%2Fprojects%2Fp",
      code: "482913",
      ttlMinutes: 30,
    });

    expect(built.to).toBe("newuser@example.com");
    expect(built.subject).toBe("Sign in to declare: 482913");
    expect(built.text).toContain("both expire in 30 minutes");
    expect(built.text).toContain("Code: 482913");
    expect(built.text).toContain("token=tok_123");
    expect(built.html).toContain("newuser@example.com");
    expect(built.html).toContain("Both expire in 30 minutes");
    expect(built.html).toContain("482913");
    expect(built.html).toContain("&amp;next=");

    const requests: Array<{ url: string; init: RequestInit }> = [];
    const sent = await sendMagicLinkEmail(
      {
        FORWARD_EMAIL_API_KEY: "ZmFrZV9rZXk6",
        EMAIL_FROM: "Claire <claire@example.com>",
      },
      {
        to: "alice@example.com",
        magicUrl: "https://declare.example.com/auth/magic?token=abc",
        code: "190284",
      },
      async (url, init) => {
        requests.push({ url: String(url), init: init ?? {} });
        return new Response("ok", { status: 200 });
      },
    );
    expect(sent.sent).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://api.forwardemail.net/v1/emails");
    expect(
      (requests[0].init.headers as Record<string, string>).Authorization,
    ).toBe("Basic ZmFrZV9rZXk6");
    const parsedBody = JSON.parse(String(requests[0].init.body));
    expect(parsedBody.from).toBe("Claire <claire@example.com>");
    expect(parsedBody.to).toBe("alice@example.com");
    expect(parsedBody.subject).toContain("190284");
    expect(parsedBody.text).toContain("190284");
    expect(parsedBody.text).toContain("https://declare.example.com/auth/magic?token=abc");
  });

  it("builds and sends a new-signup alert email to admin", async () => {
    const built = buildNewSignupAlertEmail({
      adminEmail: "owner@example.com",
      userEmail: "Founder@Startup.io",
      baseUrl: "https://declare.example.com/",
      signedUpAt: new Date("2026-12-08T10:00:00.000Z"),
    });

    expect(built.to).toBe("owner@example.com");
    expect(built.subject).toBe("[declare] New signup: founder@startup.io");
    expect(built.text).toContain("founder@startup.io");
    expect(built.text).toContain("2026-12-08T10:00:00.000Z");
    expect(built.html).toContain("founder@startup.io");
    expect(built.html).toContain("https://declare.example.com");

    const sent = await sendNewSignupAlertEmail(
      { FORWARD_EMAIL_API_KEY: "ZmFrZV9rZXk6" },
      {
        adminEmail: "owner@example.com",
        userEmail: "founder@startup.io",
        baseUrl: "https://declare.example.com",
      },
      async () => new Response("ok", { status: 200 }),
    );
    expect(sent.sent).toBe(true);
  });
});

describe("urgent issue emails", () => {
  const baseProject = {
    name: "acme-app",
    slug: "acme-app",
    ownerEmail: "owner@example.com",
  };

  const baseIssue = {
    number: 14,
    title: "Checkout webhook failing in production",
    body: "Stripe checkouts have been returning 500 since **12:05**. See #12.\n\n<script>alert(1)</script>",
    kind: "goal_blocker" as const,
    assigneeType: "human" as const,
    assigneeLabel: "owner@example.com",
    proposedDocEdit: null,
  };

  it("builds an urgent email with clear subject, escaped HTML, #N links, and direct issue URL", () => {
    const built = buildUrgentIssueEmail({
      project: baseProject,
      issue: baseIssue,
      reason: "opened",
      baseUrl: "https://declare.example.com/",
    });

    expect(built.from).toBe(DEFAULT_EMAIL_FROM);
    expect(built.to).toBe("owner@example.com");
    expect(built.subject).toBe(
      "[Urgent · acme-app] #14: Checkout webhook failing in production",
    );
    expect(built.text).toContain(
      "Claire opened #14 as urgent and assigned it to you.",
    );
    expect(built.text).toContain(
      "https://declare.example.com/projects/acme-app/issues/14",
    );
    expect(built.html).toContain(">Urgent<");
    expect(built.html).not.toContain("<script>");
    expect(built.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(built.html).toContain(">12:05</strong>");
    expect(built.html).toContain(
      "https://declare.example.com/projects/acme-app/issues/12",
    );
  });

  it("links directly to the urgent comment and includes proposedDocEdit notice when present", () => {
    const built = buildUrgentIssueEmail({
      project: baseProject,
      issue: { ...baseIssue, assigneeLabel: "Claire" },
      comment: {
        id: "cmt_urgent_1",
        body: "Error rate jumped to 100% — needs your Stripe key rotation now.",
        proposedDocEdit: "# Updated doc",
      },
      reason: "updated",
      baseUrl: "https://declare.example.com",
    });

    expect(built.to).toBe("owner@example.com");
    expect(built.text).toContain("Claire posted an urgent update on #14.");
    expect(built.text).toContain(
      "Includes a proposed document diff for your review.",
    );
    expect(built.text).toContain(
      "https://declare.example.com/projects/acme-app/issues/14#comment-cmt_urgent_1",
    );
    expect(built.html).toContain("Includes a proposed document diff for your review.");
  });

  it("sends immediately and logs email.sent event via notifyUrgentIssueEmail", async () => {
    const loggedActions: Array<{ action: string; summary: string }> = [];
    const db = {
      prepare(sql: string) {
        let params: unknown[] = [];
        const stmt = {
          bind(...args: unknown[]) {
            params = args;
            return stmt;
          },
          async run() {
            if (sql.includes("INSERT INTO events")) {
              loggedActions.push({
                action: String(params[4]),
                summary: String(params[5]),
              });
            }
            return { success: true };
          },
        };
        return stmt;
      },
    } as unknown as D1Database;

    const env = {
      DB: db,
      FORWARD_EMAIL_API_KEY: "ZmFrZV9rZXk6",
    } as unknown as Env;

    const posted: Array<{ to: string; subject: string }> = [];
    const res = await notifyUrgentIssueEmail(
      env,
      {
        projectId: "prj_1",
        issueId: "iss_14",
        project: baseProject,
        issue: baseIssue,
        reason: "opened",
        baseUrl: "https://declare.example.com",
      },
      async (_url, init) => {
        const parsed = JSON.parse(String(init?.body));
        posted.push({ to: parsed.to, subject: parsed.subject });
        return new Response("ok", { status: 200 });
      },
    );

    expect(res.sent).toBe(true);
    expect(posted).toEqual([
      {
        to: "owner@example.com",
        subject:
          "[Urgent · acme-app] #14: Checkout webhook failing in production",
      },
    ]);
    expect(loggedActions).toEqual([
      {
        action: "email.sent",
        summary: "Emailed owner@example.com (urgent) about #14",
      },
    ]);

    const skipped = await sendUrgentIssueEmail(
      {},
      {
        project: baseProject,
        issue: baseIssue,
        reason: "kill_proposal",
        baseUrl: "https://declare.example.com",
      },
    );
    expect(skipped.sent).toBe(false);
    expect(skipped.skipped).toContain("FORWARD_EMAIL_API_KEY");
  });
});
