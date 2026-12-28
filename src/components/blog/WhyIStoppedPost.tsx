export const WhyIStoppedPost = () => (
  <div className="space-y-6 text-[1.03125rem] leading-[1.78] text-neutral-800 dark:text-neutral-200">
    <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-2">
      What broke in chat threads
    </h2>

    <p>
      At first I just used chat threads in OpenCode, with no automation.
      Something happened, so I triggered the agent myself. A GitHub pipeline
      failed, I opened a thread and told the AI to fix it. Or an automatic alert
      created an issue, and I managed the whole &ldquo;fix it&rdquo; lifecycle
      by hand (&ldquo;still not fixed, red again...&rdquo;).
    </p>

    <p>
      Then OpenCode shipped automations, so I started using those too: a loop
      that keeps GitHub green, a marketing loop, that kind of thing. What
      actually happened in practice was coming back after 12 hours to a long
      thread I had to scroll through just to see what happened, and asking the
      model to summarize it every single time.
    </p>

    <p>
      When an agent stopped to ask me something, it was also rarely clear
      whether it kept working in the background or was blocked waiting on my
      reply. Messages came in constantly. My sidebar turned into a flat list of
      threads, some running automations, some waiting on me, some already
      resolved and moving on, with no clear way to tell which ones actually
      needed my attention.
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
      , an issue-based system with a living wiki and an orchestration agent that
      reconciles desired state with issues, wakes itself up on events, and
      manages its own threads, gave me two concrete advantages.
    </p>

    <ol className="space-y-4 list-decimal pl-5 marker:text-neutral-400 dark:marker:text-neutral-500">
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          Cheaper context switching.
        </strong>{" "}
        In chat threads, the LLM assumes you already hold the context in your
        head. In issues, it is much easier to make the default behavior condense
        the full context into a single message. You drop into a project cold,
        read one issue, and know where things stand.
      </li>
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          No more thread lifecycle management.
        </strong>{" "}
        Instead of deciding when to create, fork, archive, or delete a thread,
        you declare rules, goals, and constraints. Agent threads emerge
        automatically as a consequence of reconciling that state. The lifecycle
        of threads is no longer your job.
      </li>
    </ol>

    <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
      Flipping the initiative
    </h2>

    <p>
      Now I have many projects running at once, and I come back only to
      decisions I need to make or important updates I need to acknowledge. The
      initiative moved from me to the agent.
    </p>

    <p>
      That is the whole shift: making the agent the proactive side, and turning
      the human into the resource.
    </p>

    <p>
      When I have new ideas, I throw them in as plain text. That triggers edits
      to the wiki, new issues, and agent threads to deal with them. When I want
      to deep dive or pair program on something, I do that outside this system
      as a one-off, while ongoing maintenance and supervision of broken rules
      and desired state stay handled for me.
    </p>

    <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
      What is still unsolved
    </h2>

    <p>
      Two hard problems are still open from here: how to determine the right
      effort level per project, and how to get genuine ingenuity, invention, and
      lateral thinking out of the system.
    </p>
  </div>
);
