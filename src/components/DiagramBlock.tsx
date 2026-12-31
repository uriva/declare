import { memo, useEffect, useMemo, useState } from "react";
import { Code2 } from "lucide-react";
import { api } from "../api";
import { parseDiagramBlock } from "../lib/diagramSpec";

interface DiagramBlockProps {
  rawCode: string;
  projectId?: string;
  inGrid?: boolean;
}

type ThemeMode = "light" | "dark";

const svgMemoryCache = new Map<string, string>();
const reportedDiagramErrors = new Set<string>();
let renderQueue: Promise<unknown> = Promise.resolve();
let renderSeq = 0;

const getCurrentTheme = (): ThemeMode =>
  typeof document !== "undefined" &&
  document.documentElement.classList.contains("dark")
    ? "dark"
    : "light";

const getMermaidThemeVariables = (theme: ThemeMode) =>
  theme === "dark"
    ? {
        fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: "13px",
        primaryColor: "#171717",
        primaryBorderColor: "#383838",
        primaryTextColor: "#f5f5f5",
        secondaryColor: "#141414",
        secondaryBorderColor: "#2e2e2e",
        secondaryTextColor: "#e5e5e5",
        tertiaryColor: "#0f0f0f",
        tertiaryBorderColor: "#262626",
        tertiaryTextColor: "#d4d4d4",
        lineColor: "#737373",
        textColor: "#e5e5e5",
        mainBkg: "#171717",
        nodeBorder: "#383838",
        clusterBkg: "#121212",
        clusterBorder: "#2a2a2a",
        edgeLabelBackground: "#111111",
        actorBkg: "#171717",
        actorBorder: "#383838",
        actorTextColor: "#f5f5f5",
        signalColor: "#a3a3a3",
        signalTextColor: "#e5e5e5",
        labelBoxBkgColor: "#141414",
        labelBoxBorderColor: "#2e2e2e",
        labelTextColor: "#e5e5e5",
        noteBkgColor: "#171717",
        noteBorderColor: "#333333",
        noteTextColor: "#d4d4d4",
      }
    : {
        fontFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: "13px",
        primaryColor: "#ffffff",
        primaryBorderColor: "#d4d4d4",
        primaryTextColor: "#0a0a0a",
        secondaryColor: "#f5f5f5",
        secondaryBorderColor: "#d4d4d4",
        secondaryTextColor: "#171717",
        tertiaryColor: "#fafafa",
        tertiaryBorderColor: "#e5e5e5",
        tertiaryTextColor: "#262626",
        lineColor: "#737373",
        textColor: "#171717",
        mainBkg: "#ffffff",
        nodeBorder: "#d4d4d4",
        clusterBkg: "#fafafa",
        clusterBorder: "#e5e5e5",
        edgeLabelBackground: "#fafafa",
        actorBkg: "#ffffff",
        actorBorder: "#d4d4d4",
        actorTextColor: "#0a0a0a",
        signalColor: "#525252",
        signalTextColor: "#171717",
        labelBoxBkgColor: "#ffffff",
        labelBoxBorderColor: "#e5e5e5",
        labelTextColor: "#171717",
        noteBkgColor: "#ffffff",
        noteBorderColor: "#d4d4d4",
        noteTextColor: "#262626",
      };

const renderMermaidSvg = (code: string, theme: ThemeMode): Promise<string> => {
  const cacheKey = `${theme}::${code}`;
  const cached = svgMemoryCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  const task = renderQueue.then(async () => {
    const again = svgMemoryCache.get(cacheKey);
    if (again) return again;

    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: "base",
      themeVariables: getMermaidThemeVariables(theme),
      flowchart: {
        curve: "basis",
        padding: 14,
        useMaxWidth: true,
      },
      sequence: {
        useMaxWidth: true,
      },
    });

    const id = `declare-mermaid-${++renderSeq}`;
    const { svg } = await mermaid.render(id, code);
    svgMemoryCache.set(cacheKey, svg);
    return svg;
  });

  renderQueue = task.catch(() => {});
  return task;
};

export const DiagramBlock = memo(({ rawCode, projectId, inGrid = false }: DiagramBlockProps) => {
  const parsed = useMemo(() => parseDiagramBlock(rawCode), [rawCode]);
  const [theme, setTheme] = useState<ThemeMode>(getCurrentTheme);
  const cacheKey = `${theme}::${parsed.code}`;
  const [svg, setSvg] = useState<string | null>(
    () => svgMemoryCache.get(cacheKey) ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const sync = () => setTheme(getCurrentTheme());
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!parsed.code) {
      setSvg(null);
      setError("Empty diagram block.");
      return;
    }

    const cached = svgMemoryCache.get(cacheKey);
    if (cached) {
      setSvg(cached);
      setError(null);
      return;
    }

    let cancelled = false;
    setError(null);
    void renderMermaidSvg(parsed.code, theme)
      .then((rendered) => {
        if (cancelled) return;
        setSvg(rendered);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        const errMsg =
          err instanceof Error ? err.message : "Could not render diagram.";
        setSvg(null);
        setError(errMsg);
        if (projectId) {
          const normalizedRaw = rawCode.replace(/\r\n/g, "\n").trim();
          const reportKey = `${projectId}::${normalizedRaw}`;
          if (!reportedDiagramErrors.has(reportKey)) {
            reportedDiagramErrors.add(reportKey);
            void api
              .reportGraphError(projectId, {
                kind: "mermaid",
                code: normalizedRaw,
                error: errMsg,
              })
              .catch(() => undefined);
          }
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, parsed.code, projectId, rawCode, theme]);

  return (
    <div
      className={`${
        inGrid ? "h-full flex flex-col" : "my-1"
      } rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111] p-4 sm:p-5 space-y-3 min-w-0`}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400 truncate">
          {parsed.title ?? "Diagram"}
        </span>
        <button
          type="button"
          onClick={() => setShowCode((v) => !v)}
          title={showCode ? "Hide diagram source" : "View diagram source"}
          className={`p-1 rounded-md transition-colors cursor-pointer ${
            showCode
              ? "text-neutral-950 bg-neutral-200/80 dark:text-white dark:bg-neutral-800"
              : "text-neutral-400 hover:text-neutral-900 dark:text-neutral-500 dark:hover:text-neutral-200"
          }`}
        >
          <Code2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {svg ? (
        <div
          className="overflow-x-auto flex justify-center py-1 [&_svg]:max-w-full [&_svg]:h-auto"
          role="img"
          aria-label={parsed.title ?? "Diagram"}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : error ? (
        <div className="space-y-2">
          <p className="text-xs text-red-600 dark:text-red-400 leading-relaxed">
            Could not render diagram: {error}
          </p>
          <pre className="p-3 rounded-xl bg-neutral-100/80 dark:bg-[#161616] border border-neutral-200/80 dark:border-neutral-800 text-[11px] font-mono leading-5 text-neutral-700 dark:text-neutral-300 overflow-x-auto">
            {parsed.code}
          </pre>
        </div>
      ) : (
        <div className="h-28 rounded-xl bg-neutral-200/50 dark:bg-neutral-800/50 animate-pulse" />
      )}

      {showCode && !error && (
        <pre className="p-3 rounded-xl bg-neutral-100/80 dark:bg-[#161616] border border-neutral-200/80 dark:border-neutral-800 text-[11px] font-mono leading-5 text-neutral-600 dark:text-neutral-400 overflow-x-auto">
          {parsed.code}
        </pre>
      )}
    </div>
  );
});

DiagramBlock.displayName = "DiagramBlock";
