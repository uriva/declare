import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";

const ROOT = resolve(__dirname, "..");
const readProjectFile = (relPath: string): string =>
  readFileSync(resolve(ROOT, relPath), "utf8");

const makeMockEnv = (opts?: {
  assetResponses?: Record<string, () => Response>;
  movieRow?: Record<string, unknown> | null;
}): Env => {
  const assetsFetch = async (input: RequestInfo | URL): Promise<Response> => {
    const req = input instanceof Request ? input : new Request(String(input));
    const pathname = new URL(req.url).pathname;
    const handler = opts?.assetResponses?.[pathname];
    if (handler) return handler();
    return new Response("Not found", { status: 404 });
  };

  const db = {
    prepare: () => ({
      bind: () => ({
        first: async () => opts?.movieRow ?? null,
      }),
    }),
  } as unknown as D1Database;

  return {
    DB: db,
    ASSETS: { fetch: assetsFetch } as unknown as Fetcher,
    AUTH_SECRET: "test-auth-secret",
    TOOL_SECRET: "test-tool-secret",
  } as unknown as Env;
};

describe("SEO metadata and JSON-LD in index.html", () => {
  const indexHtml = readProjectFile("index.html");

  it("uses absolute https://declare.uriv.me URLs for canonical, og:url, og:image, og:image:secure_url, and twitter:image", () => {
    expect(indexHtml).toContain(
      '<title>declare — Stop managing agent chat threads</title>',
    );
    expect(indexHtml).toContain(
      '<link rel="canonical" href="https://declare.uriv.me/" />',
    );
    expect(indexHtml).toContain(
      '<meta property="og:url" content="https://declare.uriv.me/" />',
    );
    expect(indexHtml).toContain(
      '<meta property="og:image" content="https://declare.uriv.me/og.png" />',
    );
    expect(indexHtml).toContain(
      '<meta property="og:image:secure_url" content="https://declare.uriv.me/og.png" />',
    );
    expect(indexHtml).toContain(
      '<meta name="twitter:image" content="https://declare.uriv.me/og.png" />',
    );
  });

  it("embeds valid SoftwareApplication JSON-LD with Free ($0) and Pro ($5) offers", () => {
    const match = indexHtml.match(
      /<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/i,
    );
    expect(match).not.toBeNull();
    const jsonLd = JSON.parse(match![1]) as {
      "@context": string;
      "@type": string;
      name: string;
      url: string;
      description: string;
      applicationCategory: string;
      operatingSystem: string;
      offers: Array<{
        "@type": string;
        name: string;
        price: string;
        priceCurrency: string;
      }>;
    };
    expect(jsonLd["@context"]).toBe("https://schema.org");
    expect(jsonLd["@type"]).toBe("SoftwareApplication");
    expect(jsonLd.name).toBe("declare");
    expect(jsonLd.url).toBe("https://declare.uriv.me/");
    expect(jsonLd.description.length).toBeGreaterThan(20);
    expect(jsonLd.applicationCategory).toBe("DeveloperApplication");
    expect(jsonLd.operatingSystem).toContain("Web");
    expect(jsonLd.offers).toEqual([
      { "@type": "Offer", name: "Free", price: "0", priceCurrency: "USD" },
      { "@type": "Offer", name: "Pro", price: "5", priceCurrency: "USD" },
    ]);
  });
});

