# declare

An open-source **declarative project control plane** for running your own AI agents across long-horizon projects.

Try it free at **[declare.uriv.me](https://declare.uriv.me)** (1 active project free, $5/mo Pro) or self-host unlimited projects on Cloudflare Workers. Read the background essay: [Declarative companies](https://uriv.me/blog/declarative-company).

Each project is a single version-controlled Markdown document of **Goals**, **Constraints**, and **Strategy** — with contextual live metric widgets (`@uri/safescript` + encrypted Vault), Mermaid diagrams, plain-English issues with colorful `proposedDocEdit` diffs & quick-reply actions, cooperative TTL locks, hosted webhooks, and a live SSE wake stream.

**Bring your own agent & subscription** (Google Antigravity `agy`, Claude Code `claude`, Codex `codex`, Gemini CLI `gemini`, OpenCode `opencode`, or [T3 Code](https://github.com/pingdotgg/t3code) `t3`) — no built-in LLM lock-in or token markups.

---

## How it works

1. **You declare Goals & Constraints** in a clean, multi-page Markdown document.
2. **Your own agent watches the project** using the `dcl` CLI (`dcl watch` auto-detects `agy`, `claude`, `codex`, `gemini`, `opencode`, or `t3` and keeps 1 persistent thread per project) and the bundled [declare skill](skills/declare/SKILL.md).
3. **Every event flows into the same project thread** — doc edits, issue replies, quick-reply clicks, hosted external webhooks (`/hooks/:token`), and recurring schedules.
4. **One active agent per project, server-owned subscriptions:** Event cursors, hosted webhooks, and schedules are stored in `declare`. Only one watcher may attach to a project at a time (`--takeover` hands off cleanly to a new machine), and the agent coordinates parallel subagents via cooperative TTL locks (`dcl lock ...`).
5. **Vault + `@uri/safescript`** runs live read-only metric graphs (PostHog, Stripe, GitHub, etc.) and webhook filters at the edge — even when your computer is asleep.

---

## Quick Start (Connect Your Agent)

Install the `dcl` CLI & skill (installs [Bun](https://bun.sh) automatically if needed) and connect to **[declare.uriv.me](https://declare.uriv.me)** (or replace `https://declare.uriv.me` with your own Worker URL if self-hosting):

```bash
# 1. Install the dcl CLI and declare agent skill
# macOS / Linux:
curl -fsSL https://declare.uriv.me/install.sh | sh
# Windows (PowerShell):
irm https://declare.uriv.me/install.ps1 | iex

# 2. Create a token in the UI ("Connect agent") and save credentials
dcl login --url https://declare.uriv.me --token dcl_...

# 3. Watch all your active projects (auto-detects agy, claude, codex, gemini, opencode, or t3)
dcl watch
```

Pass `--project <id>` to watch a single project, `--harness <name>` to pick a specific CLI when several are installed, `--cmd "<your command>"` for a custom runner, or `--takeover` to transfer the active watcher lease from another machine.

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
