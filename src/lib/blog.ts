export interface BlogPostMeta {
  slug: string;
  title: string;
  description: string;
  readTime: string;
  datePublished: string;
}

export const BLOG_POSTS: readonly BlogPostMeta[] = [
  {
    slug: "what-should-outlive-your-ai-harness",
    title: "What should outlive your AI harness",
    description:
      "Harnesses and models keep changing. Keeping knowledge, secrets, issues, and agent roles in one place turns every harness into a replaceable robot.",
    readTime: "3 min read",
    datePublished: "2027-01-01",
  },
  {
    slug: "from-26-agent-chats-to-declarative-control",
    title: "Scaling from 26 agent chats to a declarative control plane",
    description:
      "How running dozens of specialized agents breaks down into sidebar fatigue, handoff loss, and human glue—and how moving to interfaces over roles fixes it.",
    readTime: "3 min read",
    datePublished: "2026-12-28",
  },
  {
    slug: "why-i-stopped-managing-agent-chat-threads",
    title: "Why I stopped managing agent chat threads",
    description:
      "How running agents across 12 projects pushed me away from chat sidebars toward an issue-based control plane where the agent takes the initiative.",
    readTime: "3 min read",
    datePublished: "2026-12-24",
  },
];

export const findBlogPostBySlug = (
  slug: string | null,
): BlogPostMeta | null => {
  if (!slug) return null;
  return BLOG_POSTS.find((post) => post.slug === slug) ?? null;
};
