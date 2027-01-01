import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";

const ROOT = resolve(__dirname, "..");
const readProjectFile = (relPath: string): string =>
  readFileSync(resolve(ROOT, relPath), "utf8");

const makeMockEnv = (): Env => {
  const assetsFetch = async (input: RequestInfo | URL): Promise<Response> => {
    const req = input instanceof Request ? input : new Request(String(input));
    const pathname = new URL(req.url).pathname;
    if (pathname === "/" || pathname === "/index.html" || pathname.startsWith("/projects/")) {
      return new Response("<!doctype html><html><body>declare</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return new Response("Not found", { status: 404 });
  };

  return {
    DB: {} as D1Database,
    ASSETS: { fetch: assetsFetch } as unknown as Fetcher,
    AUTH_SECRET: "test-auth-secret",
    TOOL_SECRET: "test-tool-secret",
  } as unknown as Env;
};

describe("HTTP to HTTPS redirect", () => {
  it("routes / and /projects/* through the Worker ahead of static assets in wrangler configs", () => {
    for (const configPath of ["wrangler.jsonc", "wrangler.example.jsonc"]) {
      const cfg = JSON.parse(readProjectFile(configPath)) as {
        assets?: { run_worker_first?: string[] };
      };
      const runFirst = cfg.assets?.run_worker_first ?? [];
      expect(runFirst).toContain("/");
      expect(runFirst).toContain("/projects/*");
    }
  });

  it("redirects plain-HTTP requests on production hostnames with 301 preserving path and query string", async () => {
    const env = makeMockEnv();
    const cases = [
      {
        input: "http://declare.uriv.me/",
        expected: "https://declare.uriv.me/",
        method: "GET",
      },
      {
        input: "http://declare.uriv.me/",
        expected: "https://declare.uriv.me/",
        method: "HEAD",
      },
      {
        input: "http://declare.uriv.me/?foo=bar",
        expected: "https://declare.uriv.me/?foo=bar",
        method: "GET",
      },
      {
        input: "http://declare.uriv.me/how-it-works?ref=test",
        expected: "https://declare.uriv.me/how-it-works?ref=test",
        method: "GET",
      },
      {
        input: "http://declare.uriv.me/projects/demo?tab=issues",
        expected: "https://declare.uriv.me/projects/demo?tab=issues",
        method: "GET",
      },
    ];

    for (const tc of cases) {
      const res = await worker.fetch(
        new Request(tc.input, { method: tc.method }),
        env,
        {} as ExecutionContext,
      );
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toBe(tc.expected);
    }
  });

  it("does not redirect local development hosts over HTTP", async () => {
    const env = makeMockEnv();
    for (const url of [
      "http://localhost:8787/",
      "http://127.0.0.1:8787/",
      "http://[::1]:8787/",
      "http://dev.localhost:8787/",
      "http://declare.local/",
    ]) {
      const res = await worker.fetch(
        new Request(url),
        env,
        {} as ExecutionContext,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("does not redirect HTTPS requests and serves static assets cleanly", async () => {
    const env = makeMockEnv();
    for (const url of [
      "https://declare.uriv.me/",
      "https://declare.uriv.me/?foo=bar",
      "https://declare.uriv.me/projects/demo",
    ]) {
      const res = await worker.fetch(
        new Request(url),
        env,
        {} as ExecutionContext,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
      expect(await res.text()).toContain("declare");
    }
  });
});
