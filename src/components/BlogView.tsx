import { ArrowLeft, ArrowUpRight, Moon, Sun } from "lucide-react";
import { HOW_IT_WORKS_PATH } from "../lib/urls";
import { AgentPromptBox } from "./AgentPromptBox";

interface BlogViewProps {
  isAuthed: boolean;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onOpenHowItWorks: () => void;
  onBack: () => void;
}

export const BlogView = ({
  isAuthed,
  theme,
  onToggleTheme,
  onOpenHowItWorks,
  onBack,
}: BlogViewProps) => {
  const handleBackClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      onBack();
    }
  };

  const handleHowItWorksClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      onOpenHowItWorks();
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#0a0a0a] dark:bg-[#0a0a0a] dark:text-neutral-100">
      <header className="sticky top-0 z-10 h-14 px-6 border-b border-neutral-100 dark:border-neutral-800/80 bg-white/90 dark:bg-[#0a0a0a]/90 backdrop-blur-sm">
        <div className="max-w-3xl mx-auto h-full flex items-center justify-between gap-4">
          <a
            href="/"
            onClick={handleBackClick}
            className="inline-flex items-center gap-2 text-sm text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-base font-semibold tracking-tight text-[#0a0a0a] dark:text-neutral-100">
              declare
            </span>
          </a>

          <div className="flex items-center gap-2 sm:gap-3">
            <a
              href={HOW_IT_WORKS_PATH}
              onClick={handleHowItWorksClick}
              className="hidden sm:inline-block text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors"
            >
              How it works
            </a>

            <a
              href="https://github.com/uriva/declare"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black hover:border-neutral-400 dark:hover:text-white dark:hover:border-neutral-600 transition-colors"
            >
              Open source
              <ArrowUpRight className="w-3 h-3" />
            </a>

            <button
              type="button"
              onClick={onToggleTheme}
              className="p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
              title={theme === "dark" ? "Light mode" : "Dark mode"}
            >
              {theme === "dark" ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            <a
              href="/"
              onClick={handleBackClick}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity"
            >
              {isAuthed ? "Workspace" : "Sign in"}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-6 py-14 sm:py-20">
        <article className="space-y-8">
          <header className="space-y-4 pb-6 border-b border-neutral-100 dark:border-neutral-800/80">
            <p className="text-xs font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
              Blog · 3 min read
            </p>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight leading-[1.15]">
              Why I stopped managing agent chat threads
            </h1>
            <p className="text-base text-neutral-500 dark:text-neutral-400 leading-relaxed">
              How running agents across 12 projects pushed me away from chat
              sidebars toward an issue-based control plane where the agent takes
              the initiative.
            </p>
          </header>

          <div className="space-y-6 text-[1.03125rem] leading-[1.78] text-neutral-800 dark:text-neutral-200">
            <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-2">
              What broke in chat threads
            </h2>

            <p>
              At first I just used chat threads in OpenCode, with no automation.
              Something happened, so I triggered the agent myself. A GitHub
              pipeline failed, I opened a thread and told the AI to fix it. Or
              an automatic alert created an issue, and I managed the whole
              &ldquo;fix it&rdquo; lifecycle by hand (&ldquo;still not fixed,
              red again...&rdquo;).
            </p>

            <p>
              Then OpenCode shipped automations, so I started using those too: a
              loop that keeps GitHub green, a marketing loop, that kind of
              thing. What actually happened in practice was coming back after 12
              hours to a long thread I had to scroll through just to see what
              happened, and asking the model to summarize it every single time.
            </p>

            <p>
              When an agent stopped to ask me something, it was also rarely
              clear whether it kept working in the background or was blocked
              waiting on my reply. Messages came in constantly. My sidebar
              turned into a flat list of threads, some running automations, some
              waiting on me, some already resolved and moving on, with no clear
              way to tell which ones actually needed my attention.
            </p>

            <p>Multiply that by 12 projects, and it becomes unbearable.</p>

            <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
              Moving to a living wiki and issues
            </h2>

            <p>
              Moving to{" "}
              <span className="font-medium text-neutral-950 dark:text-white">
                declare
              </span>
              , an issue-based system with a living wiki and an orchestration
              agent that reconciles desired state with issues, wakes itself up
              on events, and manages its own threads, gave me two concrete
              advantages.
            </p>

            <ol className="space-y-4 list-decimal pl-5 marker:text-neutral-400 dark:marker:text-neutral-500">
              <li className="pl-1">
                <strong className="font-semibold text-neutral-950 dark:text-white">
                  Cheaper context switching.
                </strong>{" "}
                In chat threads, the LLM assumes you already hold the context in
                your head. In issues, it is much easier to make the default
                behavior condense the full context into a single message. You
                drop into a project cold, read one issue, and know where things
                stand.
              </li>
              <li className="pl-1">
                <strong className="font-semibold text-neutral-950 dark:text-white">
                  No more thread lifecycle management.
                </strong>{" "}
                Instead of deciding when to create, fork, archive, or delete a
                thread, you declare rules, goals, and constraints. Agent threads
                emerge automatically as a consequence of reconciling that state.
                The lifecycle of threads is no longer your job.
              </li>
            </ol>

            <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
              Flipping the initiative
            </h2>

            <p>
              Now I have many projects running at once, and I come back only to
              decisions I need to make or important updates I need to
              acknowledge. The initiative moved from me to the agent.
            </p>

            <p>
              That is the whole shift: making the agent the proactive side, and
              turning the human into the resource.
            </p>

            <p>
              When I have new ideas, I throw them in as plain text. That triggers
              edits to the wiki, new issues, and agent threads to deal with
              them. When I want to deep dive or pair program on something, I do
              that outside this system as a one-off, while ongoing maintenance
              and supervision of broken rules and desired state stay handled for
              me.
            </p>

            <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
              What is still unsolved
            </h2>

            <p>
              Two hard problems are still open from here: how to determine the
              right effort level per project, and how to get genuine ingenuity,
              invention, and lateral thinking out of the system.
            </p>
          </div>

          <section className="pt-10 mt-10 border-t border-neutral-100 dark:border-neutral-800/80 space-y-6">
            <div className="space-y-1.5">
              <p className="text-xs font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                Try it on a project
              </p>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Bring Antigravity, Claude Code, Codex, Gemini, or OpenCode on
                your own subscription, or self-host under MIT.
              </p>
            </div>

            <AgentPromptBox />

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <a
                href={HOW_IT_WORKS_PATH}
                onClick={handleHowItWorksClick}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-700 hover:text-black dark:text-neutral-300 dark:hover:text-white transition-colors"
              >
                See how the wiki and issue queue work
                <ArrowUpRight className="w-4 h-4" />
              </a>
              <a
                href="/"
                onClick={handleBackClick}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity"
              >
                {isAuthed ? "Back to workspace" : "Start free with email"}
                <ArrowUpRight className="w-4 h-4" />
              </a>
            </div>
          </section>
        </article>
      </main>
    </div>
  );
};
