import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import { sha256Hex } from "../worker/lib/crypto";
import {
  buildProjectMediaUrl,
  classifyMediaUrlKind,
  detectMediaMime,
  extractDeclareMediaRefsFromMarkdown,
  insertMarkdownAtCursor,
  isMeaningfulMediaCaption,
  isSafeMediaSrc,
  MEDIA_CHUNK_BYTES,
  parseImageDimensions,
  parseProjectMediaUrl,
  replaceFirstExact,
  resolveLightboxKeyAction,
  sortGalleryEntries,
  stepGalleryIndex,
} from "../src/lib/media";
import {
  sanitizeHighlightInput,
  stripMarkdownToPlainTweet,
} from "../src/lib/highlightsFeed";
import { buildPaletteOptions } from "../src/lib/commandPalette";
import { buildCompactProjectState, buildIssueDetailResult } from "../worker/lib/projectState";
import { renderEmailMarkdown } from "../worker/lib/emailMarkdown";
import {
  createMediaByteStream,
  parseHttpByteRange,
  saveProjectMedia,
} from "../worker/lib/media";
import {
  buildWakePrompt,
  resolveMediaDownloadTarget,
  sniffCliMediaMime,
} from "../cli/declare";
import type { Issue, Project, ProjectSummary } from "../src/types";

const makePngBytes = (width = 320, height = 180, extraBytes = 0): Uint8Array => {
  const buf = new Uint8Array(24 + extraBytes);
  // PNG signature
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  // IHDR length = 13 + "IHDR"
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  buf[16] = (width >>> 24) & 0xff;
  buf[17] = (width >>> 16) & 0xff;
  buf[18] = (width >>> 8) & 0xff;
  buf[19] = width & 0xff;
  buf[20] = (height >>> 24) & 0xff;
  buf[21] = (height >>> 16) & 0xff;
  buf[22] = (height >>> 8) & 0xff;
  buf[23] = height & 0xff;
  for (let i = 24; i < buf.length; i++) {
    buf[i] = i & 0xff;
  }
  return buf;
};

const makeJpegBytes = (width = 640, height = 480): Uint8Array => {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46, // APP0
    0xff, 0xc0, 0x00, 0x0b, 0x08, // SOF0
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00,
    0xff, 0xd9, // EOI
  ]);
};

const makeGifBytes = (width = 120, height = 90): Uint8Array => {
  const b = new Uint8Array(10);
  b.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0); // GIF89a
  b[6] = width & 0xff;
  b[7] = (width >> 8) & 0xff;
  b[8] = height & 0xff;
  b[9] = (height >> 8) & 0xff;
  return b;
};

const makeWebpVp8xBytes = (width = 800, height = 600): Uint8Array => {
  const b = new Uint8Array(30);
  b.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  b.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  b.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  b[24] = wMinus1 & 0xff;
  b[25] = (wMinus1 >> 8) & 0xff;
  b[26] = (wMinus1 >> 16) & 0xff;
  b[27] = hMinus1 & 0xff;
  b[28] = (hMinus1 >> 8) & 0xff;
  b[29] = (hMinus1 >> 16) & 0xff;
  return b;
};

const makeMp4Bytes = (brand = "isom", extraBytes = 0): Uint8Array => {
  const b = new Uint8Array(16 + extraBytes);
  b.set([0x00, 0x00, 0x00, 0x18], 0);
  b.set([0x66, 0x74, 0x79, 0x70], 4); // ftyp
  for (let i = 0; i < 4; i++) b[8 + i] = brand.charCodeAt(i);
  for (let i = 16; i < b.length; i++) b[i] = (i * 7) & 0xff;
  return b;
};

const makeWavBytes = (): Uint8Array => {
  const b = new Uint8Array(16);
  b.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  b.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  return b;
};

const makeWebmBytes = (): Uint8Array => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42]);
const makeOggBytes = (): Uint8Array => new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00]);
const makeFlacBytes = (): Uint8Array => new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x00]);
const makeMp3Id3Bytes = (): Uint8Array => new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00]);

