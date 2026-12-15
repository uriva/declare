# declare — Agent Instructions

`declare` is an open-source declarative project control plane: each project is a single version-controlled Markdown document of **Constraints**, **Goals**, and **Strategy** operated by your own AI coding agent & subscription via the `declare` CLI and [skills/declare/SKILL.md](skills/declare/SKILL.md).

## UI Principles: Minimality & Clarity

1. **Every element must earn its space.** Before adding any badge, counter, banner, modal section, or toolbar item, ask whether a user actually needs it to take the next action. If not, leave it out.
2. **No noise or cryptic telemetry:**
   - Never add persistent status/activity stripes at the top of the workspace. Live agent activity belongs in the `Log` tab and the quiet wide-screen (`xl:`) `DocumentSideLog`.
   - Never display internal jargon or redundant counts already shown on tabs.
   - Keep modals single-purpose: New Project takes only a name; Connect Agent manages CLI tokens, the `declare watch` snippet, and active locks; Delete Project permanently deletes the project after exact-name confirmation.
3. **Clarity over cleverness:**
   - Use plain, self-explanatory labels: show `assignee: <handle>` (or `assignee: <agent> in X hours / days` on scheduled follow-ups), shorten human emails to username only, and attribute agent actions to whatever display name the agent chose (`--as` / `X-Declare-Agent`, e.g. `Claire · Antigravity (ZenBook)`).
   - Clicking an issue pill (`#N`) on the main document navigates directly to `/projects/<slug>/issues/<N>`.
   - Dynamic issue tags & colors (`tagLabel`, `tagColor`) and contextual quick-reply `actions` buttons (`label` IS the exact comment posted verbatim).
   - Optimistic concurrency (`baseVersion`) with automatic 3-way line merge on document edits.
   - Live Metric Widgets & Diagrams inside Markdown (`widget` and `mermaid`): monochrome SVG line/bar/funnel/progress metric cards executed server-side via `@uri/safescript` with encrypted project Vault secrets (`pq1:` HKDF-SHA-256 + AES-256-GCM), strict host allowlists, secret scrubbing, and 10m D1 caching (`widget_cache`).
   - Hosted external webhooks (`/hooks/:token`) using Vault + `@uri/safescript` filters, recurring D1 schedules, cooperative TTL locks (`project_locks`), and a unified SSE wake stream (`wake_events`) consumed by `declare watch` (single-threaded per project via `t3` or custom `--cmd`).
   - Cheap infra-only managed pricing (Free = 1 project, Pro = $5/mo unlimited projects & collaborators); automatically unlimited when self-hosted (`STRIPE_SECRET_KEY` unset).

## Architecture & Workflow

- **Stack:** Cloudflare Workers + D1 (`declare-db`), Vite + React + Tailwind frontend (`src/`), Hono Worker backend (`worker/`), TypeScript CLI (`cli/declare.ts`), Agent Skill (`skills/declare/SKILL.md`), Vitest tests (`tests/`).
- **Verify locally before pushing:** `bun run typecheck && bun run test && bun run build`
- **Auto-deploy on `main`:** `.github/workflows/deploy.yml` runs typecheck, tests, remote D1 migrations (`migrations/`), and Cloudflare Worker deploy.

## Continuous Simplification

- Actively simplify as you go: delete dead code, collapse duplicated logic, flatten nesting, and fix root mechanisms rather than stacking patches.
