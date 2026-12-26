import {
  Fragment,
  memo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Check, Copy } from "lucide-react";
import {
  extractRawLanguageToken,
  getCachedHighlightedCode,
  highlightCode,
  normalizeCodeLanguage,
  type HighlightLines,
} from "../lib/syntaxHighlight";

interface CodeBlockProps {
  code: string;
  language?: string | null;
  compact?: boolean;
  className?: string;
}

const stripTrailingNewline = (raw: string): string =>
  raw.endsWith("\n") ? raw.slice(0, -1) : raw;

const copyToClipboard = async (text: string): Promise<void> => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
};

export const CodeBlock = memo(
  ({ code, language, compact = false, className = "" }: CodeBlockProps) => {
    const normalizedCode = stripTrailingNewline(code);
    const resolvedLang = normalizeCodeLanguage(language);
    const displayLang = extractRawLanguageToken(language);

    const [lines, setLines] = useState<HighlightLines | null>(() =>
      getCachedHighlightedCode(normalizedCode, language),
    );
    const [copied, setCopied] = useState(false);
    const copiedTimerRef = useRef<number | null>(null);

    useEffect(() => {
      if (!resolvedLang || !normalizedCode) {
        setLines(null);
        return;
      }

      const cached = getCachedHighlightedCode(normalizedCode, resolvedLang);
      if (cached) {
        setLines(cached);
        return;
      }

      let cancelled = false;
      void highlightCode(normalizedCode, resolvedLang).then((result) => {
        if (!cancelled && result) {
          setLines(result);
        }
      });

      return () => {
        cancelled = true;
      };
    }, [normalizedCode, resolvedLang]);

    useEffect(
      () => () => {
        if (copiedTimerRef.current !== null) {
          window.clearTimeout(copiedTimerRef.current);
        }
      },
      [],
    );

    const handleCopy = async () => {
      try {
        await copyToClipboard(normalizedCode);
        setCopied(true);
        if (copiedTimerRef.current !== null) {
          window.clearTimeout(copiedTimerRef.current);
        }
        copiedTimerRef.current = window.setTimeout(() => {
          setCopied(false);
          copiedTimerRef.current = null;
        }, 1600);
      } catch {
        // ignore clipboard denial
      }
    };

    const textSizing = compact
      ? "text-[11.5px] leading-5"
      : "text-xs leading-6";

    return (
      <div
        className={`relative group/code rounded-xl bg-neutral-100 dark:bg-[#181818] border border-neutral-200/70 dark:border-neutral-800/80 max-w-full ${className}`.trim()}
      >
        {normalizedCode.length > 0 && (
          <button
            type="button"
            onClick={() => void handleCopy()}
            title={copied ? "Copied" : displayLang ? `Copy ${displayLang}` : "Copy code"}
            aria-label={copied ? "Copied code" : "Copy code"}
            className={`absolute top-2 right-2 z-10 p-1.5 rounded-lg bg-neutral-100/90 dark:bg-[#181818]/90 backdrop-blur-xs border border-neutral-200/80 dark:border-neutral-700/80 text-neutral-500 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white transition-opacity cursor-pointer ${
              copied
                ? "opacity-100"
                : "opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100"
            }`}
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        )}
        <pre
          dir="ltr"
          className={`p-3 font-mono ${textSizing} overflow-x-auto max-w-full text-neutral-800 dark:text-neutral-200 text-left`}
        >
          <code className={`block font-mono ${textSizing} text-inherit`}>
            {lines
              ? lines.map((line, lineIdx) => (
                  <Fragment key={lineIdx}>
                    {lineIdx > 0 ? "\n" : null}
                    {line.map((tok, tokIdx) => (
                      <span
                        key={tokIdx}
                        className={`shiki-token${tok.italic ? " italic" : ""}${tok.bold ? " font-semibold" : ""}${tok.underline ? " underline" : ""}`}
                        style={
                          tok.light || tok.dark
                            ? ({
                                "--shiki-light": tok.light,
                                "--shiki-dark": tok.dark,
                              } as CSSProperties)
                            : undefined
                        }
                      >
                        {tok.content}
                      </span>
                    ))}
                  </Fragment>
                ))
              : normalizedCode}
          </code>
        </pre>
      </div>
    );
  },
);

CodeBlock.displayName = "CodeBlock";
