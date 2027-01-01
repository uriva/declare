import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BlogView } from "../src/components/BlogView";
import { HowItWorksView } from "../src/components/HowItWorksView";
import { LoginView } from "../src/components/LoginView";
import type { SignInPlanIntent } from "../src/lib/urls";

interface AnchorElement {
  href: string | undefined;
  text: string;
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}

const extractText = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (!node) return "";
  if (Array.isArray(node)) {
    return node.map(extractText).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
};

const collectAnchors = (node: ReactNode, out: AnchorElement[] = []): AnchorElement[] => {
  if (!node) return out;
  Children.forEach(node, (child) => {
    if (!isValidElement<{ href?: string; onClick?: AnchorElement["onClick"]; children?: ReactNode }>(child)) {
      return;
    }
    if (child.type === "a") {
      out.push({
        href: child.props.href,
        text: extractText(child.props.children).replace(/\s+/g, " ").trim(),
        onClick: child.props.onClick,
      });
    }
    if (child.props.children) {
      collectAnchors(child.props.children, out);
    }
  });
  return out;
};

const makeClickEvent = (overrides: Partial<React.MouseEvent<HTMLAnchorElement>> = {}) => {
  const preventDefault = vi.fn();
  const event = {
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault,
    ...overrides,
  } as unknown as React.MouseEvent<HTMLAnchorElement>;
  return { event, preventDefault };
};

describe("HowItWorksView signed-out conversion CTAs", () => {
  it("routes signed-out sign-in and pricing CTAs to /#sign-in (and Pro intent) while keeping brand logo on /", () => {
    const onBack = vi.fn();
    const onSignIn = vi.fn<(plan?: SignInPlanIntent) => void>();
    const onOpenBlog = vi.fn();

    const tree = HowItWorksView({
      isAuthed: false,
      theme: "light",
      onToggleTheme: () => {},
      onOpenBlog,
      onBack,
      onSignIn,
    }) as ReactElement;

    const anchors = collectAnchors(tree);
    const byText = (label: string) => anchors.filter((a) => a.text === label);

    // Brand logo keeps standard back-to-home navigation
    const brandLinks = byText("declare");
    expect(brandLinks).toHaveLength(1);
    expect(brandLinks[0].href).toBe("/");
    const brandClick = makeClickEvent();
    brandLinks[0].onClick?.(brandClick.event);
    expect(brandClick.preventDefault).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onSignIn).not.toHaveBeenCalled();

    // New primary CTA near top of /how-it-works jumps straight to /#sign-in
    const startFreeLinks = byText("Start free with email");
    expect(startFreeLinks).toHaveLength(1);
    expect(startFreeLinks[0].href).toBe("/#sign-in");
    const startClick = makeClickEvent();
    startFreeLinks[0].onClick?.(startClick.event);
    expect(startClick.preventDefault).toHaveBeenCalledTimes(1);
    expect(onSignIn).toHaveBeenLastCalledWith("free");

    // Header + bottom Sign in CTAs jump to /#sign-in
    const signInLinks = byText("Sign in");
    expect(signInLinks).toHaveLength(2);
    for (const link of signInLinks) {
      expect(link.href).toBe("/#sign-in");
      const click = makeClickEvent();
      link.onClick?.(click.event);
      expect(click.preventDefault).toHaveBeenCalledTimes(1);
      expect(onSignIn).toHaveBeenLastCalledWith("free");
    }

    // Pricing: Continue free -> /#sign-in, Get Pro -> /?plan=pro#sign-in
    const continueFreeLinks = byText("Continue free");
    expect(continueFreeLinks).toHaveLength(1);
    expect(continueFreeLinks[0].href).toBe("/#sign-in");
    const freeClick = makeClickEvent();
    continueFreeLinks[0].onClick?.(freeClick.event);
    expect(onSignIn).toHaveBeenLastCalledWith("free");

    const getProLinks = byText("Get Pro");
    expect(getProLinks).toHaveLength(1);
    expect(getProLinks[0].href).toBe("/?plan=pro#sign-in");
    const proClick = makeClickEvent();
    getProLinks[0].onClick?.(proClick.event);
    expect(proClick.preventDefault).toHaveBeenCalledTimes(1);
    expect(onSignIn).toHaveBeenLastCalledWith("pro");

    // Modifier clicks let the browser open the href natively without intercepting
    const modClick = makeClickEvent({ metaKey: true });
    const prevCalls = onSignIn.mock.calls.length;
    getProLinks[0].onClick?.(modClick.event);
    expect(modClick.preventDefault).not.toHaveBeenCalled();
    expect(onSignIn).toHaveBeenCalledTimes(prevCalls);
  });

  it("keeps signed-in workspace navigation untouched and hides the signed-out top CTA", () => {
    const onBack = vi.fn();
    const onSignIn = vi.fn();

    const html = renderToStaticMarkup(
      <HowItWorksView
        isAuthed
        theme="light"
        onToggleTheme={() => {}}
        onOpenBlog={() => {}}
        onBack={onBack}
        onSignIn={onSignIn}
      />,
    );

    expect(html).not.toContain("Start free with email");
    expect(html).not.toContain("#sign-in");
    expect(html).toContain("Workspace");
    expect(html).toContain("Manage in workspace");
    expect(html).toContain("Back to workspace");

    const tree = HowItWorksView({
      isAuthed: true,
      theme: "light",
      onToggleTheme: () => {},
      onOpenBlog: () => {},
      onBack,
      onSignIn,
    }) as ReactElement;

    const anchors = collectAnchors(tree);
    for (const label of ["Workspace", "Manage in workspace", "Back to workspace"]) {
      const matches = anchors.filter((a) => a.text === label);
      expect(matches.length).toBeGreaterThanOrEqual(1);
      for (const link of matches) {
        expect(link.href).toBe("/");
        const click = makeClickEvent();
        link.onClick?.(click.event);
      }
    }
      expect(onBack).toHaveBeenCalledTimes(4);
    expect(onSignIn).not.toHaveBeenCalled();
  });

  it("renders a mobile-visible GitHub icon link in the HowItWorksView header", () => {
    const html = renderToStaticMarkup(
      <HowItWorksView
        isAuthed={false}
        theme="light"
        onToggleTheme={() => {}}
        onOpenBlog={() => {}}
        onBack={() => {}}
        onSignIn={() => {}}
      />,
    );

    const githubLinkMatch = html.match(
      /<a[^>]*href="https:\/\/github\.com\/uriva\/declare"[^>]*aria-label="Open source on GitHub"[^>]*>([\s\S]*?)<\/a>/,
    );
    expect(githubLinkMatch).not.toBeNull();
    expect(githubLinkMatch?.[0]).not.toContain("hidden sm:inline-flex");
    expect(githubLinkMatch?.[0]).toContain("inline-flex");
    expect(githubLinkMatch?.[1]).toContain('class="hidden sm:inline">Open source</span>');
  });
});