const createMediaMockEnv = async () => {
  const projects: Array<Record<string, unknown>> = [
    {
      id: "prj_alpha",
      slug: "alpha",
      name: "Alpha",
      owner_email: "owner@example.com",
      status: "active",
      repo_slug: null,
      github_webhook_secret: "wh1",
      claire_bot_id: null,
      claire_chat_link: null,
      claire_conversations_link: null,
      claire_view_chat_group_id: null,
      max_open_issues: 10,
      max_human_issues: 3,
      created_at: 1000,
      updated_at: 2000,
    },
    {
      id: "prj_beta",
      slug: "beta",
      name: "Beta",
      owner_email: "owner@example.com",
      status: "active",
      repo_slug: null,
      github_webhook_secret: "wh2",
      claire_bot_id: null,
      claire_chat_link: null,
      claire_conversations_link: null,
      claire_view_chat_group_id: null,
      max_open_issues: 10,
      max_human_issues: 3,
      created_at: 1000,
      updated_at: 2000,
    },
  ];
  const members: Array<Record<string, unknown>> = [
    { project_id: "prj_alpha", email: "owner@example.com", role: "admin" },
    { project_id: "prj_alpha", email: "collab@example.com", role: "member" },
    { project_id: "prj_alpha", email: "collab2@example.com", role: "member" },
    { project_id: "prj_beta", email: "owner@example.com", role: "admin" },
  ];

  const mediaRows: Array<Record<string, unknown>> = [];
  const chunkRows: Array<Record<string, unknown>> = [];
  const highlights: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];

  const ownerSession = "sess_owner";
  const collabSession = "sess_collab";
  const collab2Session = "sess_collab2";
  const humanToken = "dcl_human_media_tok";
  const agentToken = "dcl_agent_media_tok";

  const sessions = new Map([
    [await sha256Hex(ownerSession), { email: "owner@example.com", expires_at: Date.now() + 60_000 }],
    [await sha256Hex(collabSession), { email: "collab@example.com", expires_at: Date.now() + 60_000 }],
    [await sha256Hex(collab2Session), { email: "collab2@example.com", expires_at: Date.now() + 60_000 }],
  ]);

  const apiTokens = new Map([
    [
      await sha256Hex(humanToken),
      {
        id: "tok_h",
        user_email: "collab@example.com",
        project_id: null,
        scope: "human",
        revoked_at: null,
      },
    ],
    [
      await sha256Hex(agentToken),
      {
        id: "tok_a",
        user_email: "owner@example.com",
        project_id: null,
        scope: "agent",
        revoked_at: null,
      },
    ],
  ]);

  const db = {
    prepare(sql: string) {
      const exec = (args: unknown[]) => ({
        sql,
        args,
        async first() {
          if (sql.includes("FROM auth_sessions")) {
            return sessions.get(String(args[0])) ?? null;
          }
          if (sql.includes("FROM api_tokens")) {
            return apiTokens.get(String(args[0])) ?? null;
          }
          if (sql.includes("FROM projects WHERE id = ? OR slug = ?")) {
            const ref = String(args[0]);
            return projects.find((p) => p.id === ref || p.slug === ref) ?? null;
          }
          if (sql.includes("SELECT role FROM project_members")) {
            const pid = String(args[0]);
            const email = String(args[1]).toLowerCase();
            return (
              members.find(
                (m) => m.project_id === pid && String(m.email).toLowerCase() === email,
              ) ?? null
            );
          }
          if (sql.includes("FROM project_media") && sql.includes("WHERE id = ? AND project_id = ?")) {
            const id = String(args[0]);
            const pid = String(args[1]);
            return mediaRows.find((r) => r.id === id && r.project_id === pid) ?? null;
          }
          if (sql.includes("FROM project_media_chunks")) {
            const mid = String(args[0]);
            const idx = Number(args[1]);
            return (
              chunkRows.find(
                (r) => r.media_id === mid && Number(r.chunk_index) === idx,
              ) ?? null
            );
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM project_media") && sql.includes("WHERE project_id = ?")) {
            const pid = String(args[0]);
            const limit = Number(args[1] ?? 50);
            return {
              results: mediaRows
                .filter((r) => r.project_id === pid)
                .sort((a, b) => Number(b.created_at) - Number(a.created_at))
                .slice(0, limit),
            };
          }
          if (sql.includes("FROM project_highlights") && !sql.includes("INNER JOIN projects")) {
            const pid = String(args[0]);
            return {
              results: highlights
                .filter((h) => h.project_id === pid)
                .sort((a, b) => Number(b.created_at) - Number(a.created_at)),
            };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes("INSERT INTO project_media_chunks")) {
            chunkRows.push({
              media_id: args[0],
              chunk_index: args[1],
              byte_offset: args[2],
              byte_length: args[3],
              data_b64: args[4],
            });
          } else if (sql.includes("INSERT INTO project_media")) {
            mediaRows.push({
              id: args[0],
              project_id: args[1],
              filename: args[2],
              mime_type: args[3],
              media_kind: args[4],
              size_bytes: args[5],
              chunk_count: args[6],
              sha256: args[7],
              width: args[8],
              height: args[9],
              alt: args[10],
              created_by: args[11],
              created_at: args[12],
            });
          } else if (sql.includes("DELETE FROM project_media_chunks WHERE media_id = ?")) {
            const mid = String(args[0]);
            for (let i = chunkRows.length - 1; i >= 0; i--) {
              if (chunkRows[i].media_id === mid) chunkRows.splice(i, 1);
            }
          } else if (sql.includes("DELETE FROM project_media WHERE id = ? AND project_id = ?")) {
            const id = String(args[0]);
            const pid = String(args[1]);
            for (let i = mediaRows.length - 1; i >= 0; i--) {
              if (mediaRows[i].id === id && mediaRows[i].project_id === pid) {
                mediaRows.splice(i, 1);
              }
            }
          } else if (sql.includes("INSERT INTO project_highlights")) {
            highlights.push({
              id: args[0],
              project_id: args[1],
              kind: args[2],
              badge: args[3],
              title: args[4],
              body: args[5],
              author: args[6],
              issue_number: args[7],
              doc_version: args[8],
              link_url: args[9],
              link_label: args[10],
              event_id: args[11],
              event_ids_json: args[12],
              metric_json: args[13],
              created_at: args[14],
              media_url: args[15] ?? null,
              media_mime: args[16] ?? null,
              media_alt: args[17] ?? null,
            });
          } else if (sql.includes("INSERT INTO events")) {
            events.push({
              id: args[0],
              project_id: args[1],
              timestamp: args[2],
              actor: args[3],
              action: args[4],
              summary: args[5],
            });
          }
          return { success: true, meta: { changes: 1 } };
        },
      });
      return { bind: (...args: unknown[]) => exec(args) };
    },
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      const results = [];
      for (const s of stmts) {
        results.push(await s.run());
      }
      return results;
    },
  } as unknown as D1Database;

  const env = {
    DB: db,
    AUTH_SECRET: "auth_secret_test",
    TOOL_SECRET: "tool_secret_test",
    BASE_URL: "https://declare.uriv.me",
  } as unknown as Env;

  return {
    env,
    db,
    mediaRows,
    chunkRows,
    highlights,
    ownerSession,
    collabSession,
    collab2Session,
    humanToken,
    agentToken,
  };
};

