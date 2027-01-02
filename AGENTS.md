# Airdust

Airdust is a fast, local-first macOS communication and calendar app, daemon, CLI, and MCP server that unifies Mail, Teams, Calendar, and future local desktop sources under one store and one account-scoped local access boundary.

## Required reading before editing

- Architecture & data model: `docs/ARCHITECTURE.md`
- Technology stack & versions: `docs/TECH_STACK.md`
- Enforced code style & structural budgets: `docs/STYLE_GUIDE.md`
- Visual system & interaction rules: `docs/DESIGN.md`
- Phased implementation plan: `docs/ROADMAP.md`

## Package roles and hard boundaries

- `packages/contracts`: Effect Schema wire contracts and RPC definitions only. No `node:*`, no `effect/Effect`, no `@airdust/*`.
- `packages/shared`: Runtime-pure helpers shared by daemon and clients. Explicit subpath exports in `package.json`; no barrel `index.ts`; no `node:*`.
- `packages/client-runtime`: Shared client connection, socket/WS transport, and state helpers reused across desktop and browser shells. Explicit subpath exports; no barrel `index.ts`; no `node:*`.
- `apps/daemon`: Headless local Node 26 + Effect daemon (`airdustd`). Owns `store.sqlite`, `ScopeGuard`, Keychain-MAC'd connections, `outbox`, `/local/call`, and one folder per app or subject in `modules/`. Start with the table in `apps/daemon/src/modules/README.md` or `apps/web/src/modules/README.md`. Each app has a `<app>Module.ts` and is asked through `modules/appModules.ts`, never by importing from its folder.
- `helpers/voice`: Swift helper that has macOS 26 write out a voice message, on the Mac itself and in the languages the Mac is set to.
- `helpers/whatsapp`: Swift helper that writes, quotes and sends a text or a file in the WhatsApp Mac app while that stays out of sight. Keep a check for the right chat before it types and again before it presses Return. WhatsApp hides the chat while a message is edited, so there the old words in its box are the second check.
- `apps/web`: Dumb React 19 + Vite+ + Tailwind 4 UI renderer. Talks to `apps/daemon` only through `@airdust/contracts` and `@airdust/client-runtime`. No `node:*`, no daemon imports.
- `apps/desktop`: Thin Electron window host (with the `RunAsNode` fuse disabled). Exits completely when the window closes so idle Chromium RAM drops to zero while `airdustd` stays alive.
- `apps/cli`: Thin Rust binary (`airdust`) providing the CLI and a stdio MCP server over the `0700` Unix domain socket. Both do no more than the owner allowed a connection: read, also leave draft messages and events for the owner to approve, or also send messages and invites by itself, which leave at once. Neither can widen that, only ask the owner to. It never starts the daemon: a daemon started from a terminal would run with the terminal's macOS permissions and without asking the owner to confirm.
- `apps/site`: Static landing page for `airdust.stoff.dev`, deployed to Cloudflare Workers via `apps/site/wrangler.toml`.

## Non-negotiable invariants

- **Never damage real mail, chat, or calendar data during development.** Linux development runs in fake mode (`AIRDUST_MODE=fake`). Never send real emails/messages, mutate real mailboxes/calendars, or write inside `~/Library/Mail` during development or verification.
- **Fail-closed local access.** Omitted `accountIds` means zero accounts (never "all"). Omitted `groups` means `["read"]`. Out-of-scope handles return `notFound` without naming foreign accounts.
- **No unscoped database handles in `localAccess`.** Every handler in `apps/daemon/src/modules/agents/localAccess/` queries through `ScopedDb` provided by `ScopeGuard`, enforced by Oxlint (`scripts/lint/architectureOverrides.ts`).
- **Daemon-only token minting.** CLI tools never write connection records directly to disk; `airdust connect` only keeps the token it was given. New tokens and widened scopes are minted only by `airdustd` after human confirmation and protected with a Keychain-backed MAC.
- **Never ship `ELECTRON_RUN_AS_NODE=1`.** `Airdust.app` disables the Electron `RunAsNode` fuse; `airdustd` ships as a signed standalone Node single-executable managed via `SMAppService`.
- **Zero non-JSDoc comments.** No inline, standalone `//`, or non-JSDoc `/* */` comments in TypeScript (`eslint/no-inline-comments`, `scripts/repoInvariants.test.ts`). Use concise `/** ... */` JSDoc on critical public exports only.
- **Hoist Effect Schema codecs.** Never compile `Schema.decode*` / `Schema.encode*` inside hot functions (`airdust/no-inline-schema-compile`).
- **Canonical Node built-in imports.** Always use namespace imports (`import * as NodeFS from "node:fs"`, `import * as NodePath from "node:path"`) enforced by `airdust/namespace-node-imports` (except `node:sqlite`).