describe("BlogView signed-out conversion CTAs", () => {
  it.each([
    { label: "/blog index", slug: null },
    {
      label: "/blog/:slug outliving article",
      slug: "what-should-outlive-your-ai-harness",
    },
    {
      label: "/blog/:slug article",
      slug: "from-26-agent-chats-to-declarative-control",
    },
  ])(
    "routes signed-out Sign in and Start free with email CTAs on $label to /#sign-in while keeping brand logo on /",
    ({ slug }) => {
      const onBack = vi.fn();
      const onSignIn = vi.fn<(plan?: SignInPlanIntent) => void>();
      const onOpenHowItWorks = vi.fn();
      const onSelectPost = vi.fn();

      const tree = BlogView({
        slug,
        isAuthed: false,
        theme: "light",
        onToggleTheme: () => {},
        onOpenHowItWorks,
        onSelectPost,
        onBack,
        onSignIn,
      }) as ReactElement;

      const anchors = collectAnchors(tree);
      const byText = (text: string) => anchors.filter((a) => a.text === text);

      // Brand logo keeps standard back-to-home navigation
      const brandLinks = byText("declare");
      expect(brandLinks).toHaveLength(1);
      expect(brandLinks[0].href).toBe("/");
      const brandClick = makeClickEvent();
      brandLinks[0].onClick?.(brandClick.event);
      expect(brandClick.preventDefault).toHaveBeenCalledTimes(1);
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(onSignIn).not.toHaveBeenCalled();

      // Header Sign in CTA jumps to /#sign-in
      const signInLinks = byText("Sign in");
      expect(signInLinks).toHaveLength(1);
      expect(signInLinks[0].href).toBe("/#sign-in");
      const signInClick = makeClickEvent();
      signInLinks[0].onClick?.(signInClick.event);
      expect(signInClick.preventDefault).toHaveBeenCalledTimes(1);
      expect(onSignIn).toHaveBeenLastCalledWith("free");

      // Bottom Start free with email CTA jumps to /#sign-in
      const startFreeLinks = byText("Start free with email");
      expect(startFreeLinks).toHaveLength(1);
      expect(startFreeLinks[0].href).toBe("/#sign-in");
      const startClick = makeClickEvent();
      startFreeLinks[0].onClick?.(startClick.event);
      expect(startClick.preventDefault).toHaveBeenCalledTimes(1);
      expect(onSignIn).toHaveBeenLastCalledWith("free");

      // Modifier clicks let the browser follow href natively without intercepting
      const modClick = makeClickEvent({ ctrlKey: true });
      const prevCalls = onSignIn.mock.calls.length;
      startFreeLinks[0].onClick?.(modClick.event);
      expect(modClick.preventDefault).not.toHaveBeenCalled();
      expect(onSignIn).toHaveBeenCalledTimes(prevCalls);
    },
  );

  it("keeps signed-in workspace navigation on / without #sign-in links", () => {
    const onBack = vi.fn();
    const onSignIn = vi.fn();

    const html = renderToStaticMarkup(
      <BlogView
        slug="why-i-stopped-managing-agent-chat-threads"
        isAuthed
        theme="light"
        onToggleTheme={() => {}}
        onOpenHowItWorks={() => {}}
        onSelectPost={() => {}}
        onBack={onBack}
        onSignIn={onSignIn}
      />,
    );

    expect(html).not.toContain("#sign-in");
    expect(html).toContain("Workspace");
    expect(html).toContain("Back to workspace");

    const tree = BlogView({
      slug: "why-i-stopped-managing-agent-chat-threads",
      isAuthed: true,
      theme: "light",
      onToggleTheme: () => {},
      onOpenHowItWorks: () => {},
      onSelectPost: () => {},
      onBack,
      onSignIn,
    }) as ReactElement;

    const anchors = collectAnchors(tree);
    for (const label of ["Workspace", "Back to workspace"]) {
      const matches = anchors.filter((a) => a.text === label);
      expect(matches).toHaveLength(1);
      expect(matches[0].href).toBe("/");
      const click = makeClickEvent();
      matches[0].onClick?.(click.event);
      expect(click.preventDefault).toHaveBeenCalledTimes(1);
    }
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(onSignIn).not.toHaveBeenCalled();
  });
});

