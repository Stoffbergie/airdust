# Teamdust

Teamdust is a fast, keyboard-first Microsoft Teams desktop client, CLI, and MCP server for macOS. It reads the local macOS Microsoft Teams 2 session without requiring a separate sign-in, maintains a local SQLite + FTS5 cache for single-digit millisecond reads and search, and talks directly to Teams' internal services for live sync and actions.

## Architecture

The layout, tooling, and conventions mirror Maildust:

- `packages/contracts` holds Effect Schema wire contracts and RPC definitions. No runtime logic.
- `packages/shared` holds pure runtime helpers shared by server and clients, with subpath exports and no barrel.
- `apps/server` is a Node 26 WebSocket and HTTP server built from Effect 4 services with thin transport handlers. It owns the local SQLite + FTS5 cache (`node:sqlite`), macOS Teams 2 cookie/Keychain/CDL extraction, Teams API client, real-time sync stream, fake data provider, and local CLI/MCP API.
- `apps/web` is the React 19 and Vite+ UI. It stays dumb: it renders state and sends RPC commands.
- `apps/desktop` is the Electron shell that bundles and starts `apps/server` and hosts `apps/web` over `teamdust://app/`.
- `apps/cli` holds the CLI manifest generator and Node fallback.
- `apps/mcp-pipe` holds the native Rust CLI, stdio MCP bridge, and standalone Helper launcher.

Tooling: pnpm workspaces with a catalog, Vite+ (`vp`), Node 26, TypeScript checked with `effect-tsgo`, oxlint, Effect 4, React 19, TanStack Router, `@effect/atom-react`, Tailwind 4, Base UI, `@legendapp/list`, and Tiptap.

## Boundaries

- Complexity belongs at the adapter boundary. Everything that knows about macOS Teams 2 cookies, Keychain decryption, Service Worker CDL cache, or Teams internal REST/long-poll endpoints lives inside `apps/server/src/teams/`.
- Nothing outside `apps/server/src/store/` touches SQLite directly.
- Development on Linux uses `pnpm dev:fake` (`TEAMDUST_MODE=fake`) with rich multi-tenant sample data. Live mode requires macOS with Microsoft Teams 2 signed in.

## Interface work

The owner's standard for the interface is high, and generic generated-looking UI is rejected on sight: purple or indigo dark mode, glowing accent bars on sidebar items, two-tone sidebar cards, chat-app profile footers, a lone green "Available" pill.

- Follow the Impeccable skill, installed locally at `.claude/skills/impeccable` or `.agents/skills/impeccable` (both are git-ignored). Before editing any interface code, read its `SKILL.md`, the playbook in `reference/` for the task at hand, and `reference/craft-floor.md`. This app is an "Operate" surface.
- `docs/PRODUCT.md` and `docs/DESIGN.md` record the product context and the visual system. Read them first, follow them, and update them when the design changes.
- Teamdust is Maildust's sibling and must be told apart from it at a glance: warm stone instead of cold carbon, a chat's structure, and the thread line. Never borrow Maildust's greys or its star-field.
- Nothing is on screen without a job. Status appears only when it changes what the user should do. A healthy state is silent, and no shortcut is printed outside the Shortcuts reference.
- Before handing back interface work, run the detector over the source and over every view in a running app, in light and dark: `npx impeccable detect apps/web/src` and `npx impeccable detect http://localhost:<port>`. Fix every finding, or record why one is ignored with `npx impeccable ignores`. Then look at each rendered view and work through the skill's `critique`, `audit` and `polish` playbooks.

## Conventions

- Readability over brevity: clear names, explicit control flow, named options. No dense expressions or premature abstractions.
- No inline or block comments. JSDoc only on critical public APIs.
- Inferred types over annotations.
- Property and unit tests live beside pure logic as `*.test.ts`, run by `pnpm test`.
- Conventional commit messages in plain language.
- Work in a git worktree, never in the main checkout.
- PR reviews use Greptile (`greptile-apps[bot]`, check `Greptile Review`, configured in `.greptile/config.json` with `requiredConfidenceScore: 5` and enforced by the `main` ruleset). Always wait for Greptile to review the latest head commit before merging; never wait for human reviews. If Greptile leaves findings or unresolved threads, or `Greptile Review` does not pass, fix valid issues (or reply with reasoning on false positives), resolve threads, push, and loop until Greptile passes cleanly before merging.
