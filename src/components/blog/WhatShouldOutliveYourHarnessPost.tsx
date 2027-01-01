import { Play } from "lucide-react";
import { useRef, useState } from "react";

interface WhatShouldOutliveYourHarnessPostProps {
  theme: "light" | "dark";
}

export const WhatShouldOutliveYourHarnessPost = ({
  theme,
}: WhatShouldOutliveYourHarnessPostProps) => {
  const [videoStarted, setVideoStarted] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const explainerVideoSrc =
    theme === "dark"
      ? "/declare-outliving-harnesses-explainer.mp4?v=1"
      : "/declare-outliving-harnesses-explainer-light.mp4?v=1";
  const explainerPosterSrc =
    theme === "dark"
      ? "/declare-outliving-harnesses-explainer-poster.jpg?v=1"
      : "/declare-outliving-harnesses-explainer-light-poster.jpg?v=1";

  const startExplainerVideo = () => {
    setVideoStarted(true);
    videoRef.current?.play().catch(() => {});
  };

  return (
    <div className="space-y-6 text-[1.03125rem] leading-[1.78] text-neutral-800 dark:text-neutral-200">
      <figure className="space-y-2 pb-2">
        <div className="relative aspect-video rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-[#f6f5f1] dark:bg-[#0a0a0c] shadow-sm">
          <video
            key={theme}
            ref={videoRef}
            src={explainerVideoSrc}
            poster={explainerPosterSrc}
            controls={videoStarted}
            playsInline
            preload="metadata"
            onPlay={() => setVideoStarted(true)}
            className="w-full h-full object-cover block"
          />
          {!videoStarted && (
            <button
              type="button"
              onClick={startExplainerVideo}
              aria-label="Play explainer video"
              className="group absolute inset-0 flex items-center justify-center bg-black/15 dark:bg-black/25 hover:bg-black/25 dark:hover:bg-black/35 transition-colors cursor-pointer"
            >
              <span className="w-16 h-16 rounded-full bg-white/95 text-[#0a0a0c] shadow-lg flex items-center justify-center group-hover:scale-105 transition-transform">
                <Play className="w-6 h-6 ml-0.5 fill-current" />
              </span>
            </button>
          )}
        </div>
        <figcaption className="flex items-center justify-between text-xs font-mono text-neutral-400 dark:text-neutral-500">
          <span>Explainer video</span>
          <span className="tabular-nums">1:32</span>
        </figcaption>
      </figure>

      <p>
        Every few months a better coding harness or model drops. You switch from
        Claude Code to Codex to Antigravity, or you try a hosted agent from
        another service for ads or WhatsApp. And every single time, half of your
        project setup gets stranded in the old tool.
      </p>

      <p>
        API keys sit in local{" "}
        <code className="font-mono text-[0.9em]">.env</code> files on one
        laptop. Decisions from last month live in a dead chat thread. Open tasks
        are half-remembered in a sidebar you stopped opening. So the new harness
        boots up cold, asking how it can help with a repo it knows nothing
        about.
      </p>

      <p>
        There is a natural temptation to let the harness hold everything:
        memory, secrets, instructions, schedules, and personality. That feels
        convenient for week one, until the harness stops being the best one on
        the market.
      </p>

      <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
        What actually belongs to the project
      </h2>

      <p>
        The harness is just the robot. The things around it belong to the
        project, and they should outlive whichever model or CLI you happen to
        run this month.
      </p>

      <p>
        In practice, four pieces of state keep getting recreated every time
        people switch tools:
      </p>

      <ol className="space-y-4 list-decimal pl-5 marker:text-neutral-400 dark:marker:text-neutral-500">
        <li className="pl-1">
          <strong className="font-semibold text-neutral-950 dark:text-white">
            Knowledge, goals, and constraints.
          </strong>{" "}
          The rules of the business, architecture notes, and what "good" looks
          like belong in one versioned markdown wiki, not scattered across
          harness-specific prompt files and closed chat histories.
        </li>
        <li className="pl-1">
          <strong className="font-semibold text-neutral-950 dark:text-white">
            Issues and event history.
          </strong>{" "}
          Open bugs, pending human decisions, scheduled wakeups, and receipts
          for finished work live in a shared queue. If one harness stops mid-week
          and another takes over, the open work is still right there.
        </li>
        <li className="pl-1">
          <strong className="font-semibold text-neutral-950 dark:text-white">
            Host-scoped secrets.
          </strong>{" "}
          Third-party API keys sit in one vault with explicit host rules and
          per-agent allowlists. Grant a Stripe key or Meta Ads token once, and
          no harness ever needs raw credentials pasted into a local config file
          again.
        </li>
        <li className="pl-1">
          <strong className="font-semibold text-neutral-950 dark:text-white">
            Agent identities.
          </strong>{" "}
          The project owns the seats: <code className="font-mono text-[0.9em]">@claire</code>,{" "}
          <code className="font-mono text-[0.9em]">@bob-marketing</code>,{" "}
          <code className="font-mono text-[0.9em]">@instinct</code>. Each seat
          keeps its own handle, chat thread, issue subscriptions, and secret
          boundaries.
        </li>
      </ol>

      <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
        Roles as clothes you put on the robot
      </h2>

      <p>
        The cleanest way to think about an agent identity in{" "}
        <span className="font-medium text-neutral-950 dark:text-white">
          declare
        </span>{" "}
        is as a role, like clothes you put on the robot.
      </p>

      <p>
        A role holds everything persistent: the handle people mention in issues,
        the private chat thread, the subscribed work, and which vault secrets it
        is allowed to touch. The harness itself is just the robot wearing those
        clothes today.
      </p>

      <p>
        When you run{" "}
        <code className="font-mono text-[0.9em]">dcl watch</code>, you pick
        which project role your local harness steps into. Every issue it opens,
        comment it leaves, or chat reply it sends stays attached to that role,
        while stamping metadata on which harness and model actually did the work
        (for example,{" "}
        <code className="font-mono text-[0.9em]">
          Claire · antigravity · gemini-4-neon-medium
        </code>
        ).
      </p>

      <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
        Swapping harnesses and mixing services
      </h2>

      <p>
        Once the project owns the state and the roles, two things get boring in
        the best way.
      </p>

      <p>
        First, replacing a harness takes one command. Unplug Antigravity, point
        Claude Code or Codex at the same{" "}
        <code className="font-mono text-[0.9em]">@claire</code> role, and it
        inherits the exact same living wiki, vault permissions, chat history,
        and open issue queue. Nothing gets migrated by hand.
      </p>

      <p>
        Second, not every role has to run on your laptop. You can keep{" "}
        <code className="font-mono text-[0.9em]">@claire</code> backed by a
        local coding CLI, while adding{" "}
        <code className="font-mono text-[0.9em]">@muse</code> from an external
        marketing agent service over MCP, or{" "}
        <code className="font-mono text-[0.9em]">@instinct</code> for WhatsApp.
        Each one gets a project-scoped key, talks to the same issue queue and
        knowledge base, and can be restricted to only the single vault secret
        its role needs.
      </p>

      <p>
        Models and harnesses will keep turning over faster than the software
        they work on. Put the knowledge, secrets, issues, and roles in one open
        place, and any robot can walk in, put on the clothes, and keep shipping.
      </p>
    </div>
  );
};
