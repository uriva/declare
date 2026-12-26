import { isValidElement, useMemo, useRef, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Issue } from "../types";
import { detectTextDirection } from "../lib/bidi";
import { rewriteWikiLinks } from "../lib/docGraph";
import { rewriteIssueRefs } from "../lib/issueRefs";
import { normalizeAgentMarkdown } from "../lib/markdownNormalize";
import { buildIssuePath } from "../lib/urls";
import { DIAGRAM_LANG_RE } from "../lib/diagramSpec";
import { MODEL_LANG_RE } from "../lib/modelSpec";
import { DiagramBlock } from "./DiagramBlock";
import { MediaBlock, MediaGalleryProvider, useMediaGallery } from "./MediaBlock";
import { MetricWidget } from "./MetricWidget";
import { ModelBlock } from "./ModelBlock";

const WIDGET_LANG_RE = /^language-(widget|safescript-widget|metric)$/i;
const REMARK_PLUGINS = [remarkGfm];

const extractNodeText = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join("");
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode };
    return extractNodeText(props.children);
  }
  return "";
};

const detectNodeDirection = (node: ReactNode): "rtl" | "ltr" | "auto" =>
  detectTextDirection(extractNodeText(node)) ?? "auto";

interface HastChildNode {
  type?: string;
  tagName?: string;
  value?: string;
}

const countMediaOnlyParagraphImages = (
  node?: { children?: HastChildNode[] },
): number => {
  const rawChildren = node?.children;
  if (!Array.isArray(rawChildren) || rawChildren.length === 0) return 0;
  let imgCount = 0;
  for (const child of rawChildren) {
    if (child.type === "text" && !(child.value ?? "").trim()) {
      continue;
    }
    if (child.type === "element" && child.tagName === "img") {
      imgCount += 1;
      continue;
    }
    return 0;
  }
  return imgCount;
};

interface MarkdownProps {
  content: string;
  size?: "doc" | "compact";
  projectId?: string;
  projectSlug?: string;
  issues?: Issue[];
  onOpenIssueNumber?: (issueNumber: number) => void;
  onDocLinkClick?: (target: string) => void;
  canResolveDocLink?: (target: string) => boolean;
}

interface MarkdownRenderContext {
  isDoc: boolean;
  projectId?: string;
  projectSlug?: string;
  issueByNumber: Map<number, Issue> | null;
  onOpenIssueNumber?: (issueNumber: number) => void;
  onDocLinkClick?: (target: string) => void;
  canResolveDocLink?: (target: string) => boolean;
}

