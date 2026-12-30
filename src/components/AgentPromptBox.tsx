import { useState } from "react";
import { ArrowUpRight, Check, Copy } from "lucide-react";

interface AgentPromptBoxProps {
  compact?: boolean;
}

const getOrigin = (): string => {
  if (typeof window === "undefined") return "https://declare.uriv.me";
  return window.location.origin;
};

export const AgentPromptBox = ({ compact = false }: AgentPromptBoxProps) => {
  const [copied, setCopied] = useState(false);
  const origin = getOrigin();
  const skillUrl = `${origin}/cli/SKILL.md`;
  const prompt = `Read ${skillUrl} and manage this project declaratively using a living project wiki (Goals, Constraints, Strategy) and issues.`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = prompt;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
      } finally {
        document.body.removeChild(textarea);
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className={`rounded-xl border border-neutral-200/90 dark:border-neutral-800 bg-white dark:bg-[#131316] ${
        compact ? "p-3.5 space-y-2.5" : "p-4 sm:p-5 space-y-3"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-mono uppercase tracking-[0.12em] text-neutral-500 dark:text-neutral-400">
          Agent quickstart prompt
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-mono border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#1b1b20] text-neutral-800 dark:text-neutral-200 hover:border-neutral-400 dark:hover:border-neutral-500 transition-colors cursor-pointer"
          aria-label="Copy prompt for your agent"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              Copied
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              Copy prompt
            </>
          )}
        </button>
      </div>

      <p className="font-mono text-xs leading-relaxed text-neutral-800 dark:text-neutral-200 break-words bg-neutral-50 dark:bg-[#0d0d10] border border-neutral-200/70 dark:border-neutral-800/80 rounded-lg px-3 py-2.5">
        {prompt}
      </p>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
        <a
          href="/cli/SKILL.md"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white transition-colors"
        >
          SKILL.md
          <ArrowUpRight className="w-3 h-3" />
        </a>
        <a
          href="/llms.txt"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white transition-colors"
        >
          llms.txt
          <ArrowUpRight className="w-3 h-3" />
        </a>
        <span className="text-neutral-500 dark:text-neutral-400">
          Claude Code · Codex · Gemini · OpenCode · Antigravity
        </span>
      </div>
    </div>
  );
};
