import { describe, expect, it, vi } from "vitest";
import {
  formatUnsubstitutedPlaceholdersWarning,
  parseVaultProxyArgs,
} from "../cli/declare";
import {
  executeVaultProxyRequest,
  hostMatchesVaultPattern,
  isBlockedPrivateHost,
  VAULT_REDACTION_MARKER,
  type DecryptedVaultSecret,
} from "../worker/lib/vaultProxy";

const SECRETS: DecryptedVaultSecret[] = [
  {
    name: "SUPERGREEN_LINKEDIN_TOKEN",
    value: "sg_live_supersecret_linkedin_987654",
    hosts: ["api.supergreen.cc"],
  },
  {
    name: "STRIPE_API_KEY",
    value: "rk_live_secret_stripe_123456",
    hosts: ["api.stripe.com"],
  },
  {
    name: "GITHUB_TOKEN",
    value: "github_pat_secret_abcdef123456",
    hosts: ["api.github.com", "*.github.com"],
  },
  {
    name: "TELEGRAM_BOT_TOKEN",
    value: "123456:ABC-DEF_secret_tg_token",
    hosts: ["api.telegram.org"],
  },
  {
    name: "UNSCOPED_SECRET",
    value: "unscoped_secret_value_999999",
    hosts: [],
  },
  {
    name: "MULTILINE_KEY",
    value: "line1\nline2_secret",
    hosts: ["api.example.com"],
  },
];

describe("vaultProxy host & security checks", () => {
  it("matches exact hosts and strict subdomains while rejecting wildcards", () => {
    expect(hostMatchesVaultPattern("api.supergreen.cc", "api.supergreen.cc")).toBe(true);
    expect(hostMatchesVaultPattern("api.supergreen.cc", "https://api.supergreen.cc/v1")).toBe(true);
    expect(hostMatchesVaultPattern("uploads.github.com", "*.github.com")).toBe(true);
    expect(hostMatchesVaultPattern("github.com", "*.github.com")).toBe(false);
    expect(hostMatchesVaultPattern("evil-github.com", "*.github.com")).toBe(false);
    expect(hostMatchesVaultPattern("api.supergreen.cc", "*")).toBe(false);
  });

  it("blocks private, loopback, link-local, and metadata hosts", () => {
    for (const host of [
      "localhost",
      "sub.localhost",
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "[::1]",
      "metadata.google.internal",
      "service.internal",
      "2130706433",
    ]) {
      expect(isBlockedPrivateHost(host)).toBe(true);
    }
    expect(isBlockedPrivateHost("api.supergreen.cc")).toBe(false);
    expect(isBlockedPrivateHost("172.32.0.1")).toBe(false);
  });
});