describe("media magic-byte detection, dimension parsing, and markdown helpers", () => {
  it("detects supported image, video, and audio magic bytes and rejects HTML/SVG/text", () => {
    expect(detectMediaMime(makePngBytes())?.mimeType).toBe("image/png");
    expect(detectMediaMime(makeJpegBytes())?.mimeType).toBe("image/jpeg");
    expect(detectMediaMime(makeGifBytes())?.mimeType).toBe("image/gif");
    expect(detectMediaMime(makeWebpVp8xBytes())?.mimeType).toBe("image/webp");
    expect(detectMediaMime(makeMp4Bytes("isom"))?.mimeType).toBe("video/mp4");
    expect(detectMediaMime(makeMp4Bytes("avif"))?.mimeType).toBe("image/avif");
    expect(detectMediaMime(makeMp4Bytes("qt  "))?.mimeType).toBe("video/quicktime");
    expect(detectMediaMime(makeMp4Bytes("M4A "))?.mimeType).toBe("audio/mp4");
    expect(detectMediaMime(makeWebmBytes(), "video/webm")?.mimeType).toBe("video/webm");
    expect(detectMediaMime(makeWebmBytes(), "audio/webm", "voice.weba")).toEqual({
      mimeType: "audio/webm",
      kind: "audio",
      ext: "weba",
    });
    expect(detectMediaMime(makeWavBytes())?.mimeType).toBe("audio/wav");
    expect(detectMediaMime(makeOggBytes())?.mimeType).toBe("audio/ogg");
    expect(detectMediaMime(makeFlacBytes())?.mimeType).toBe("audio/flac");
    expect(detectMediaMime(makeMp3Id3Bytes())?.mimeType).toBe("audio/mpeg");

    const htmlBytes = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script /></svg>');
    const textBytes = new TextEncoder().encode("hello world plain text");
    expect(detectMediaMime(htmlBytes, "image/png", "evil.png")).toBeNull();
    expect(detectMediaMime(svgBytes, "image/svg+xml", "icon.svg")).toBeNull();
    expect(detectMediaMime(textBytes, "image/jpeg", "fake.jpg")).toBeNull();
  });

  it("parses PNG, GIF, WebP, and JPEG image dimensions accurately", () => {
    expect(parseImageDimensions(makePngBytes(1200, 630), "image/png")).toEqual({
      width: 1200,
      height: 630,
    });
    expect(parseImageDimensions(makeGifBytes(320, 240), "image/gif")).toEqual({
      width: 320,
      height: 240,
    });
    expect(parseImageDimensions(makeWebpVp8xBytes(1080, 1080), "image/webp")).toEqual({
      width: 1080,
      height: 1080,
    });
    expect(parseImageDimensions(makeJpegBytes(1920, 1080), "image/jpeg")).toEqual({
      width: 1920,
      height: 1080,
    });
  });

  it("handles URL building/parsing, classification, cursor insertion, and caption rules", () => {
    const url = buildProjectMediaUrl("prj_alpha", "med_abc12345", "png");
    expect(url).toBe("/api/projects/prj_alpha/media/med_abc12345.png");
    expect(parseProjectMediaUrl(url)).toEqual({
      projectId: "prj_alpha",
      mediaId: "med_abc12345",
      ext: "png",
    });
    expect(parseProjectMediaUrl(`https://declare.uriv.me${url}?download=1`)).toEqual({
      projectId: "prj_alpha",
      mediaId: "med_abc12345",
      ext: "png",
    });
    expect(parseProjectMediaUrl("/etc/passwd")).toBeNull();

    expect(classifyMediaUrlKind(url)).toBe("image");
    expect(classifyMediaUrlKind("/api/projects/p/media/med_abc12345.mp4")).toBe("video");
    expect(classifyMediaUrlKind("/api/projects/p/media/med_abc12345.weba")).toBe("audio");
    expect(classifyMediaUrlKind("https://example.com/clip.webm")).toBe("video");

    expect(isSafeMediaSrc(url)).toBe(true);
    expect(isSafeMediaSrc("https://cdn.example.com/ad.png")).toBe(true);
    expect(isSafeMediaSrc("javascript:alert(1)")).toBe(false);
    expect(isSafeMediaSrc("data:image/png;base64,AAAA")).toBe(false);

    expect(isMeaningfulMediaCaption("pasted-image.png")).toBe(false);
    expect(isMeaningfulMediaCaption("image.png")).toBe(false);
    expect(isMeaningfulMediaCaption("med_abc12345")).toBe(false);
    expect(isMeaningfulMediaCaption("Meta Ad v2 — Berlin hero")).toBe(true);

    const ins = insertMarkdownAtCursor("Hello world", "![ad](/api/projects/p/media/med_123456.png)", 5, 5);
    expect(ins.value).toBe("Hello\n![ad](/api/projects/p/media/med_123456.png)\n world");

    const replaced = replaceFirstExact(
      "Look:\n![Uploading ad.png...](#uploading-1)\nThanks",
      "![Uploading ad.png...](#uploading-1)",
      "![ad](/api/projects/p/media/med_123456.png)",
    );
    expect(replaced).toBe("Look:\n![ad](/api/projects/p/media/med_123456.png)\nThanks");

    const refs = extractDeclareMediaRefsFromMarkdown(
      `Here are both:\n![Variant A](${url})\n![Launch video](/api/projects/prj_alpha/media/med_vid12345.mp4)`,
    );
    expect(refs).toHaveLength(2);
    expect(refs[0]).toMatchObject({ mediaId: "med_abc12345", kind: "image", alt: "Variant A" });
    expect(refs[1]).toMatchObject({ mediaId: "med_vid12345", kind: "video", alt: "Launch video" });
  });
});

