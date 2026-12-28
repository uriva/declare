export const From26AgentChatsPost = () => (
  <div className="space-y-6 text-[1.03125rem] leading-[1.78] text-neutral-800 dark:text-neutral-200">
    <p>
      When a builder starts shipping with AI agents, the natural instinct is to
      hire an army. You spin up 26 specialized agents&mdash;one for frontend, one
      for backend, one for marketing, one for quality control, a central manager
      agent, and a separate supervisor model to watch over the rest. Each has
      its own chat thread, its own system prompt, and its own designated role.
    </p>

    <p>
      By week three, something uncomfortable becomes obvious:{" "}
      <strong className="font-semibold text-neutral-950 dark:text-white">
        you are no longer running a business; you are managing a poorly
        organized remote engineering department.
      </strong>
    </p>

    <p>
      Instead of the system running autonomously, you spend your day acting as
      human glue: checking whether tasks actually completed, restarting agents
      that stopped without reporting errors, preventing duplicate test runs, and
      copy-pasting context between GitHub, workflow automations, and chat
      sidebars.
    </p>

    <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
      The multi-agent chat trap
    </h2>

    <p>Why do multi-agent swarms break down under real-world operational load?</p>

    <ol className="space-y-4 list-decimal pl-5 marker:text-neutral-400 dark:marker:text-neutral-500">
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          Sidebar fatigue.
        </strong>{" "}
        Humans are not designed to supervise 26 distinct chat personas across
        separate windows. When agents run asynchronously in chat threads, it is
        nearly impossible to tell at a glance whether an agent is actively
        working in the background, waiting on an input, or silently deadlocked.
      </li>
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          The illusion of specialization.
        </strong>{" "}
        Unlike human employees who have narrow domain expertise, LLMs possess
        broad general knowledge. Forcing an AI into 26 rigid role silos with
        separate prompt files often creates friction, handoff loss, and
        redundant verification loops.
      </li>
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          Missing single source of truth.
        </strong>{" "}
        When technical decisions, business rules, task queues, and constraints
        are scattered across chat history, local machine directories, and
        disparate automation tools, no single component knows the true state of
        the project.
      </li>
    </ol>

    <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
      Moving to interfaces over roles
    </h2>

    <p>
      The solution is not to write stricter prompts for 26 chat agents. The
      solution is to shift from{" "}
      <strong className="font-semibold text-neutral-950 dark:text-white">
        role-based chat management
      </strong>{" "}
      to{" "}
      <strong className="font-semibold text-neutral-950 dark:text-white">
        interface-driven declarative control
      </strong>
      .
    </p>

    <p>
      In a declarative control plane (like{" "}
      <span className="font-medium text-neutral-950 dark:text-white">
        declare
      </span>
      ), you stop micromanaging agent conversations. You define three core
      primitives:
    </p>

    <ul className="space-y-3 list-disc pl-5 marker:text-neutral-400 dark:marker:text-neutral-500">
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          Constraints &amp; goals.
        </strong>{" "}
        Version-controlled rules and desired state stored in plain Markdown.
      </li>
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          Single source of truth.
        </strong>{" "}
        A unified workspace where code, issues, and metrics are fully
        transparent.
      </li>
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          Autonomous reconciliation.
        </strong>{" "}
        An orchestrator agent that spawns task-specific ephemeral sessions as
        needed, verifies execution against concrete metrics, and surfaces only
        genuine decisions or blockers to the human.
      </li>
    </ul>

    <p>
      Customer interactions (like messaging support or lead qualification) can
      stay with dedicated agents at the edges, while internal operations run
      without human babysitting.
    </p>

    <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-white pt-4">
      The transition path
    </h2>

    <p>
      Moving from a fragmented multi-agent setup to a unified control plane does
      not mean throwing away your existing prompts or codebase:
    </p>

    <ol className="space-y-4 list-decimal pl-5 marker:text-neutral-400 dark:marker:text-neutral-500">
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          Consolidate knowledge.
        </strong>{" "}
        Extract scattered guidelines and constraints into a clean, unified
        structure.
      </li>
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          Define boundaries.
        </strong>{" "}
        Separate customer-facing communication channels from internal
        orchestration.
      </li>
      <li className="pl-1">
        <strong className="font-semibold text-neutral-950 dark:text-white">
          Let the system own the lifecycle.
        </strong>{" "}
        Let ephemeral agents handle execution and verification, turning the
        human into the decision-maker rather than the dispatcher.
      </li>
    </ol>

    <p>
      The goal of AI automation is not more chats to monitor. It is fewer chats,
      deeper autonomy, and predictable results.
    </p>
  </div>
);