## Validation commands

- Full quality gate: `pnpm style:check && pnpm typecheck && pnpm test && pnpm build && pnpm test:rust`
- `pnpm style:check` runs `fmt:check`, `lint`, `style:ratchet:check`, `deadcode` (Knip), and `react:doctor`.
- When intentionally shrinking a ratcheted file or function, run `pnpm style:ratchet` to lower its ceiling permanently.
- `pnpm test` counts the work Airdust does (`scripts/speed`) and `pnpm build` the size of the window. Both fail when it is more than `scripts/speed/limits.json` allows. When something got cheaper, run `pnpm speed:ratchet` to lower the limits.
- Before opening or updating a PR, run `pnpm typecheck && pnpm test && pnpm build && pnpm test:rust`. CI runs the full gate, including `pnpm style:check`, on every PR. Merge only once `Checks, tests & build` passes on the latest commit.

## Trying it on the Mac

- `airdust-update` is a command on Dirk's own machines, not in this repo. It builds the newest `main` and puts it on Dirk's Mac. Name a branch or commit for something else, and use `airdust-update back` for the version before. Only for tests that need Dirk's own data.
- For every other test, `airdust-update copy [branch or commit]` runs the app beside Dirk's, with made-up data and without a window. It prints the port of its service: test the copy through that port only, and send the token in `ui.token` in the copy's `data` folder as `x-airdust-ui-token`. Don't use the `airdust` command line or MCP for it, because their saved connection leads to Dirk's installed app.
- Workers queue by themselves. `airdust-update hold "why"` keeps everybody off Dirk's Airdust, and `airdust-update resume` ends that.

## Workflow & PRs

- Work in a git worktree, never in the main checkout.
- Use conventional commit messages in plain language.
- PR reviews use Greptile (`greptile-apps[bot]`, check `Greptile Review`, `.greptile/config.json` with `requiredConfidenceScore: 4` enforced on `main`). Wait for Greptile on the latest head commit, handle every finding as described below, resolve all threads, and merge once `Greptile Review` passes.
- Fix every valid P0 and P1 before merging, whatever the score: a 4/5 review can still contain one. Fix a valid P2 or, when it is not worth it, resolve it with a short reason. Answer a false positive with the reasoning.
- Every push starts a new Greptile review, so collect the fixes for all open findings into one push.
- Right after opening a PR, run `gh pr merge <number> --squash --auto`. It merges by itself once the checks and Greptile pass and every thread is resolved, so nothing waits on someone looking. When that command says the PR is already clean, leave out `--auto`.

## CI runs on Jog

Jobs whose `runs-on` is `jog`, `jog-4vcpu`, `jog-8vcpu`, `jog-16vcpu`, or `jog-32vcpu` run on Jog (`https://usejog.com`), not on GitHub-hosted machines.
Keep them on Jog: never switch a failing job back to `ubuntu-latest` to make it pass.
If a job fails because a tool is missing, add a step that installs it.
Sizes, prices, and preinstalled tools: https://usejog.com/llms.txt
