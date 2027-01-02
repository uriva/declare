# declare

An open-source **declarative project control plane** for running your own AI coding agents across long-horizon projects.

[![declare overview](public/og.png)](https://declare.uriv.me)

Try it free at **[declare.uriv.me](https://declare.uriv.me)** (1 active project free, $5/mo Pro), watch the [1:42 walkthrough](https://declare.uriv.me/#demo), or self-host unlimited projects on Cloudflare Workers. Background essay: [Why I stopped managing agent chat threads](https://declare.uriv.me/blog) ([original post](https://uriv.me/blog/declarative-company)).

Each project is a single version-controlled Markdown wiki of **Goals**, **Constraints**, and **Strategy** — with live metric widgets (`@uri/safescript` + encrypted Vault), Mermaid diagrams, plain-English issues with `proposedDocEdit` diffs & quick-reply actions, cooperative TTL locks, hosted webhooks, and a live SSE wake stream.

**Bring your own agent & subscription** — Claude Code (`claude`), Codex (`codex`), Gemini CLI (`gemini`), OpenCode (`opencode`), Google Antigravity (`agy`), or [T3 Code](https://github.com/pingdotgg/t3code) (`t3`) — with no LLM lock-in or token markups.

---

## How it works

1. **You declare Goals & Constraints** in a clean, multi-page Markdown wiki.
2. **Your agent watches your projects** via `dcl watch` and the bundled [declare skill](skills/declare/SKILL.md). Each run opens an interactive terminal picker for harness (`claude`, `codex`, `gemini`, `opencode`, `agy`, or `t3`), model, and which active projects to watch, keeping 1 persistent thread per project.
3. **Every event flows into the same project thread** — doc edits, issue replies, quick-reply clicks, hosted external webhooks (`/hooks/:token`), and recurring schedules.
4. **One active orchestrator per project, server-owned subscriptions:** Event cursors, hosted webhooks, and schedules live in `declare`. Only project admins can attach an orchestrator (`--takeover` transfers the active watcher lease cleanly to a new machine), and agents coordinate parallel subagents with cooperative TTL locks (`dcl lock ...`).
5. **Vault + `@uri/safescript`** runs live read-only metric graphs (PostHog, Stripe, GitHub, etc.) and webhook filters at the edge — even when your laptop is asleep.

---

## Quick Start (Connect Your Agent)

Install the `dcl` CLI & skill (auto-installs [Bun](https://bun.sh) if needed and detects installed agent CLIs even outside `PATH`) and connect to **[declare.uriv.me](https://declare.uriv.me)** (or replace the URL with your own Worker when self-hosting):

```bash
# 1. Install the dcl CLI and declare agent skill
# macOS / Linux:
curl -fsSL https://declare.uriv.me/install.sh | sh && export PATH="$HOME/.local/bin:$PATH"
# Windows (PowerShell):
irm https://declare.uriv.me/install.ps1 | iex

# 2. Sign in at https://declare.uriv.me/#sign-in and open "Members" in the UI to create an agent token
dcl login --url https://declare.uriv.me --token dcl_...

# 3. Launch the interactive picker (choose harness, model, and projects to watch)
dcl watch
```

For scripts or non-interactive runs, pass explicit flags:

```bash
# Watch all active projects with Claude Code and a specific model
dcl watch --harness claude --model opus --all

# Watch selected projects (by id, slug, or name) with effort tuning
dcl watch --harness agy --model gemini-4-neon-high --effort high --projects my-app,api
```

Common `dcl watch` flags:

- `--harness auto|claude|codex|gemini|opencode|agy|t3` — pick a specific agent CLI (or `--cmd "<command>"` for a custom runner)
- `--model <model>` — override the harness's default model
- `--effort <level>` — pass reasoning effort when supported by the harness
- `--all` / `--projects <p1,p2>` / `--project <id>` — watch all active admin projects, a comma-separated list, or a single project
- `--concurrency <N>` — cap parallel project turns (auto-sized from `1–8` based on host RAM and CPUs; human wakes jump ahead of background schedules/webhooks)
- `--max-turn-ram <size|0>` — per-turn cgroup RAM cap on Linux via `systemd-run --user --scope` (auto-sized to ~25% of host RAM, `MemorySwapMax=0`, pass `0` or `off` to disable) so one runaway subprocess can never OOM-freeze the host
- `--stall-timeout <min>` / `--turn-timeout <min>` — auto-kill and requeue wedged streaming turns after silent minutes (default `15`, `0` to disable) or cap total turn runtime
- `--no-status` — disable the pinned interactive TTY status footer (non-TTY runs emit 30s status heartbeats automatically)
- `--takeover` — transfer the active watcher lease from another machine

In an interactive terminal, use `+`/`-` to adjust concurrency live, `p` to pause/resume draining queued turns, `k` to cancel a stuck turn, and `s` for a status snapshot.

---

## Self-Hosting (Cloudflare Workers + D1)

Self-hosted instances are **100% free and unlimited** (billing is automatically disabled when `STRIPE_SECRET_KEY` is unset).

```bash
bun install
cp wrangler.example.jsonc wrangler.jsonc   # fill in your D1 database_id
cp .dev.vars.example .dev.vars             # set AUTH_SECRET, TOOL_SECRET, VAULT_ENCRYPTION_KEY

# Create D1 database & apply migrations
bunx wrangler d1 create declare-db
bun run db:migrate:local

# Run locally
bun run dev:worker   # Worker API on http://localhost:8787
bun run dev          # Vite frontend

# Deploy to Cloudflare
bun run db:migrate:remote
bun run deploy
```

Generate a local magic sign-in link without configuring email:

```bash
AUTH_SECRET=... EMAIL=you@example.com BASE_URL=http://localhost:8787 bun run magic-link
```

---

## Managed Hosting

Want managed Cloudflare storage, SSE event streaming, hosted webhooks, and live Safescript widgets without deploying your own Worker? Use **[declare.uriv.me](https://declare.uriv.me)**:

- **Free ($0/mo):** 1 active project, bring your own agent & subscription, live widgets & hosted webhooks.
- **Pro ($5/mo):** Unlimited active projects & team collaborators.

---

## Development

```bash
bun run typecheck
bun run test
bun run build
```

## License

[MIT](LICENSE)