describe("chunked D1 media store, HTTP range streaming, and Worker media routes", () => {
  it("stores and streams multi-chunk payloads across 384 KB boundaries and parses byte ranges", async () => {
    const { db, mediaRows, chunkRows } = await createMediaMockEnv();
    const totalSize = MEDIA_CHUNK_BYTES * 2 + 1234;
    const largeMp4 = makeMp4Bytes("isom", totalSize - 16);
    expect(largeMp4.byteLength).toBe(totalSize);

    const saved = await saveProjectMedia(db, {
      projectId: "prj_alpha",
      bytes: largeMp4,
      filename: "ad-reel.mp4",
      declaredMime: "video/mp4",
      alt: "Launch ad reel",
      createdBy: "claire",
    });

    expect(saved.sizeBytes).toBe(totalSize);
    expect(saved.mediaKind).toBe("video");
    expect(saved.url).toBe(`/api/projects/prj_alpha/media/${saved.id}.mp4`);
    expect(mediaRows[0].chunk_count).toBe(3);
    expect(chunkRows).toHaveLength(3);

    expect(parseHttpByteRange("bytes=0-99", totalSize)).toEqual({ ok: true, start: 0, end: 99 });
    expect(parseHttpByteRange("bytes=100-", totalSize)).toEqual({
      ok: true,
      start: 100,
      end: totalSize - 1,
    });
    expect(parseHttpByteRange("bytes=-500", totalSize)).toEqual({
      ok: true,
      start: totalSize - 500,
      end: totalSize - 1,
    });
    expect(parseHttpByteRange(`bytes=${totalSize}-`, totalSize)).toEqual({ ok: false });

    // Stream a slice crossing chunk 0 -> chunk 1 boundary
    const sliceStart = MEDIA_CHUNK_BYTES - 100;
    const sliceEnd = MEDIA_CHUNK_BYTES + 250;
    const stream = createMediaByteStream(db, saved, sliceStart, sliceEnd);
    const streamedBytes = new Uint8Array(await new Response(stream).arrayBuffer());
    expect(streamedBytes).toEqual(largeMp4.subarray(sliceStart, sliceEnd + 1));
  });

  it("handles multipart upload, raw binary upload, 413/400 validation, caching/range/HEAD, permissions, and human token rules", async () => {
    const {
      env,
      ownerSession,
      collabSession,
      collab2Session,
      humanToken,
      agentToken,
    } = await createMediaMockEnv();

    const png = makePngBytes(1200, 630, 512);
    const form = new FormData();
    form.append("file", new File([new Uint8Array(png)], "ad-hero.png", { type: "image/png" }));
    form.append("alt", "Meta Ad Hero");

    const uploadRes = await worker.fetch(
      new Request("https://declare.uriv.me/api/projects/prj_alpha/media", {
        method: "POST",
        headers: { Cookie: `declare_session=${ownerSession}` },
        body: form,
      }),
      env,
    );
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as {
      ok: boolean;
      media: { id: string; url: string; width: number; height: number; sha256: string };
    };
    expect(uploaded.ok).toBe(true);
    expect(uploaded.media.width).toBe(1200);
    expect(uploaded.media.height).toBe(630);

    // Raw binary upload via agent token
    const mp4 = makeMp4Bytes("isom", 2048);
    const rawRes = await worker.fetch(
      new Request("https://declare.uriv.me/api/projects/prj_alpha/media", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${agentToken}`,
          "Content-Type": "video/mp4",
          "X-Declare-Filename": "promo.mp4",
          "X-Declare-Alt": "Promo video",
        },
        body: new Uint8Array(mp4),
      }),
      env,
    );
    expect(rawRes.status).toBe(201);
    const rawJson = (await rawRes.json()) as { media: { id: string; url: string; createdBy: string } };
    expect(rawJson.media.createdBy).toBe("claire");

    // 413 oversize rejection
    const oversizeRes = await worker.fetch(
      new Request("https://declare.uriv.me/api/projects/prj_alpha/media", {
        method: "POST",
        headers: {
          Cookie: `declare_session=${ownerSession}`,
          "Content-Type": "image/png",
          "Content-Length": String(25 * 1024 * 1024),
        },
        body: new Uint8Array(png),
      }),
      env,
    );
    expect(oversizeRes.status).toBe(413);

    // 400 invalid type rejection
    const badRes = await worker.fetch(
      new Request("https://declare.uriv.me/api/projects/prj_alpha/media", {
        method: "POST",
        headers: {
          Cookie: `declare_session=${ownerSession}`,
          "Content-Type": "image/png",
        },
        body: new TextEncoder().encode("<html>bad</html>"),
      }),
      env,
    );
    expect(badRes.status).toBe(400);

    // GET 200 with immutable Cache-Control and strict CSP
    const getRes = await worker.fetch(
      new Request(`https://declare.uriv.me${uploaded.media.url}`, {
        headers: { Cookie: `declare_session=${ownerSession}` },
      }),
      env,
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(getRes.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(getRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await getRes.arrayBuffer())).toEqual(png);

    // If-None-Match 304
    const notModRes = await worker.fetch(
      new Request(`https://declare.uriv.me${uploaded.media.url}`, {
        headers: {
          Cookie: `declare_session=${ownerSession}`,
          "If-None-Match": `"${uploaded.media.sha256}"`,
        },
      }),
      env,
    );
    expect(notModRes.status).toBe(304);

    // Range 206 Partial Content
    const rangeRes = await worker.fetch(
      new Request(`https://declare.uriv.me${rawJson.media.url}`, {
        headers: {
          Authorization: `Bearer ${humanToken}`,
          Range: "bytes=4-15",
        },
      }),
      env,
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("content-range")).toBe(`bytes 4-15/${mp4.byteLength}`);
    expect(new Uint8Array(await rangeRes.arrayBuffer())).toEqual(mp4.subarray(4, 16));

    // HEAD request
    const headRes = await worker.fetch(
      new Request(`https://declare.uriv.me${uploaded.media.url}`, {
        method: "HEAD",
        headers: { Authorization: `Bearer ${humanToken}` },
      }),
      env,
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("content-length")).toBe(String(png.byteLength));
    expect((await headRes.arrayBuffer()).byteLength).toBe(0);

    // Cross-project isolation (Beta cannot read Alpha's media)
    const crossRes = await worker.fetch(
      new Request(`https://declare.uriv.me/api/projects/prj_beta/media/${uploaded.media.id}.png`, {
        headers: { Cookie: `declare_session=${ownerSession}` },
      }),
      env,
    );
    expect(crossRes.status).toBe(404);

    // Collaborator uploads own media -> another member cannot delete it (403), human token cannot DELETE (403), admin can delete (200)
    const collabForm = new FormData();
    collabForm.append("file", new File([new Uint8Array(png)], "collab.png", { type: "image/png" }));
    const collabUpload = await worker.fetch(
      new Request("https://declare.uriv.me/api/projects/prj_alpha/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${humanToken}` },
        body: collabForm,
      }),
      env,
    );
    expect(collabUpload.status).toBe(201);
    const collabMedia = (await collabUpload.json()) as { media: { id: string; url: string } };

    const humanDelete = await worker.fetch(
      new Request(`https://declare.uriv.me${collabMedia.media.url}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${humanToken}` },
      }),
      env,
    );
    expect(humanDelete.status).toBe(403);

    const otherMemberDelete = await worker.fetch(
      new Request(`https://declare.uriv.me${collabMedia.media.url}`, {
        method: "DELETE",
        headers: { Cookie: `declare_session=${collab2Session}` },
      }),
      env,
    );
    expect(otherMemberDelete.status).toBe(403);

    const uploaderDelete = await worker.fetch(
      new Request(`https://declare.uriv.me${collabMedia.media.url}`, {
        method: "DELETE",
        headers: { Cookie: `declare_session=${collabSession}` },
      }),
      env,
    );
    expect(uploaderDelete.status).toBe(200);

    const adminDelete = await worker.fetch(
      new Request(`https://declare.uriv.me${uploaded.media.url}`, {
        method: "DELETE",
        headers: { Cookie: `declare_session=${ownerSession}` },
      }),
      env,
    );
    expect(adminDelete.status).toBe(200);
  });
});

