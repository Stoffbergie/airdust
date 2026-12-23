# Airdust Technology Stack

Every choice below is grounded in measured results from Maildust, Teamdust, and T3 Code rather than speculative rewrites.

## Core Runtime & Language

| Layer                 | Choice                    | Version / Pin                      | Rationale                                                                                                                                                                                                                   |
| --------------------- | ------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Daemon runtime        | Node.js + Effect 4        | Node `26.14.0`, `effect@4.2.1`     | Built-in synchronous `node:sqlite` (zero native-addon rebuild pain), typed Effect services/layers/schemas, direct reuse of Maildust & Teamdust adapters. Ships as a signed standalone Node SEA binary under `SMAppService`. |
| Type checker          | `@effect/tsgo`            | `0.77.1`                           | Fast Go-backed TypeScript checking with ~80 Effect Language Service diagnostics (`tsconfig.effect.json`).                                                                                                                   |
| Build & tooling       | Vite+ (`vp`) + pnpm       | `vite-plus@1.10.0`, `pnpm@12.29.0` | One unified toolchain for formatting (Oxfmt), linting (Oxlint + type-aware `tsrs` + custom JS plugin), testing (Vitest), and bundling.                                                                                      |
| CLI & MCP pipe        | Rust (Cargo)              | Edition `2024`, Rust `1.100+`      | Sub-millisecond startup for `airdust <cmd>` and `airdust mcp` stdio piping over the `0700` Unix socket, with embedded command manifest and zero Node boot tax.                                                              |
| Apple Calendar bridge | Swift helper (`EventKit`) | Bundled macOS arm64 binary         | Official `EKEventStore` access for recurrence expansion, time zones, iCloud/Exchange/CalDAV sync, and `EKEventStoreChanged` push notifications without reverse-engineering CoreData SQLite tables.                          |
| Password prompt       | Swift (`LAContext`)       | Bundled macOS arm64 binary         | Has macOS ask for the login password in its own window when Touch ID is not available, which Electron cannot do.                                                                                                            |

## Storage & Performance

| Concern             | Choice                                            | Rationale                                                                                                                           |
| ------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Local database      | `node:sqlite` (`DatabaseSync`, WAL mode)          | Synchronous sub-millisecond local reads (`<10 ms` over 116k messages measured in Maildust), zero IPC/async overhead on hot queries. |
| Full-text search    | SQLite FTS5 (`unicode61`) + indexed `account_key` | Single cross-source full-text index that intersects allowed accounts inside FTS5 instead of post-filtering.                         |
| Property testing    | `fast-check`                                      | Pure logic invariants (`accountKey`, MIME/HTML parsing, handle resolution, scope guards) without brittle mocks.                     |
| Performance budgets | `scripts/perf/baseline.json` (Phase 2)            | Tracks `daemon.idleRssMb`, `daemon.idleCpu2sMs`, store query latency, held-key navigation frame times, and initial web bundle size. |

## Desktop & Web UI

| Layer                | Choice                                                 | Rationale                                                                                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| UI framework         | React 19 + TypeScript                                  | Matches Maildust, Teamdust, and T3 Code; paired with React Doctor and strict React 19 purity lint rules.                                                                                                                                               |
| State & routing      | `@effect/atom-react`, TanStack Router                  | Reactive Effect-native client state and typed routes inside `packages/client-runtime` and `apps/web`.                                                                                                                                                  |
| Styling & primitives | Tailwind CSS v4, Base UI, Lucide icons (`2.2` stroke)  | Semantic `light-dark()` tokens, zero card/shadow clutter, deterministic Tailwind class sorting via Oxfmt.                                                                                                                                              |
| Virtualised lists    | `@legendapp/list`                                      | Smooth 60+ fps keyboard hold navigation across tens of thousands of inbox rows.                                                                                                                                                                        |
| Typography           | Hanken Grotesk (`@fontsource-variable/hanken-grotesk`) | Bundled variable sans with tabular numerals and T3-compatible font/theme switching.                                                                                                                                                                    |
| Rich text composer   | Tiptap (lazy-loaded)                                   | Loaded on demand so initial startup JS stays under budget.                                                                                                                                                                                             |
| Desktop shell        | Electron (thin shell, `RunAsNode` fuse OFF)            | Fast iteration with native macOS inset title bar and notifications; exits completely when window closes so idle RAM drops to `0 MB`, and remains swappable for Tauri/SwiftUI later because `apps/web` is a dumb client over `@airdust/client-runtime`. |

## Quality, Security & Deployment

| Concern            | Choice                                                              | Rationale                                                                                                                       |
| ------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Code quality gates | Oxlint + `airdustPlugin` + structural ratchet + Knip + React Doctor | Prevents oversized files/functions, generic junk drawers, dead exports, inline comments, and architecture boundary leaks in CI. |
| Static security    | CodeQL + Greptile (`requiredConfidenceScore: 5`)                    | Automated vulnerability scanning plus required Greptile review on `main`.                                                       |
| CI runners         | GitHub Actions (`jog`)                                              | Fast parallel lint, typecheck, test, Rust, and build checks.                                                                    |
| Website hosting    | Cloudflare Workers (`apps/site/wrangler.toml`)                      | Serves `airdust.stoff.dev` with inlined CSS/JS and build-generated SHA-256 CSP `_headers`.                                      |

## Deliberately Rejected Alternatives

- **Rewriting `airdustd` in Rust on day one:** Costs months of proven Mail/Teams adapter knowledge for ~30–40 MB of idle RSS. Keep Rust at the ultra-hot CLI/MCP pipe boundary first and measure `daemon.idleRssMb` in CI.
- **Dynamic third-party UI plugin marketplace:** Arbitrary UI plugins break sub-ms budgets and visual cohesion. Hardcode the four layout archetypes and expose a typed `SourceAdapter` contract instead.
- **Reading `Calendar.sqlitedb` directly:** Unlike Apple Mail's Envelope Index, macOS provides official `EventKit` for Calendar; a tiny Swift helper avoids brittle CoreData reverse-engineering.
- **Shared `ELECTRON_RUN_AS_NODE=1` helper:** Known macOS TCC privilege-escalation vector when paired with Full Disk Access. Replaced by `RunAsNode` disabled + signed Node SEA under `SMAppService`.
