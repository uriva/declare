import type { HighlighterCore, LanguageRegistration } from "shiki/core";

export interface HighlightToken {
  content: string;
  light?: string;
  dark?: string;
  italic?: boolean;
  bold?: boolean;
  underline?: boolean;
}

export type HighlightLines = HighlightToken[][];

const LIGHT_THEME = "github-light-default";
const DARK_THEME = "github-dark-default";
const MAX_HIGHLIGHT_CHARS = 50_000;
const MAX_CACHE_ENTRIES = 500;

type LanguageLoader = () => Promise<{
  default: LanguageRegistration | LanguageRegistration[];
}>;

const LANGUAGE_LOADERS = {
  typescript: () => import("shiki/langs/typescript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  svelte: () => import("shiki/langs/svelte.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  zig: () => import("shiki/langs/zig.mjs"),
  scala: () => import("shiki/langs/scala.mjs"),
  elixir: () => import("shiki/langs/elixir.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  bash: () => import("shiki/langs/bash.mjs"),
  powershell: () => import("shiki/langs/powershell.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  ini: () => import("shiki/langs/ini.mjs"),
  dockerfile: () => import("shiki/langs/dockerfile.mjs"),
  hcl: () => import("shiki/langs/hcl.mjs"),
  nginx: () => import("shiki/langs/nginx.mjs"),
  prisma: () => import("shiki/langs/prisma.mjs"),
  http: () => import("shiki/langs/http.mjs"),
  regex: () => import("shiki/langs/regex.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  latex: () => import("shiki/langs/latex.mjs"),
  lean: () => import("shiki/langs/lean.mjs"),
  haskell: () => import("shiki/langs/haskell.mjs"),
  ocaml: () => import("shiki/langs/ocaml.mjs"),
  r: () => import("shiki/langs/r.mjs"),
  dart: () => import("shiki/langs/dart.mjs"),
  solidity: () => import("shiki/langs/solidity.mjs"),
} as const satisfies Record<string, LanguageLoader>;

export type SupportedLanguage = keyof typeof LANGUAGE_LOADERS;

const LANGUAGE_ALIASES: Record<string, SupportedLanguage> = {
  ts: "typescript",
  typescript: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  javascript: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  jsonc: "jsonc",
  json5: "jsonc",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  sass: "scss",
  vue: "vue",
  svelte: "svelte",
  graphql: "graphql",
  gql: "graphql",
  xml: "xml",
  svg: "xml",
  py: "python",
  python: "python",
  python3: "python",
  rs: "rust",
  rust: "rust",
  go: "go",
  golang: "go",
  c: "c",
  h: "c",
  cpp: "cpp",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  hxx: "cpp",
  cs: "csharp",
  csharp: "csharp",
  "c#": "csharp",
  java: "java",
  kt: "kotlin",
  kotlin: "kotlin",
  kts: "kotlin",
  swift: "swift",
  rb: "ruby",
  ruby: "ruby",
  php: "php",
  zig: "zig",
  scala: "scala",
  sc: "scala",
  ex: "elixir",
  exs: "elixir",
  elixir: "elixir",
  lua: "lua",
  sql: "sql",
  postgres: "sql",
  postgresql: "sql",
  mysql: "sql",
  sqlite: "sql",
  clickhouse: "sql",
  sh: "bash",
  bash: "bash",
  shell: "bash",
  shellscript: "bash",
  zsh: "bash",
  console: "bash",
  ps: "powershell",
  ps1: "powershell",
  powershell: "powershell",
  pwsh: "powershell",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  env: "ini",
  dotenv: "ini",
  dockerfile: "dockerfile",
  docker: "dockerfile",
  hcl: "hcl",
  tf: "hcl",
  terraform: "hcl",
  nginx: "nginx",
  prisma: "prisma",
  http: "http",
  regex: "regex",
  regexp: "regex",
  diff: "diff",
  patch: "diff",
  md: "markdown",
  markdown: "markdown",
  tex: "latex",
  latex: "latex",
  lean: "lean",
  lean4: "lean",
  hs: "haskell",
  haskell: "haskell",
  ml: "ocaml",
  ocaml: "ocaml",
  r: "r",
  dart: "dart",
  sol: "solidity",
  solidity: "solidity",
};

export const extractRawLanguageToken = (raw?: string | null): string | null => {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const firstToken = trimmed.split(/[\s{]/, 1)[0] ?? "";
  const stripped = firstToken.replace(/^(?:language-|lang-)/i, "").trim();
  return stripped || null;
};

export const normalizeCodeLanguage = (
  raw?: string | null,
): SupportedLanguage | null => {
  const token = extractRawLanguageToken(raw);
  if (!token) return null;
  return LANGUAGE_ALIASES[token.toLowerCase()] ?? null;
};

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLanguages = new Set<SupportedLanguage>();
const loadingLanguages = new Map<SupportedLanguage, Promise<void>>();
const tokenCache = new Map<string, HighlightLines>();

const makeCacheKey = (lang: SupportedLanguage, code: string) =>
  `${lang}\0${code}`;

const setCachedTokens = (key: string, lines: HighlightLines) => {
  if (tokenCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = tokenCache.keys().next().value;
    if (oldest !== undefined) tokenCache.delete(oldest);
  }
  tokenCache.set(key, lines);
};

export const getCachedHighlightedCode = (
  code: string,
  rawLanguage?: string | null,
): HighlightLines | null => {
  const lang = normalizeCodeLanguage(rawLanguage);
  if (!lang || !code || code.length > MAX_HIGHLIGHT_CHARS) return null;
  return tokenCache.get(makeCacheKey(lang, code)) ?? null;
};

const createEngine = async () => {
  try {
    const [{ createOnigurumaEngine }, wasm] = await Promise.all([
      import("shiki/engine/oniguruma"),
      import("shiki/wasm"),
    ]);
    return await createOnigurumaEngine(wasm);
  } catch {
    const { createJavaScriptRegexEngine } = await import(
      "shiki/engine/javascript"
    );
    return createJavaScriptRegexEngine({ forgiving: true });
  }
};

const getHighlighter = (): Promise<HighlighterCore> => {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const [{ createHighlighterCore }, lightTheme, darkTheme, engine] =
        await Promise.all([
          import("shiki/core"),
          import("shiki/themes/github-light-default.mjs"),
          import("shiki/themes/github-dark-default.mjs"),
          createEngine(),
        ]);
      return createHighlighterCore({
        themes: [lightTheme.default, darkTheme.default],
        langs: [],
        engine,
      });
    })().catch((err) => {
      highlighterPromise = null;
      throw err;
    });
  }
  return highlighterPromise;
};

const ensureLanguageLoaded = async (
  highlighter: HighlighterCore,
  lang: SupportedLanguage,
): Promise<void> => {
  if (loadedLanguages.has(lang)) return;
  let pending = loadingLanguages.get(lang);
  if (!pending) {
    pending = (async () => {
      const mod = await LANGUAGE_LOADERS[lang]();
      await highlighter.loadLanguage(mod.default);
      loadedLanguages.add(lang);
    })().finally(() => {
      loadingLanguages.delete(lang);
    });
    loadingLanguages.set(lang, pending);
  }
  await pending;
};

const parseStyleString = (
  style: string | Record<string, string> | undefined,
): Record<string, string> => {
  if (!style) return {};
  if (typeof style !== "string") return style;
  const out: Record<string, string> = {};
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const k = part.slice(0, colon).trim();
    const v = part.slice(colon + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
};

export const highlightCode = async (
  code: string,
  rawLanguage?: string | null,
): Promise<HighlightLines | null> => {
  const lang = normalizeCodeLanguage(rawLanguage);
  if (!lang || !code || code.length > MAX_HIGHLIGHT_CHARS) return null;

  const cacheKey = makeCacheKey(lang, code);
  const cached = tokenCache.get(cacheKey);
  if (cached) return cached;

  try {
    const highlighter = await getHighlighter();
    await ensureLanguageLoaded(highlighter, lang);
    const result = highlighter.codeToTokens(code, {
      lang,
      themes: {
        light: LIGHT_THEME,
        dark: DARK_THEME,
      },
      defaultColor: false,
    });

    const lines: HighlightLines = result.tokens.map((line) =>
      line.map((tok) => {
        const style = parseStyleString(tok.htmlStyle);
        const fontStyle =
          style["--shiki-light-font-style"] ?? style["--shiki-dark-font-style"];
        const fontWeight =
          style["--shiki-light-font-weight"] ??
          style["--shiki-dark-font-weight"];
        const textDecoration =
          style["--shiki-light-text-decoration"] ??
          style["--shiki-dark-text-decoration"];

        const entry: HighlightToken = { content: tok.content };
        if (style["--shiki-light"]) entry.light = style["--shiki-light"];
        if (style["--shiki-dark"]) entry.dark = style["--shiki-dark"];
        if (fontStyle === "italic") entry.italic = true;
        if (fontWeight === "bold" || fontWeight === "700") entry.bold = true;
        if (textDecoration === "underline") entry.underline = true;
        return entry;
      }),
    );

    setCachedTokens(cacheKey, lines);
    return lines;
  } catch {
    return null;
  }
};
