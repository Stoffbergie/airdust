# Airdust

A fast, local-first macOS communication and calendar app, daemon, CLI, and MCP server — built to unify Mail, Teams, Calendar, and future desktop sources behind one local store and one account-scoped access boundary.

Live placeholder site: [airdust.stoff.dev](https://airdust.stoff.dev)

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — daemon/UI split, single WAL SQLite store with indexed `account_key` FTS5, per-account token scoping, unified notification inbox, and adapter contract.
- [Technology Stack](docs/TECH_STACK.md) — runtime, storage, UI, desktop, Rust CLI/MCP, Swift EventKit helper, and deployment choices.
- [Style Guide](docs/STYLE_GUIDE.md) — deterministic formatting, Oxlint + custom plugin rules, structural ratchet, Knip, and React Doctor.
- [Design System](docs/DESIGN.md) — flat hairline craft, Meaning Rule, Thread Line Rule, Silent Health Rule, and the four layout archetypes.
- [Roadmap](docs/ROADMAP.md) — phased rollout from shared core + daemon to unified `Airdust.app`.

## Quick verification

```bash
pnpm install
pnpm style:check
pnpm typecheck
pnpm test
pnpm build
pnpm build:site
pnpm test:rust
```
