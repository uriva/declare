import { ArrowLeft, ArrowUpRight, Moon, Sun } from "lucide-react";
import { BLOG_POSTS, findBlogPostBySlug } from "../lib/blog";
import {
  BLOG_PATH,
  buildBlogPostPath,
  HOW_IT_WORKS_PATH,
  SIGN_IN_PATH,
  type SignInPlanIntent,
} from "../lib/urls";
import { AgentPromptBox } from "./AgentPromptBox";
import { From26AgentChatsPost } from "./blog/From26AgentChatsPost";
import { WhatShouldOutliveYourHarnessPost } from "./blog/WhatShouldOutliveYourHarnessPost";
import { WhyIStoppedPost } from "./blog/WhyIStoppedPost";

interface BlogViewProps {
  slug: string | null;
  isAuthed: boolean;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onOpenHowItWorks: () => void;
  onSelectPost: (slug: string | null) => void;
  onBack: () => void;
  onSignIn?: (plan?: SignInPlanIntent) => void;
}

const renderPostBody = (slug: string, theme: "light" | "dark") => {
  switch (slug) {
    case "what-should-outlive-your-ai-harness":
      return <WhatShouldOutliveYourHarnessPost theme={theme} />;
    case "from-26-agent-chats-to-declarative-control":
      return <From26AgentChatsPost theme={theme} />;
    case "why-i-stopped-managing-agent-chat-threads":
      return <WhyIStoppedPost />;
    default:
      return null;
  }
};

export const BlogView = ({
  slug,
  isAuthed,
  theme,
  onToggleTheme,
  onOpenHowItWorks,
  onSelectPost,
  onBack,
  onSignIn,
}: BlogViewProps) => {
  const activePost = findBlogPostBySlug(slug);

  const handleBackClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      onBack();
    }
  };

  const handleSignInClick =
    (plan?: SignInPlanIntent) => (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (isAuthed) {
          onBack();
          return;
        }
        if (onSignIn) {
          onSignIn(plan);
        } else {
          onBack();
        }
      }
    };

  const handleHowItWorksClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      onOpenHowItWorks();
    }
  };

  const handlePostClick =
    (nextSlug: string | null) => (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        onSelectPost(nextSlug);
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
              href={isAuthed ? "/" : SIGN_IN_PATH}
              onClick={handleSignInClick("free")}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity"
            >
              {isAuthed ? "Workspace" : "Sign in"}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-6 py-14 sm:py-20">
        {slug === null ? (
          <div className="space-y-10">
            <header className="space-y-3 pb-6 border-b border-neutral-100 dark:border-neutral-800/80">
              <p className="text-xs font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                Blog
              </p>
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight leading-[1.15]">
                Essays on declarative agent control
              </h1>
            </header>

            <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
              {BLOG_POSTS.map((post) => (
                <a
                  key={post.slug}
                  href={buildBlogPostPath(post.slug)}
                  onClick={handlePostClick(post.slug)}
                  className="group block py-7 first:pt-2 space-y-2"
                >
                  <p className="text-xs font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                    {post.readTime}
                  </p>
                  <h2 className="text-xl font-semibold tracking-tight text-neutral-950 dark:text-white group-hover:underline underline-offset-4">
                    {post.title}
                  </h2>
                  <p className="text-sm sm:text-base text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    {post.description}
                  </p>
                </a>
              ))}
            </div>
          </div>
        ) : activePost ? (
          <article className="space-y-8">
            <a
              href={BLOG_PATH}
              onClick={handlePostClick(null)}
              className="inline-flex items-center gap-1.5 text-xs font-mono text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              All posts
            </a>

            <header className="space-y-4 pb-6 border-b border-neutral-100 dark:border-neutral-800/80">
              <p className="text-xs font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                Blog &middot; {activePost.readTime}
              </p>
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight leading-[1.15]">
                {activePost.title}
              </h1>
              <p className="text-base text-neutral-500 dark:text-neutral-400 leading-relaxed">
                {activePost.description}
              </p>
            </header>

            {renderPostBody(activePost.slug, theme)}
          </article>
        ) : (
          <div className="space-y-4 py-12">
            <h1 className="text-2xl font-semibold tracking-tight">
              Post not found
            </h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              This post does not exist or may have moved.
            </p>
            <a
              href={BLOG_PATH}
              onClick={handlePostClick(null)}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-800 hover:text-black dark:text-neutral-200 dark:hover:text-white transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to all posts
            </a>
          </div>
        )}

        <section className="pt-10 mt-10 border-t border-neutral-100 dark:border-neutral-800/80 space-y-6">
          <div className="space-y-1.5">
            <p className="text-xs font-mono uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
              Try it on a project
            </p>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Bring Antigravity, Claude Code, Codex, Gemini, or OpenCode on your
              own subscription, or self-host under MIT.
            </p>
          </div>

          <AgentPromptBox source="blog" />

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
              href={isAuthed ? "/" : SIGN_IN_PATH}
              onClick={handleSignInClick("free")}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity"
            >
              {isAuthed ? "Back to workspace" : "Start free with email"}
              <ArrowUpRight className="w-4 h-4" />
            </a>
          </div>
        </section>
      </main>
    </div>
  );
};