export const Markdown = ({
  content,
  size = "doc",
  projectId,
  projectSlug,
  issues,
  onOpenIssueNumber,
  onDocLinkClick,
  canResolveDocLink,
}: MarkdownProps) => {
  const isDoc = size === "doc";
  const issueByNumber = useMemo(() => {
    if (!issues || issues.length === 0) return null;
    const map = new Map<number, Issue>();
    for (const issue of issues) {
      map.set(issue.number, issue);
    }
    return map;
  }, [issues]);

  const renderedContent = useMemo(() => {
    const normalized = normalizeAgentMarkdown(content);
    const withWiki = rewriteWikiLinks(normalized);
    if (!onOpenIssueNumber && !projectSlug) return withWiki;
    const validNumbers = issueByNumber
      ? new Set(issueByNumber.keys())
      : undefined;
    return rewriteIssueRefs(withWiki, validNumbers);
  }, [content, onOpenIssueNumber, projectSlug, issueByNumber]);

  // Keep a ref to latest props so `components` keeps a stable identity across
  // background polls and never unmounts/remounts embedded MetricWidget trees.
  const ctxRef = useRef<MarkdownRenderContext>({
    isDoc,
    projectId,
    projectSlug,
    issueByNumber,
    onOpenIssueNumber,
    onDocLinkClick,
    canResolveDocLink,
  });
  ctxRef.current = {
    isDoc,
    projectId,
    projectSlug,
    issueByNumber,
    onOpenIssueNumber,
    onDocLinkClick,
    canResolveDocLink,
  };

  const components = useMemo<Components>(
    () => ({
      h1: ({ children }) => (
        <h1
          dir={detectNodeDirection(children)}
          className={
            ctxRef.current.isDoc
              ? "text-3xl font-semibold tracking-tight text-neutral-950 dark:text-white leading-tight text-start"
              : "text-lg font-semibold tracking-tight text-neutral-950 dark:text-white text-start"
          }
        >
          {children}
        </h1>
      ),
      h2: ({ children }) => (
        <h2
          dir={detectNodeDirection(children)}
          className={
            ctxRef.current.isDoc
              ? "text-xs font-mono uppercase tracking-widest text-neutral-400 dark:text-neutral-500 pt-3 first:pt-0 text-start"
              : "text-xs font-mono uppercase tracking-wider text-neutral-500 pt-2 first:pt-0 text-start"
          }
        >
          {children}
        </h2>
      ),
      h3: ({ children }) => (
        <h3
          dir={detectNodeDirection(children)}
          className="text-base font-semibold text-neutral-900 dark:text-neutral-100 pt-1 first:pt-0 text-start"
        >
          {children}
        </h3>
      ),
      p: ({ node, children }) => {
        const mediaCount = countMediaOnlyParagraphImages(
          node as { children?: HastChildNode[] } | undefined,
        );
        if (mediaCount > 0) {
          return (
            <div
              className={
                mediaCount >= 2
                  ? "grid grid-cols-1 sm:grid-cols-2 gap-3"
                  : "space-y-2"
              }
            >
              {children}
            </div>
          );
        }
        return (
          <p dir={detectNodeDirection(children)} className="text-start">
            {children}
          </p>
        );
      },
      img: ({ src, alt }) => (
        <MediaBlock
          src={src}
          alt={alt}
          variant={ctxRef.current.isDoc ? "doc" : "compact"}
          inline
        />
      ),
      ul: ({ children }) => (
        <ul
          dir={detectNodeDirection(children)}
          className="list-disc ps-5 space-y-1.5 text-start"
        >
          {children}
        </ul>
      ),
      ol: ({ children }) => (
        <ol
          dir={detectNodeDirection(children)}
          className="list-decimal ps-5 space-y-1.5 text-start"
        >
          {children}
        </ol>
      ),
      li: ({ children }) => (
        <li
          dir={detectNodeDirection(children)}
          className="leading-relaxed space-y-2 text-start"
        >
          {children}
        </li>
      ),
      strong: ({ children }) => (
        <strong className="font-semibold text-neutral-950 dark:text-white">
          {children}
        </strong>
      ),
      a: ({ href, children }) => {
        const ctx = ctxRef.current;
        if (href?.startsWith("#issue-ref:")) {
          const num = Number(href.slice("#issue-ref:".length));
          const matched = ctx.issueByNumber?.get(num);
          const issueHref = ctx.projectSlug
            ? buildIssuePath(ctx.projectSlug, num)
            : `#issue-${num}`;
          const title = matched
            ? `#${num}${matched.status !== "open" ? ` (${matched.status})` : ""}: ${matched.title}`
            : `Open issue #${num}`;
          return (
            <a
              href={issueHref}
              title={title}
              onClick={(e) => {
                e.stopPropagation();
                if (
                  ctxRef.current.onOpenIssueNumber &&
                  !e.metaKey &&
                  !e.ctrlKey &&
                  !e.shiftKey &&
                  !e.altKey
                ) {
                  e.preventDefault();
                  ctxRef.current.onOpenIssueNumber(num);
                }
              }}
              className="inline-flex items-center px-1.5 py-0.5 rounded font-mono text-[0.86em] font-medium leading-tight bg-neutral-100 text-neutral-950 border border-neutral-200 hover:border-neutral-400 dark:bg-neutral-800/90 dark:text-white dark:border-neutral-700 dark:hover:border-neutral-500 no-underline transition-colors align-baseline"
            >
              {children}
            </a>
          );
        }
        if (href?.startsWith("#doc-ref:")) {
          const target = decodeURIComponent(href.slice("#doc-ref:".length));
          const resolved = ctx.canResolveDocLink
            ? ctx.canResolveDocLink(target)
            : Boolean(ctx.onDocLinkClick);
          if (!resolved) {
            return (
              <span
                title={`Page not found: ${target}`}
                className="text-neutral-500 dark:text-neutral-400 underline underline-offset-4 decoration-dotted decoration-neutral-300 dark:decoration-neutral-700"
              >
                {children}
              </span>
            );
          }
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                ctxRef.current.onDocLinkClick?.(target);
              }}
              title={`Go to ${target}`}
              className="inline font-medium text-neutral-950 dark:text-white underline underline-offset-4 decoration-neutral-400 hover:decoration-neutral-950 dark:decoration-neutral-600 dark:hover:decoration-white transition-colors cursor-pointer"
            >
              {children}
            </button>
          );
        }
        return (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2 text-neutral-950 dark:text-white hover:opacity-75 [overflow-wrap:anywhere]"
          >
            {children}
          </a>
        );
      },
      blockquote: ({ children }) => (
        <blockquote
          dir={detectNodeDirection(children)}
          className={`border-s-2 border-neutral-300 dark:border-neutral-700 ps-3.5 text-start text-neutral-600 dark:text-neutral-400 italic ${
            ctxRef.current.isDoc ? "space-y-3" : "space-y-2"
          }`}
        >
          {children}
        </blockquote>
      ),
      code: ({ className, children }) => {
        const isBlock = Boolean(className);
        return isBlock ? (
          <code className="block font-mono text-xs leading-6 text-neutral-800 dark:text-neutral-200">
            {children}
          </code>
        ) : (
          <code className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-[#1c1c1c] font-mono text-[0.88em] text-neutral-900 dark:text-neutral-100 [overflow-wrap:anywhere]">
            {children}
          </code>
        );
      },
      pre: ({ children }) => {
        if (isValidElement(children)) {
          const props = children.props as {
            className?: string;
            children?: ReactNode;
          };
          if (typeof props.className === "string") {
            const lang = props.className.trim();
            if (WIDGET_LANG_RE.test(lang)) {
              const rawCode = Array.isArray(props.children)
                ? props.children.join("")
                : String(props.children ?? "");
              return (
                <MetricWidget
                  rawCode={rawCode}
                  projectId={ctxRef.current.projectId}
                />
              );
            }
            if (DIAGRAM_LANG_RE.test(lang)) {
              const rawCode = Array.isArray(props.children)
                ? props.children.join("")
                : String(props.children ?? "");
              return (
                <DiagramBlock
                  rawCode={rawCode}
                  projectId={
                    ctxRef.current.isDoc ? ctxRef.current.projectId : undefined
                  }
                />
              );
            }
            if (MODEL_LANG_RE.test(lang)) {
              const rawCode = Array.isArray(props.children)
                ? props.children.join("")
                : String(props.children ?? "");
              return (
                <ModelBlock
                  rawCode={rawCode}
                  projectId={ctxRef.current.projectId}
                  projectSlug={ctxRef.current.projectSlug}
                  onOpenIssueNumber={ctxRef.current.onOpenIssueNumber}
                />
              );
            }
          }
          return (
            <pre className="p-3 rounded-xl bg-neutral-100 dark:bg-[#181818] font-mono text-xs leading-6 overflow-x-auto max-w-full text-neutral-800 dark:text-neutral-200">
              <code className="block font-mono text-xs leading-6 text-inherit">
                {props.children}
              </code>
            </pre>
          );
        }
        return (
          <pre className="p-3 rounded-xl bg-neutral-100 dark:bg-[#181818] font-mono text-xs leading-6 overflow-x-auto max-w-full text-neutral-800 dark:text-neutral-200">
            {children}
          </pre>
        );
      },
      hr: () => (
        <hr
          className={`border-neutral-200 dark:border-neutral-800 ${
            ctxRef.current.isDoc ? "my-6" : "my-4"
          }`}
        />
      ),
      table: ({ children }) => (
        <div className="overflow-x-auto max-w-full">
          <table className="w-full text-start border-collapse text-sm">
            {children}
          </table>
        </div>
      ),
      th: ({ children }) => (
        <th
          dir={detectNodeDirection(children)}
          className="border-b border-neutral-200 dark:border-neutral-800 py-1.5 pe-4 text-start font-medium text-neutral-900 dark:text-neutral-100"
        >
          {children}
        </th>
      ),
      td: ({ children }) => (
        <td
          dir={detectNodeDirection(children)}
          className="border-b border-neutral-100 dark:border-neutral-800/70 py-1.5 pe-4 text-start"
        >
          {children}
        </td>
      ),
    }),
    [],
  );

  const parentGallery = useMediaGallery();
  const markdownNode = (
    <div
      className={
        isDoc
          ? "min-w-0 max-w-full [overflow-wrap:break-word] text-base leading-7 text-neutral-800 dark:text-neutral-200 space-y-5"
          : "min-w-0 max-w-full [overflow-wrap:break-word] text-sm leading-relaxed text-neutral-700 dark:text-neutral-300 space-y-3.5"
      }
    >
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>
        {renderedContent}
      </ReactMarkdown>
    </div>
  );

  if (parentGallery) {
    return markdownNode;
  }
  return <MediaGalleryProvider>{markdownNode}</MediaGalleryProvider>;
};