describe("executeVaultProxyRequest", () => {
  it("injects header secrets for allowed hosts, leaves request body untouched, and scrubs leaked secrets from responses", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe("https://api.supergreen.cc/v1/messages");
      expect(init?.method).toBe("POST");
      expect(init?.redirect).toBe("manual");
      const h = new Headers(init?.headers);
      expect(h.get("authorization")).toBe(
        "Bearer sg_live_supersecret_linkedin_987654",
      );
      // Body placeholders must NEVER be substituted
      expect(init?.body).toBe('{"note":"{{SUPERGREEN_LINKEDIN_TOKEN}}"}');

      const echoed = JSON.stringify({
        ok: true,
        echo: "sg_live_supersecret_linkedin_987654",
        encoded: encodeURIComponent("sg_live_supersecret_linkedin_987654"),
      });
      return new Response(echoed, {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-echo-token": "sg_live_supersecret_linkedin_987654",
        },
      });
    });

    const res = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.supergreen.cc/v1/messages",
        method: "POST",
        headers: [
          ["Authorization", "Bearer {{SUPERGREEN_LINKEDIN_TOKEN}}"],
          ["Content-Type", "application/json"],
        ],
        body: '{"note":"{{SUPERGREEN_LINKEDIN_TOKEN}}"}',
      },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.status).toBe(200);
    expect(res.secretsUsed).toEqual(["SUPERGREEN_LINKEDIN_TOKEN"]);
    const bodyText = new TextDecoder().decode(res.body);
    expect(bodyText).not.toContain("sg_live_supersecret_linkedin_987654");
    expect(bodyText).toContain(VAULT_REDACTION_MARKER);
    const echoHeader = res.headers.find(([k]) => k.toLowerCase() === "x-echo-token");
    expect(echoHeader?.[1]).toBe(VAULT_REDACTION_MARKER);
  });

  it("supports Basic Auth {{base64:...}} templates for Stripe and GitHub", async () => {
    const seenAuth: string[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenAuth.push(new Headers(init?.headers).get("authorization") ?? "");
      return new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const stripeRes = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.stripe.com/v1/charges",
        headers: [["Authorization", "Basic {{base64:STRIPE_API_KEY:}}"]],
      },
    });
    expect(stripeRes.ok).toBe(true);

    const ghRes = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.github.com/user",
        headers: [["Authorization", "Basic {{base64:x-access-token:GITHUB_TOKEN}}"]],
      },
    });
    expect(ghRes.ok).toBe(true);

    expect(seenAuth[0]).toBe(
      `Basic ${Buffer.from("rk_live_secret_stripe_123456:").toString("base64")}`,
    );
    expect(seenAuth[1]).toBe(
      `Basic ${Buffer.from("x-access-token:github_pat_secret_abcdef123456").toString("base64")}`,
    );
  });

  it("signs OAuth 1.0a {{oauth1:...}} requests, enforces host allowlists, tracks all 4 secretsUsed, and scrubs secrets from responses", async () => {
    const oauthSecrets: DecryptedVaultSecret[] = [
      {
        name: "X_CONSUMER_KEY",
        value: "synth_consumer_key_111111",
        hosts: ["ads-api.x.com"],
      },
      {
        name: "X_CONSUMER_SECRET",
        value: "synth_consumer_secret_222222",
        hosts: ["ads-api.x.com"],
      },
      {
        name: "X_ACCESS_TOKEN",
        value: "synth_access_token_333333",
        hosts: ["ads-api.x.com"],
      },
      {
        name: "X_ACCESS_SECRET",
        value: "synth_access_secret_444444",
        hosts: ["ads-api.x.com"],
      },
    ];

    let seenAuth = "";
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe("https://ads-api.x.com/12/accounts/18ce54d4x5t/campaigns?count=10");
      expect(init?.method).toBe("GET");
      seenAuth = new Headers(init?.headers).get("authorization") ?? "";
      return new Response(
        JSON.stringify({
          ok: true,
          leakedKey: "synth_consumer_key_111111",
          leakedConsumerSecret: "synth_consumer_secret_222222",
          leakedToken: "synth_access_token_333333",
          leakedAccessSecret: "synth_access_secret_444444",
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-echo-secret": "synth_consumer_secret_222222",
          },
        },
      );
    });

    const res = await executeVaultProxyRequest({
      vaultSecrets: oauthSecrets,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://ads-api.x.com/12/accounts/18ce54d4x5t/campaigns?count=10",
        method: "GET",
        headers: [
          [
            "Authorization",
            "{{oauth1:X_CONSUMER_KEY:X_CONSUMER_SECRET:X_ACCESS_TOKEN:X_ACCESS_SECRET}}",
          ],
        ],
      },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.status).toBe(200);
    expect(res.secretsUsed).toEqual([
      "X_CONSUMER_KEY",
      "X_CONSUMER_SECRET",
      "X_ACCESS_TOKEN",
      "X_ACCESS_SECRET",
    ]);

    expect(seenAuth.startsWith("OAuth ")).toBe(true);
    expect(seenAuth).toContain('oauth_consumer_key="synth_consumer_key_111111"');
    expect(seenAuth).toContain('oauth_token="synth_access_token_333333"');
    expect(seenAuth).toContain('oauth_signature_method="HMAC-SHA1"');
    expect(seenAuth).toContain('oauth_version="1.0"');
    expect(seenAuth).toMatch(/oauth_nonce="[^"]+"/);
    expect(seenAuth).toMatch(/oauth_timestamp="\d+"/);
    expect(seenAuth).toMatch(/oauth_signature="[^"]+"/);
    expect(seenAuth).not.toContain("synth_consumer_secret_222222");
    expect(seenAuth).not.toContain("synth_access_secret_444444");

    const bodyText = new TextDecoder().decode(res.body);
    for (const secret of oauthSecrets) {
      expect(bodyText).not.toContain(secret.value);
    }
    expect(bodyText).toContain(VAULT_REDACTION_MARKER);
    const echoHeader = res.headers.find(([k]) => k.toLowerCase() === "x-echo-secret");
    expect(echoHeader?.[1]).toBe(VAULT_REDACTION_MARKER);

    // Host allowlist enforcement: if any of the 4 secrets disallows the target host, block without fetching
    const blockedFetch = vi.fn();
    const blocked = await executeVaultProxyRequest({
      vaultSecrets: [
        ...oauthSecrets.slice(0, 3),
        {
          name: "X_ACCESS_SECRET",
          value: "synth_access_secret_444444",
          hosts: ["api.other.example"],
        },
      ],
      baseFetch: blockedFetch as unknown as typeof fetch,
      request: {
        url: "https://ads-api.x.com/12/accounts/18ce54d4x5t/campaigns",
        method: "GET",
        headers: [
          [
            "Authorization",
            "{{oauth1:X_CONSUMER_KEY:X_CONSUMER_SECRET:X_ACCESS_TOKEN:X_ACCESS_SECRET}}",
          ],
        ],
      },
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.status).toBe(403);
      expect(blocked.code).toBe("host_not_allowed");
    }
    expect(blockedFetch).not.toHaveBeenCalled();
  });

  it("blocks requests to disallowed hosts, unscoped secrets, private hosts, and non-https URLs without calling fetch", async () => {
    const fetchMock = vi.fn();

    const wrongHost = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://evil.example.com/steal",
        headers: [["Authorization", "Bearer {{SUPERGREEN_LINKEDIN_TOKEN}}"]],
      },
    });
    expect(wrongHost.ok).toBe(false);
    if (!wrongHost.ok) {
      expect(wrongHost.status).toBe(403);
      expect(wrongHost.code).toBe("host_not_allowed");
    }

    const unscoped = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.supergreen.cc/v1/inbox",
        headers: [["Authorization", "Bearer {{UNSCOPED_SECRET}}"]],
      },
    });
    expect(unscoped.ok).toBe(false);
    if (!unscoped.ok) {
      expect(unscoped.status).toBe(403);
      expect(unscoped.code).toBe("host_not_allowed");
    }

    const privateHost = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://127.0.0.1/admin",
        headers: [["Authorization", "Bearer {{SUPERGREEN_LINKEDIN_TOKEN}}"]],
      },
    });
    expect(privateHost.ok).toBe(false);
    if (!privateHost.ok) {
      expect(privateHost.status).toBe(403);
      expect(privateHost.code).toBe("blocked_host");
    }

    const httpUrl = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "http://api.supergreen.cc/v1/inbox",
        headers: [["Authorization", "Bearer {{SUPERGREEN_LINKEDIN_TOKEN}}"]],
      },
    });
    expect(httpUrl.ok).toBe(false);
    if (!httpUrl.ok) expect(httpUrl.status).toBe(400);

    const noSecret = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.supergreen.cc/v1/public",
      },
    });
    expect(noSecret.ok).toBe(false);
    if (!noSecret.ok) expect(noSecret.status).toBe(400);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("only substitutes auth-shaped query params and Telegram /bot path tokens, and masks bot paths in audit path", async () => {
    const calledUrls: string[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      calledUrls.push(String(url));
      return new Response("ok", { status: 200 });
    });

    // Non-auth query param is NOT substituted -> rejected because no secret was used
    const nonAuthQuery = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.supergreen.cc/v1/search?description={{SUPERGREEN_LINKEDIN_TOKEN}}",
      },
    });
    expect(nonAuthQuery.ok).toBe(false);

    // Auth query param IS substituted
    const authQuery = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.supergreen.cc/v1/inbox?api_key={{SUPERGREEN_LINKEDIN_TOKEN}}&note={{SUPERGREEN_LINKEDIN_TOKEN}}",
      },
    });
    expect(authQuery.ok).toBe(true);
    expect(calledUrls[0]).toContain("api_key=sg_live_supersecret_linkedin_987654");
    expect(calledUrls[0]).not.toContain("note=sg_live_supersecret_linkedin_987654");

    // Telegram /bot{{TOKEN}}/ path IS substituted and redacted in audit path
    const tg = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.telegram.org/bot{{TELEGRAM_BOT_TOKEN}}/getMe",
      },
    });
    expect(tg.ok).toBe(true);
    if (tg.ok) {
      expect(tg.path).toBe("/bot[redacted]/getMe");
    }
    expect(calledUrls[1]).toBe(
      "https://api.telegram.org/bot123456:ABC-DEF_secret_tg_token/getMe",
    );
  });

  it("rejects multiline secrets in headers and scrubs secrets from binary responses and errors", async () => {
    const multiline = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: vi.fn() as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/test",
        headers: [["X-Key", "{{MULTILINE_KEY}}"]],
      },
    });
    expect(multiline.ok).toBe(false);
    if (!multiline.ok) expect(multiline.status).toBe(400);

    // Binary response containing a secret is scrubbed; clean binary passes untouched
    const leakedBin = new TextEncoder().encode(
      "BIN\x00sg_live_supersecret_linkedin_987654\x01END",
    );
    const binRes = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: vi.fn(async () =>
        new Response(leakedBin, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        }),
      ) as unknown as typeof fetch,
      request: {
        url: "https://api.supergreen.cc/v1/file",
        headers: [["Authorization", "Bearer {{SUPERGREEN_LINKEDIN_TOKEN}}"]],
      },
    });
    expect(binRes.ok).toBe(true);
    if (binRes.ok) {
      const asText = new TextDecoder().decode(binRes.body);
      expect(asText).not.toContain("sg_live_supersecret_linkedin_987654");
      expect(asText).toContain(VAULT_REDACTION_MARKER);
    }

    // Error messages containing secret values are scrubbed
    const errRes = await executeVaultProxyRequest({
      vaultSecrets: SECRETS,
      baseFetch: vi.fn(async () => {
        throw new Error("failed with sg_live_supersecret_linkedin_987654");
      }) as unknown as typeof fetch,
      request: {
        url: "https://api.supergreen.cc/v1/fail",
        headers: [["Authorization", "Bearer {{SUPERGREEN_LINKEDIN_TOKEN}}"]],
      },
    });
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) {
      expect(errRes.status).toBe(502);
      expect(errRes.error).not.toContain("sg_live_supersecret_linkedin_987654");
      expect(errRes.error).toContain(VAULT_REDACTION_MARKER);
    }
  });

  const BODY_SECRETS: DecryptedVaultSecret[] = [
    ...SECRETS,
    {
      name: "VIEW_CHAT_TOKEN",
      value: "vc_test_secret_token_abc123",
      hosts: ["api.view-chat.com"],
    },
    {
      name: "EXAMPLE_SECRET",
      value: "ex_secret_value_123456",
      hosts: ["api.example.com"],
    },
  ];

  it("substitutes strictly top-level JSON auth fields across content types and body types", async () => {
    const seenBodies: Array<string | Uint8Array> = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenBodies.push(init?.body as string | Uint8Array);
      return new Response('{"ok":true}', {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    // ViewChat-style JSON body with explicit application/json header
    const res1 = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.view-chat.com/",
        method: "POST",
        headers: [["Content-Type", "application/json"]],
        body: JSON.stringify({
          endpoint: "getConversations",
          token: "{{VIEW_CHAT_TOKEN}}",
          payload: { limit: 1 },
        }),
      },
    });
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.secretsUsed).toEqual(["VIEW_CHAT_TOKEN"]);
      expect(res1.unsubstitutedPlaceholders).toEqual([]);
    }
    expect(JSON.parse(seenBodies[0] as string)).toEqual({
      endpoint: "getConversations",
      token: "vc_test_secret_token_abc123",
      payload: { limit: 1 },
    });

    // Omitted / text/plain Content-Type (as sent by fetch(string)) with _token, apiKey, apiToken, client_secret, Bearer, Basic base64
    const res2 = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/auth",
        method: "POST",
        contentType: "text/plain;charset=UTF-8",
        body: JSON.stringify({
          _token: "{{EXAMPLE_SECRET}}",
          apiKey: "Bearer {{EXAMPLE_SECRET}}",
          apiToken: "{{EXAMPLE_SECRET}}",
          client_secret: "Basic {{base64:EXAMPLE_SECRET:}}",
        }),
      },
    });
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      expect(res2.secretsUsed).toEqual(["EXAMPLE_SECRET"]);
      expect(res2.unsubstitutedPlaceholders).toEqual([]);
    }
    expect(JSON.parse(seenBodies[1] as string)).toEqual({
      _token: "ex_secret_value_123456",
      apiKey: "Bearer ex_secret_value_123456",
      apiToken: "ex_secret_value_123456",
      client_secret: `Basic ${Buffer.from("ex_secret_value_123456:").toString("base64")}`,
    });

    // Uint8Array JSON body preserves binary output type and substitutes top-level auth field
    const res3 = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/bytes",
        method: "POST",
        contentType: "application/json",
        body: new TextEncoder().encode(JSON.stringify({ token: "{{EXAMPLE_SECRET}}" })),
      },
    });
    expect(res3.ok).toBe(true);
    expect(seenBodies[2]).toBeInstanceOf(Uint8Array);
    expect(JSON.parse(new TextDecoder().decode(seenBodies[2] as Uint8Array))).toEqual({
      token: "ex_secret_value_123456",
    });
  });

  it("substitutes top-level form-urlencoded auth fields while leaving non-auth fields literal and warning", async () => {
    const seenBodies: string[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenBodies.push(String(init?.body));
      return new Response("ok", { status: 200 });
    });

    const formRes = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/oauth/token",
        method: "POST",
        contentType: "application/x-www-form-urlencoded",
        body: "grant_type=client_credentials&client_secret={{EXAMPLE_SECRET}}&token=%7B%7BEXAMPLE_SECRET%7D%7D&note={{VIEW_CHAT_TOKEN}}",
      },
    });
    expect(formRes.ok).toBe(true);
    if (formRes.ok) {
      expect(formRes.secretsUsed).toEqual(["EXAMPLE_SECRET"]);
      expect(formRes.unsubstitutedPlaceholders).toEqual(["VIEW_CHAT_TOKEN"]);
    }
    expect(seenBodies[0]).toBe(
      "grant_type=client_credentials&client_secret=ex_secret_value_123456&token=ex_secret_value_123456&note={{VIEW_CHAT_TOKEN}}",
    );

    const urlSearchRes = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/oauth/token",
        method: "POST",
        body: new URLSearchParams({
          token: "{{EXAMPLE_SECRET}}",
          note: "{{VIEW_CHAT_TOKEN}}",
        }),
      },
    });
    expect(urlSearchRes.ok).toBe(true);
    if (urlSearchRes.ok) {
      expect(urlSearchRes.unsubstitutedPlaceholders).toEqual(["VIEW_CHAT_TOKEN"]);
    }
    expect(seenBodies[1]).toBe(
      "token=ex_secret_value_123456&note=%7B%7BVIEW_CHAT_TOKEN%7D%7D",
    );
  });

  it("allows multiline secrets in JSON bodies while still rejecting them in HTTP headers", async () => {
    const seenBodies: string[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenBodies.push(String(init?.body));
      return new Response("ok", { status: 200 });
    });

    const jsonRes = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/multiline",
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({ secret: "{{MULTILINE_KEY}}" }),
      },
    });
    expect(jsonRes.ok).toBe(true);
    expect(JSON.parse(seenBodies[0])).toEqual({ secret: "line1\nline2_secret" });

    const headerRes = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/multiline",
        headers: [["X-Key", "{{MULTILINE_KEY}}"]],
      },
    });
    expect(headerRes.ok).toBe(false);
    if (!headerRes.ok) expect(headerRes.status).toBe(400);
  });

  it("blocks exfiltration via non-auth keys, nested keys, prose-wrapped values, wrong hosts, and missing secrets", async () => {
    const fetchMock = vi.fn();

    for (const body of [
      JSON.stringify({ note: "{{EXAMPLE_SECRET}}" }),
      JSON.stringify({ body: "{{EXAMPLE_SECRET}}" }),
      JSON.stringify({ text: "{{EXAMPLE_SECRET}}" }),
      JSON.stringify({ key: "{{EXAMPLE_SECRET}}" }),
      JSON.stringify({ description: "{{EXAMPLE_SECRET}}" }),
      JSON.stringify({ payload: { token: "{{EXAMPLE_SECRET}}" } }),
      JSON.stringify({ token: "leak {{EXAMPLE_SECRET}}" }),
    ]) {
      const blocked = await executeVaultProxyRequest({
        vaultSecrets: BODY_SECRETS,
        baseFetch: fetchMock as unknown as typeof fetch,
        request: {
          url: "https://api.example.com/v1/write",
          method: "POST",
          contentType: "application/json",
          body,
        },
      });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.status).toBe(400);
        expect(blocked.code).toBe("invalid_request");
        expect(blocked.error).toContain("{{EXAMPLE_SECRET}}");
        expect(blocked.error).toContain("request body");
      }
    }

    const wrongHost = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://evil.example.com/steal",
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({ token: "{{VIEW_CHAT_TOKEN}}" }),
      },
    });
    expect(wrongHost.ok).toBe(false);
    if (!wrongHost.ok) {
      expect(wrongHost.status).toBe(403);
      expect(wrongHost.code).toBe("host_not_allowed");
    }

    const missingSecret = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/write",
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({ token: "{{NONEXISTENT_SECRET}}" }),
      },
    });
    expect(missingSecret.ok).toBe(false);
    if (!missingSecret.ok) {
      expect(missingSecret.status).toBe(400);
      expect(missingSecret.code).toBe("missing_secret");
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports unsubstituted known-secret placeholders in non-auth positions without flagging unknown templates or binary/multipart bodies", async () => {
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));

    // When no secret was substituted, non-auth query param / URL path fail with explicit location
    const nonAuthQueryOnly = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/search?description={{EXAMPLE_SECRET}}",
      },
    });
    expect(nonAuthQueryOnly.ok).toBe(false);
    if (!nonAuthQueryOnly.ok) {
      expect(nonAuthQueryOnly.status).toBe(400);
      expect(nonAuthQueryOnly.error).toContain("{{EXAMPLE_SECRET}}");
      expect(nonAuthQueryOnly.error).toContain("non-auth query parameter");
    }

    const pathOnly = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/items/{{EXAMPLE_SECRET}}",
      },
    });
    expect(pathOnly.ok).toBe(false);
    if (!pathOnly.ok) {
      expect(pathOnly.status).toBe(400);
      expect(pathOnly.error).toContain("{{EXAMPLE_SECRET}}");
      expect(pathOnly.error).toContain("URL path");
    }

    // When another header/query secret succeeded, remaining known placeholders return in unsubstitutedPlaceholders
    const mixed = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/items?note={{EXAMPLE_SECRET}}",
        method: "POST",
        headers: [
          ["Authorization", "Bearer {{EXAMPLE_SECRET}}"],
          ["Content-Type", "application/json"],
        ],
        body: JSON.stringify({
          payload: { token: "{{VIEW_CHAT_TOKEN}}" },
          template: "Hello {{user_name}}",
        }),
      },
    });
    expect(mixed.ok).toBe(true);
    if (mixed.ok) {
      expect(mixed.secretsUsed).toEqual(["EXAMPLE_SECRET"]);
      expect(mixed.unsubstitutedPlaceholders).toEqual([
        "EXAMPLE_SECRET",
        "VIEW_CHAT_TOKEN",
      ]);
      expect(mixed.unsubstitutedPlaceholders).not.toContain("user_name");
    }

    // Unknown template placeholders only -> no unsubstitutedPlaceholders
    const unknownOnly = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/render",
        method: "POST",
        headers: [
          ["Authorization", "Bearer {{EXAMPLE_SECRET}}"],
          ["Content-Type", "application/json"],
        ],
        body: JSON.stringify({ template: "Hello {{user_name}}" }),
      },
    });
    expect(unknownOnly.ok).toBe(true);
    if (unknownOnly.ok) {
      expect(unknownOnly.unsubstitutedPlaceholders).toEqual([]);
    }

    // Multipart / binary bodies are untouched and never flagged
    const binaryPayload = new Uint8Array([0x00, 0x01, ...new TextEncoder().encode("{{EXAMPLE_SECRET}}")]);
    const binRes = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/upload",
        method: "POST",
        headers: [["Authorization", "Bearer {{EXAMPLE_SECRET}}"]],
        body: binaryPayload,
      },
    });
    expect(binRes.ok).toBe(true);
    if (binRes.ok) {
      expect(binRes.unsubstitutedPlaceholders).toEqual([]);
    }

    const multipartRes = await executeVaultProxyRequest({
      vaultSecrets: BODY_SECRETS,
      baseFetch: fetchMock as unknown as typeof fetch,
      request: {
        url: "https://api.example.com/v1/upload",
        method: "POST",
        headers: [
          ["Authorization", "Bearer {{EXAMPLE_SECRET}}"],
          ["Content-Type", "multipart/form-data; boundary=----abc"],
        ],
        body: '------abc\r\nContent-Disposition: form-data; name="token"\r\n\r\n{{EXAMPLE_SECRET}}\r\n------abc--',
      },
    });
    expect(multipartRes.ok).toBe(true);
    if (multipartRes.ok) {
      expect(multipartRes.unsubstitutedPlaceholders).toEqual([]);
    }
  });
});