describe("highlights, projectState, emailMarkdown, commandPalette, and CLI media support", () => {
  it("validates optional highlight media and strips markdown images cleanly without dangling '!'", () => {
    expect(
      stripMarkdownToPlainTweet("Launched new ad ![Meta ad](/api/projects/p/media/med_abc123.png) today"),
    ).toBe("Launched new ad Meta ad today");

    const ok = sanitizeHighlightInput({
      kind: "campaign",
      tldr: "Launched new Meta static ad creative for Berlin launch.",
      mediaUrl: "/api/projects/prj_alpha/media/med_abc12345.png",
      mediaMime: "image/png",
      mediaAlt: "Berlin hero creative",
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.mediaUrl).toBe("/api/projects/prj_alpha/media/med_abc12345.png");
      expect(ok.value.mediaMime).toBe("image/png");
      expect(ok.value.mediaAlt).toBe("Berlin hero creative");
    }

    const bad = sanitizeHighlightInput({
      tldr: "Bad highlight media URL check",
      mediaUrl: "javascript:alert(1)",
    });
    expect(bad.ok).toBe(false);
  });

  it("preserves declare media metadata in projectState even when long comment bodies are truncated", () => {
    const project: Project = {
      id: "prj_alpha",
      slug: "alpha",
      name: "Alpha",
      ownerEmail: "owner@example.com",
      status: "active",
      repoSlug: null,
      githubWebhookSecret: "wh",
      claireBotId: null,
      claireChatLink: null,
      claireConversationsLink: null,
      claireViewChatGroupId: null,
      maxOpenIssues: 10,
      maxHumanIssues: 3,
      createdAt: 1000,
      updatedAt: 2000,
    };
    const mediaLine = "![Pasted UI screenshot](/api/projects/prj_alpha/media/med_shot1234.png)";
    const longBody = `${"x".repeat(600)}\n\n${mediaLine}`;
    const issue: Issue = {
      id: "iss_1",
      projectId: "prj_alpha",
      number: 1,
      title: "Review new ad",
      body: longBody,
      kind: "goal_blocker",
      status: "open",
      assigneeType: "bot",
      assigneeLabel: "claire",
      workerBotId: null,
      workerConversationsLink: null,
      parentIssueId: null,
      docExcerpt: null,
      proposedDocEdit: null,
      closureReceipt: null,
      lastCheckedAt: null,
      nextWakeAt: null,
      createdAt: 1000,
      updatedAt: 2000,
      closedAt: null,
      comments: [
        {
          id: "cmt_1",
          issueId: "iss_1",
          projectId: "prj_alpha",
          author: "owner@example.com",
          body: `${"y".repeat(450)}\n\n![Video draft](/api/projects/prj_alpha/media/med_vid98765.mp4)`,
          receipt: null,
          proposedDocEdit: null,
          createdAt: 1500,
        },
      ],
    };

    const state = buildCompactProjectState({
      project,
      members: [],
      vaultSecrets: [],
      latest: null,
      previous: null,
      issues: [issue],
      events: [],
    });
    const openIssue = (state.openIssues as Array<Record<string, unknown>>)[0];
    expect(openIssue.bodyTruncated).toBe(true);
    expect(openIssue.media).toEqual([
      {
        id: "med_shot1234",
        url: "/api/projects/prj_alpha/media/med_shot1234.png",
        kind: "image",
        alt: "Pasted UI screenshot",
      },
    ]);
    const recentComments = openIssue.recentComments as Array<Record<string, unknown>>;
    expect(recentComments[0].bodyTruncated).toBe(true);
    expect(recentComments[0].media).toEqual([
      {
        id: "med_vid98765",
        url: "/api/projects/prj_alpha/media/med_vid98765.mp4",
        kind: "video",
        alt: "Video draft",
      },
    ]);

    const detail = buildIssueDetailResult(issue, null);
    expect((detail.issue as Record<string, unknown>).media).toEqual(openIssue.media);
  });

  it("renders declare media cards and external images cleanly in urgent emails", () => {
    const html = renderEmailMarkdown(
      "Look at this ad:\n![Hero Creative](/api/projects/prj_alpha/media/med_abc12345.png)\nAnd external:\n![External Ad](https://cdn.example.com/ad.png)",
      { issueUrl: "https://declare.uriv.me/projects/alpha/issues/5" },
    );
    expect(html).not.toContain("!<a");
    expect(html).toContain("Attached image: Hero Creative — open on declare to view");
    expect(html).toContain('href="https://declare.uriv.me/projects/alpha/issues/5"');
    expect(html).toContain('<img src="https://cdn.example.com/ad.png" alt="External Ad"');
  });

  it("prioritizes Send to agent in CommandPalette when attachments are present", () => {
    const projects: ProjectSummary[] = [
      {
        id: "prj_alpha",
        slug: "alpha",
        name: "Alpha",
        ownerEmail: "owner@example.com",
        status: "active",
        repoSlug: null,
        githubWebhookSecret: "wh",
        claireBotId: null,
        claireChatLink: null,
        claireConversationsLink: null,
        claireViewChatGroupId: null,
        maxOpenIssues: 10,
        maxHumanIssues: 3,
        createdAt: 1,
        updatedAt: 1,
        latestVersion: 1,
        openIssuesCount: 0,
        humanIssuesCount: 0,
        unreadIssuesCount: 0,
        viewerRole: "admin",
      },
      {
        id: "prj_beta",
        slug: "beta",
        name: "Beta",
        ownerEmail: "owner@example.com",
        status: "active",
        repoSlug: null,
        githubWebhookSecret: "wh2",
        claireBotId: null,
        claireChatLink: null,
        claireConversationsLink: null,
        claireViewChatGroupId: null,
        maxOpenIssues: 10,
        maxHumanIssues: 3,
        createdAt: 1,
        updatedAt: 1,
        latestVersion: 1,
        openIssuesCount: 0,
        humanIssuesCount: 0,
        unreadIssuesCount: 0,
        viewerRole: "admin",
      },
    ];
    const opts = buildPaletteOptions({
      projects,
      currentProjectId: "prj_alpha",
      currentProjectKilled: false,
      rawInput: "",
      hasAttachments: true,
    });
    expect(opts[0]).toEqual({ kind: "claire", prompt: "" });
  });

  it("adds media inspection instructions to wake prompt and parses CLI media download targets", () => {
    const prompt = buildWakePrompt("prj_alpha", [
      {
        id: 7,
        projectId: "prj_alpha",
        kind: "issue.human_replied",
        actor: "owner@example.com",
        summary: "Reply on #3: Check ![screenshot](/api/projects/prj_alpha/media/med_abc12345.png)",
        payload: null,
        createdAt: 1000,
      },
    ]);
    expect(prompt).toContain("dcl media download <mediaId-or-url>");

    expect(
      resolveMediaDownloadTarget("/api/projects/prj_alpha/media/med_abc12345.png", "prj_other"),
    ).toEqual({
      projectId: "prj_alpha",
      mediaRef: "med_abc12345.png",
      mediaId: "med_abc12345",
      ext: "png",
    });
    expect(resolveMediaDownloadTarget("med_abc12345", "prj_alpha")).toEqual({
      projectId: "prj_alpha",
      mediaRef: "med_abc12345",
      mediaId: "med_abc12345",
      ext: null,
    });
    expect(sniffCliMediaMime(makePngBytes(), "shot.bin")).toBe("image/png");
    expect(sniffCliMediaMime(makeWebmBytes(), "note.weba")).toBe("audio/webm");
  });

  it("handles lightbox gallery stepping, DOM ordering, and keyboard navigation actions", () => {
    expect(stepGalleryIndex(0, 1, 3)).toBe(1);
    expect(stepGalleryIndex(2, 1, 3)).toBe(0);
    expect(stepGalleryIndex(0, -1, 3)).toBe(2);
    expect(stepGalleryIndex(1, -1, 3)).toBe(0);
    expect(stepGalleryIndex(0, 1, 1)).toBe(0);
    expect(stepGalleryIndex(0, 1, 0)).toBe(-1);
    expect(stepGalleryIndex(99, 1, 3)).toBe(1);

    // Simulate DOM order [c, a, b] even when mounted in order [a, b, c]
    const domRank = new Map<object, number>();
    const makeEl = (rank: number) => {
      const el = {
        compareDocumentPosition(other: unknown): number {
          const otherRank = domRank.get(other as object);
          if (otherRank === undefined) return 1; // disconnected
          if (otherRank > rank) return 4; // following
          if (otherRank < rank) return 2; // preceding
          return 0;
        },
      };
      domRank.set(el, rank);
      return el;
    };
    const elA = makeEl(1);
    const elB = makeEl(2);
    const elC = makeEl(0);
    const sorted = sortGalleryEntries([
      { id: "a", order: 0, element: elA },
      { id: "b", order: 1, element: elB },
      { id: "c", order: 2, element: elC },
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["c", "a", "b"]);

    // Falls back to registration order when elements are missing or disconnected
    const fallback = sortGalleryEntries([
      { id: "second", order: 2, element: null },
      { id: "first", order: 1, element: null },
    ]);
    expect(fallback.map((item) => item.id)).toEqual(["first", "second"]);

    expect(resolveLightboxKeyAction({ key: "Escape" }, 1)).toBe("close");
    expect(resolveLightboxKeyAction({ key: "Escape" }, 3)).toBe("close");
    expect(resolveLightboxKeyAction({ key: "ArrowRight" }, 3)).toBe("next");
    expect(resolveLightboxKeyAction({ key: "ArrowLeft" }, 3)).toBe("prev");
    expect(resolveLightboxKeyAction({ key: "ArrowRight" }, 1)).toBeNull();
    expect(resolveLightboxKeyAction({ key: "ArrowLeft" }, 1)).toBeNull();
    expect(resolveLightboxKeyAction({ key: "ArrowLeft", metaKey: true }, 3)).toBeNull();
    expect(resolveLightboxKeyAction({ key: "ArrowRight", ctrlKey: true }, 3)).toBeNull();
    expect(resolveLightboxKeyAction({ key: "ArrowLeft", altKey: true }, 3)).toBeNull();
    expect(resolveLightboxKeyAction({ key: "Enter" }, 3)).toBeNull();
  });
});