describe("/m/:token social preview meta replacement", () => {
  it("replaces canonical, og:url, og:image, og:image:secure_url, and twitter tags cleanly", async () => {
    const indexHtml = readProjectFile("index.html");
    const env = makeMockEnv({
      assetResponses: {
        "/index.html": () =>
          new Response(indexHtml, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      },
      movieRow: {
        project_name: "Demo Launch",
        subtitle: "Highlights from shipping the declarative control plane.",
        shared_at: 1735300000,
        og_prefix: "data:image/jpeg;base64,/9j/4AA",
      },
    });

    const token = "shareTok123456";
    const res = await worker.fetch(
      new Request(`https://declare.uriv.me/m/${token}`),
      env,
      {} as ExecutionContext,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();

    const expectedShareUrl = `https://declare.uriv.me/m/${token}`;
    const expectedOgImg = `https://declare.uriv.me/m/${token}/og.png?v=1735300000`;

    expect(html).toContain("<title>Demo Launch — Project Movie · declare</title>");
    expect(html).toContain(`<link rel="canonical" href="${expectedShareUrl}" />`);
    expect(html).toContain(`<meta property="og:url" content="${expectedShareUrl}" />`);
    expect(html).toContain(`<meta property="og:image" content="${expectedOgImg}" />`);
    expect(html).toContain(
      `<meta property="og:image:secure_url" content="${expectedOgImg}" />`,
    );
    expect(html).toContain('<meta property="og:image:type" content="image/jpeg" />');
    expect(html).toContain(`<meta name="twitter:image" content="${expectedOgImg}" />`);
    expect(html).not.toContain('<meta property="og:url" content="https://declare.uriv.me/" />');
    expect(html).not.toContain(
      '<meta property="og:image:secure_url" content="https://declare.uriv.me/og.png" />',
    );
  });
});

describe("wrangler routing and explainer MP4 Range streaming", () => {
  it("routes both dark and light explainer MP4s plus robots.txt and sitemap.xml through the Worker", () => {
    for (const configPath of ["wrangler.jsonc", "wrangler.example.jsonc"]) {
      const cfg = JSON.parse(readProjectFile(configPath)) as {
        assets?: { run_worker_first?: string[] };
      };
      const runFirst = cfg.assets?.run_worker_first ?? [];
      expect(runFirst).not.toContain("/declare-explainer.mp4");
      expect(runFirst).not.toContain("/declare-explainer-light.mp4");
      expect(runFirst).toContain("/declare-26-chats-explainer.mp4");
      expect(runFirst).toContain("/declare-26-chats-explainer-light.mp4");
      expect(runFirst).toContain("/declare-outliving-harnesses-explainer.mp4");
      expect(runFirst).toContain("/declare-outliving-harnesses-explainer-light.mp4");
      expect(runFirst).toContain("/how-it-works");
      expect(runFirst).toContain("/how-it-works/*");
      expect(runFirst).toContain("/blog");
      expect(runFirst).toContain("/blog/*");
      expect(runFirst).toContain("/robots.txt");
      expect(runFirst).toContain("/sitemap.xml");
    }
  });

  it("handles 200, 206 Partial Content, HEAD, and 416 identically for dark and light explainer MP4s", async () => {
    const sampleBytes = new Uint8Array(64);
    for (let i = 0; i < sampleBytes.length; i++) sampleBytes[i] = i;

    const env = makeMockEnv({
      assetResponses: {
        "/declare-26-chats-explainer.mp4": () =>
          new Response(sampleBytes.slice(), {
            status: 200,
            headers: {
              "Content-Type": "video/mp4",
              "Content-Length": String(sampleBytes.byteLength),
              ETag: '"blog-dark-v3"',
            },
          }),
        "/declare-26-chats-explainer-light.mp4": () =>
          new Response(sampleBytes.slice(), {
            status: 200,
            headers: {
              "Content-Type": "video/mp4",
              "Content-Length": String(sampleBytes.byteLength),
              ETag: '"blog-light-v3"',
            },
          }),
        "/declare-outliving-harnesses-explainer.mp4": () =>
          new Response(sampleBytes.slice(), {
            status: 200,
            headers: {
              "Content-Type": "video/mp4",
              "Content-Length": String(sampleBytes.byteLength),
              ETag: '"harness-dark-v1"',
            },
          }),
        "/declare-outliving-harnesses-explainer-light.mp4": () =>
          new Response(sampleBytes.slice(), {
            status: 200,
            headers: {
              "Content-Type": "video/mp4",
              "Content-Length": String(sampleBytes.byteLength),
              ETag: '"harness-light-v1"',
            },
          }),
      },
    });

    for (const path of [
      "/declare-26-chats-explainer.mp4",
      "/declare-26-chats-explainer-light.mp4",
      "/declare-outliving-harnesses-explainer.mp4",
      "/declare-outliving-harnesses-explainer-light.mp4",
    ]) {
      // Full GET
      const fullRes = await worker.fetch(
        new Request(`https://declare.uriv.me${path}?v=3`),
        env,
        {} as ExecutionContext,
      );
      expect(fullRes.status).toBe(200);
      expect(fullRes.headers.get("accept-ranges")).toBe("bytes");
      expect(fullRes.headers.get("cache-control")).toBe("public, max-age=86400");
      expect(fullRes.headers.get("content-type")).toBe("video/mp4");
      expect((await fullRes.arrayBuffer()).byteLength).toBe(64);

      // Byte Range 206 GET
      const rangeRes = await worker.fetch(
        new Request(`https://declare.uriv.me${path}?v=3`, {
          headers: { Range: "bytes=4-19" },
        }),
        env,
        {} as ExecutionContext,
      );
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get("accept-ranges")).toBe("bytes");
      expect(rangeRes.headers.get("cache-control")).toBe("public, max-age=86400");
      expect(rangeRes.headers.get("content-range")).toBe("bytes 4-19/64");
      expect(rangeRes.headers.get("content-length")).toBe("16");
      const chunk = new Uint8Array(await rangeRes.arrayBuffer());
      expect(Array.from(chunk)).toEqual(Array.from(sampleBytes.slice(4, 20)));

      // Byte Range 206 HEAD
      const headRes = await worker.fetch(
        new Request(`https://declare.uriv.me${path}`, {
          method: "HEAD",
          headers: { Range: "bytes=0-15" },
        }),
        env,
        {} as ExecutionContext,
      );
      expect(headRes.status).toBe(206);
      expect(headRes.headers.get("content-range")).toBe("bytes 0-15/64");
      expect(headRes.headers.get("content-length")).toBe("16");
      expect((await headRes.arrayBuffer()).byteLength).toBe(0);

      // Out-of-bounds Range 416
      const badRangeRes = await worker.fetch(
        new Request(`https://declare.uriv.me${path}`, {
          headers: { Range: "bytes=100-200" },
        }),
        env,
        {} as ExecutionContext,
      );
      expect(badRangeRes.status).toBe(416);
      expect(badRangeRes.headers.get("content-range")).toBe("bytes */64");
    }
  });

  it("sets preload='metadata' and v3 assets on explainer videos", () => {
    const loginView = readProjectFile("src/components/LoginView.tsx");
    expect(loginView).toContain('preload="metadata"');
    expect(loginView).not.toContain('preload="none"');
    expect(loginView).toContain("/declare-26-chats-explainer.mp4?v=3");
    expect(loginView).toContain("/declare-26-chats-explainer-light.mp4?v=3");
    expect(loginView).toContain("/declare-26-chats-explainer-poster.jpg?v=3");
    expect(loginView).toContain("/declare-26-chats-explainer-light-poster.jpg?v=3");
    expect(loginView).not.toContain("/declare-explainer.mp4");
    expect(loginView).not.toContain("/declare-explainer-light.mp4");
    expect(loginView).not.toContain("/declare-explainer-poster.jpg");
    expect(loginView).not.toContain("/declare-explainer-light-poster.jpg");

    const blogPost = readProjectFile("src/components/blog/From26AgentChatsPost.tsx");
    expect(blogPost).toContain('preload="metadata"');
    expect(blogPost).not.toContain('preload="none"');
    expect(blogPost).toContain("/declare-26-chats-explainer.mp4?v=3");
    expect(blogPost).toContain("/declare-26-chats-explainer-light.mp4?v=3");
    expect(blogPost).toContain("/declare-26-chats-explainer-poster.jpg?v=3");
    expect(blogPost).toContain("/declare-26-chats-explainer-light-poster.jpg?v=3");
  });
});

describe("public/robots.txt and public/sitemap.xml", () => {
  const robotsTxt = readProjectFile("public/robots.txt");
  const sitemapXml = readProjectFile("public/sitemap.xml");

  it("defines valid crawler rules and sitemap URL in public/robots.txt", () => {
    expect(robotsTxt).toContain("User-agent: *");
    expect(robotsTxt).toContain("Allow: /");
    expect(robotsTxt).toContain("Allow: /how-it-works");
    expect(robotsTxt).toContain("Allow: /blog");
    expect(robotsTxt).toContain("Disallow: /api/");
    expect(robotsTxt).toContain("Disallow: /projects/");
    expect(robotsTxt).toContain("Disallow: /hooks/");
    expect(robotsTxt).toContain("Sitemap: https://declare.uriv.me/sitemap.xml");
  });

  it("lists public landing, how-it-works, and blog URLs in public/sitemap.xml", () => {
    expect(sitemapXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(
      true,
    );
    expect(sitemapXml).toContain(
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    );
    expect(sitemapXml).toContain("<loc>https://declare.uriv.me/</loc>");
    expect(sitemapXml).toContain("<loc>https://declare.uriv.me/how-it-works</loc>");
    expect(sitemapXml).toContain("<loc>https://declare.uriv.me/blog</loc>");
    expect(sitemapXml).toContain(
      "<loc>https://declare.uriv.me/blog/what-should-outlive-your-ai-harness</loc>",
    );
    expect(sitemapXml).toContain(
      "<loc>https://declare.uriv.me/blog/from-26-agent-chats-to-declarative-control</loc>",
    );
    expect(sitemapXml).toContain(
      "<loc>https://declare.uriv.me/blog/why-i-stopped-managing-agent-chat-threads</loc>",
    );
    const urlBlocks = [...sitemapXml.matchAll(/<url>[\s\S]*?<\/url>/g)];
    expect(urlBlocks).toHaveLength(6);
    for (const [block] of urlBlocks) {
      expect(block).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
    }
    expect(sitemapXml).toContain("</urlset>");
  });

  it("serves /robots.txt as text/plain and /sitemap.xml as application/xml (never SPA HTML)", async () => {
    const envWithAssets = makeMockEnv({
      assetResponses: {
        "/robots.txt": () =>
          new Response(robotsTxt, {
            status: 200,
            headers: { "Content-Type": "text/plain" },
          }),
        "/sitemap.xml": () =>
          new Response(sitemapXml, {
            status: 200,
            headers: { "Content-Type": "application/xml" },
          }),
      },
    });

    const robotsRes = await worker.fetch(
      new Request("https://declare.uriv.me/robots.txt"),
      envWithAssets,
      {} as ExecutionContext,
    );
    expect(robotsRes.status).toBe(200);
    expect(robotsRes.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await robotsRes.text()).toContain("Sitemap: https://declare.uriv.me/sitemap.xml");

    const sitemapRes = await worker.fetch(
      new Request("https://declare.uriv.me/sitemap.xml"),
      envWithAssets,
      {} as ExecutionContext,
    );
    expect(sitemapRes.status).toBe(200);
    expect(sitemapRes.headers.get("content-type")).toBe(
      "application/xml; charset=utf-8",
    );
    expect(await sitemapRes.text()).toContain("<loc>https://declare.uriv.me/blog</loc>");

    // Even if ASSETS falls back to SPA index.html, Worker must never return HTML
    const envWithSpaFallback = makeMockEnv({
      assetResponses: {
        "/robots.txt": () =>
          new Response("<!doctype html><html></html>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
        "/sitemap.xml": () =>
          new Response("<!doctype html><html></html>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      },
    });

    const fallbackRobots = await worker.fetch(
      new Request("https://declare.uriv.me/robots.txt"),
      envWithSpaFallback,
      {} as ExecutionContext,
    );
    expect(fallbackRobots.status).toBe(200);
    expect(fallbackRobots.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8",
    );
    const fallbackRobotsBody = await fallbackRobots.text();
    expect(fallbackRobotsBody).not.toContain("<html");
    expect(fallbackRobotsBody).toContain("Disallow: /api/");

    const fallbackSitemap = await worker.fetch(
      new Request("https://declare.uriv.me/sitemap.xml"),
      envWithSpaFallback,
      {} as ExecutionContext,
    );
    expect(fallbackSitemap.status).toBe(200);
    expect(fallbackSitemap.headers.get("content-type")).toBe(
      "application/xml; charset=utf-8",
    );
    const fallbackSitemapBody = await fallbackSitemap.text();
    expect(fallbackSitemapBody).not.toContain("<html");
    expect(fallbackSitemapBody.trim()).toBe(sitemapXml.trim());
  });

  it("rewrites canonical, title, description, OG, and Twitter tags for /how-it-works (with or without trailing slash)", async () => {
    const indexHtml = readProjectFile("index.html");
    const envWithIndex = makeMockEnv({
      assetResponses: {
        "/index.html": () =>
          new Response(indexHtml, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      },
    });

    for (const path of ["/how-it-works", "/how-it-works/"]) {
      const res = await worker.fetch(
        new Request(`https://declare.uriv.me${path}`),
        envWithIndex,
        {} as ExecutionContext,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      const html = await res.text();
      expect(html).toContain("<title>How it works — declare</title>");
      expect(html).toContain(
        '<link rel="canonical" href="https://declare.uriv.me/how-it-works" />',
      );
      expect(html).toContain('<meta property="og:type" content="website" />');
      expect(html).toContain(
        '<meta property="og:url" content="https://declare.uriv.me/how-it-works" />',
      );
      expect(html).toContain(
        '<meta property="og:title" content="How it works — declare" />',
      );
      expect(html).toContain(
        '<meta name="twitter:title" content="How it works — declare" />',
      );
      expect(html).toContain('name="description" content="Define Constraints, Goals, and Strategy');
      expect(html).toContain('property="og:description" content="Define Constraints, Goals, and Strategy');
      expect(html).toContain('name="twitter:description" content="Define Constraints, Goals, and Strategy');
      expect(html).not.toContain(
        '<link rel="canonical" href="https://declare.uriv.me/" />',
      );
      expect(html).not.toContain(
        "<title>declare — Stop managing agent chat threads</title>",
      );
    }
  });

  it("rewrites canonical, title, description, OG, and Twitter tags for /blog index (with or without trailing slash)", async () => {
    const indexHtml = readProjectFile("index.html");
    const envWithIndex = makeMockEnv({
      assetResponses: {
        "/index.html": () =>
          new Response(indexHtml, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      },
    });

    for (const path of ["/blog", "/blog/"]) {
      const res = await worker.fetch(
        new Request(`https://declare.uriv.me${path}`),
        envWithIndex,
        {} as ExecutionContext,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      const html = await res.text();
      expect(html).toContain("<title>Blog — declare</title>");
      expect(html).toContain(
        '<link rel="canonical" href="https://declare.uriv.me/blog" />',
      );
      expect(html).toContain('<meta property="og:type" content="website" />');
      expect(html).toContain(
        '<meta property="og:url" content="https://declare.uriv.me/blog" />',
      );
      expect(html).toContain(
        '<meta property="og:title" content="Blog — declare" />',
      );
      expect(html).toContain(
        '<meta name="twitter:title" content="Blog — declare" />',
      );
      expect(html).toContain('name="description" content="Essays on declarative AI agent control');
      expect(html).toContain('property="og:description" content="Essays on declarative AI agent control');
      expect(html).toContain('name="twitter:description" content="Essays on declarative AI agent control');
      expect(html).not.toContain(
        '<link rel="canonical" href="https://declare.uriv.me/" />',
      );
      expect(html).not.toContain(
        "<title>declare — Stop managing agent chat threads</title>",
      );
    }
  });

  it("injects article meta tags and BlogPosting JSON-LD for /blog/:slug (with or without trailing slash)", async () => {
    const indexHtml = readProjectFile("index.html");
    const envWithIndex = makeMockEnv({
      assetResponses: {
        "/index.html": () =>
          new Response(indexHtml, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      },
    });

    const cases = [
      {
        path: "/blog/from-26-agent-chats-to-declarative-control",
        canonical:
          "https://declare.uriv.me/blog/from-26-agent-chats-to-declarative-control",
        headline:
          "Scaling from 26 agent chats to a declarative control plane",
        datePublished: "2026-12-28",
      },
      {
        path: "/blog/why-i-stopped-managing-agent-chat-threads/",
        canonical:
          "https://declare.uriv.me/blog/why-i-stopped-managing-agent-chat-threads",
        headline: "Why I stopped managing agent chat threads",
        datePublished: "2026-12-24",
      },
    ];

    for (const tc of cases) {
      const res = await worker.fetch(
        new Request(`https://declare.uriv.me${tc.path}`),
        envWithIndex,
        {} as ExecutionContext,
      );
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(`<title>${tc.headline} — declare</title>`);
      expect(html).toContain('<meta property="og:type" content="article" />');
      expect(html).toContain(`<link rel="canonical" href="${tc.canonical}" />`);
      expect(html).toContain(`<meta property="og:url" content="${tc.canonical}" />`);
      expect(html).toContain(
        `<meta name="twitter:title" content="${tc.headline} — declare" />`,
      );

      // Replaces SoftwareApplication JSON-LD with BlogPosting JSON-LD
      const ldMatches = [
        ...html.matchAll(
          /<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi,
        ),
      ];
      expect(ldMatches).toHaveLength(1);
      const jsonLd = JSON.parse(ldMatches[0][1]) as {
        "@context": string;
        "@type": string;
        headline: string;
        description: string;
        datePublished: string;
        url: string;
        author: { "@type": string; name: string; url: string };
        publisher: {
          "@type": string;
          name: string;
          url: string;
          logo: { "@type": string; url: string };
        };
      };
      expect(jsonLd["@context"]).toBe("https://schema.org");
      expect(jsonLd["@type"]).toBe("BlogPosting");
      expect(jsonLd.headline).toBe(tc.headline);
      expect(jsonLd.description.length).toBeGreaterThan(20);
      expect(jsonLd.datePublished).toBe(tc.datePublished);
      expect(jsonLd.url).toBe(tc.canonical);
      expect(jsonLd.author).toEqual({
        "@type": "Person",
        name: "Uri Valevski",
        url: "https://uriv.me",
      });
      expect(jsonLd.publisher).toEqual({
        "@type": "Organization",
        name: "declare",
        url: "https://declare.uriv.me/",
        logo: {
          "@type": "ImageObject",
          url: "https://declare.uriv.me/og.png",
        },
      });
      expect(html).not.toContain('"@type": "SoftwareApplication"');
    }
  });
});