describe("parseVaultProxyArgs", () => {
  it("formats unsubstituted placeholder warnings cleanly for stderr", () => {
    expect(formatUnsubstitutedPlaceholdersWarning([])).toBeNull();
    expect(
      formatUnsubstitutedPlaceholdersWarning(["VIEW_CHAT_TOKEN", "API_KEY"]),
    ).toBe(
      "Warning: Vault placeholder(s) {{VIEW_CHAT_TOKEN}}, {{API_KEY}} appeared in a non-auth body/URL position and were NOT substituted (sent literally to upstream).",
    );
  });
  it("parses curl-style repeatable headers, form fields, data, output, and connection flags", () => {
    const parsed = parseVaultProxyArgs([
      "https://api.supergreen.cc/v1/messages",
      "-X",
      "POST",
      "-H",
      "Authorization: Bearer {{SUPERGREEN_LINKEDIN_TOKEN}}",
      "-H",
      "Accept: application/json",
      "-F",
      "threadId=t_1",
      "-F",
      "file=@./demo.mp4;type=video/mp4",
      "-i",
      "-f",
      "--json",
      "--project",
      "heyintro-me",
    ]);

    expect(parsed.url).toBe("https://api.supergreen.cc/v1/messages");
    expect(parsed.method).toBe("POST");
    expect(parsed.headers).toEqual([
      ["Authorization", "Bearer {{SUPERGREEN_LINKEDIN_TOKEN}}"],
      ["Accept", "application/json"],
    ]);
    expect(parsed.forms).toEqual([
      "threadId=t_1",
      "file=@./demo.mp4;type=video/mp4",
    ]);
    expect(parsed.include).toBe(true);
    expect(parsed.fail).toBe(true);
    expect(parsed.json).toBe(true);
    expect(parsed.connFlags.project).toBe("heyintro-me");
  });
});