describe("LoginView Pro sign-in note", () => {
  it("omits the Pro note by default and renders it when Pro plan intent is active", () => {
    const defaultHtml = renderToStaticMarkup(
      <LoginView
        onOpenBlog={() => {}}
        onOpenHowItWorks={() => {}}
        onAuthenticated={() => {}}
      />,
    );

    expect(defaultHtml).toContain('id="sign-in"');
    expect(defaultHtml).toContain("Continue free with email");
    expect(defaultHtml).toContain("Get started with Pro");
    expect(defaultHtml).not.toContain('data-signin-plan-note="pro"');

    const proHtml = renderToStaticMarkup(
      <LoginView
        initialPlanIntent="pro"
        onOpenBlog={() => {}}
        onOpenHowItWorks={() => {}}
        onAuthenticated={() => {}}
      />,
    );

    expect(proHtml).toContain('data-signin-plan-note="pro"');
    expect(proHtml).toContain("Pro ($5/mo)");
    expect(proHtml).toContain("upgrade to Pro");
    expect(proHtml).toContain("Continue with email");
  });

  it("reads ?plan=pro#sign-in from window.location when rendered without explicit prop", () => {
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          origin: "https://declare.example.com",
          pathname: "/",
          search: "?plan=pro",
          hash: "#sign-in",
        },
      },
    });
    try {
      const html = renderToStaticMarkup(
        <LoginView
          onOpenBlog={() => {}}
          onOpenHowItWorks={() => {}}
          onAuthenticated={() => {}}
        />,
      );
      expect(html).toContain('data-signin-plan-note="pro"');
      expect(html).toContain("Pro ($5/mo)");
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: originalWindow,
      });
    }
  });
});
