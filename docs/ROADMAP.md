# Airdust Roadmap

Airdust builds from the local daemon and security boundary upward, delivering full cross-app CLI + MCP value before merging desktop GUIs.

## Phase 1 — Core Daemon, Security Boundary & Rust CLI/MCP

- Define wire contracts in `packages/contracts` (`accounts`, `inbox`, `search`, `calendar`, `localAccess`, `rpc`) and shared pure helpers in `packages/shared`.
- Build `apps/daemon` (`airdustd`) as a signed standalone Node 26 SEA binary managed via `SMAppService` on a `0700` Unix domain socket.
- Implement `ScopeGuard`, Keychain-MAC'd per-account tokens (daemon-only minting with human confirmation), fail-closed defaults, `ScopedDb`, opaque handles, `LocalActivity`, `LocalUndos`, and generalized `sendPolicy: "known-only"`.
- Build `apps/cli` (`airdust` Rust binary) as the CLI and stdio MCP server over `/local/call`. A connection reads, and when it is allowed to leaves draft replies for the person to approve or answers mail and chats by itself. Undo for connections is not built yet.
- Port Maildust's Mail adapter (read-only `Envelope Index` + lazy `.emlx` + persistent `osascript` redirect) and Teamdust's Teams adapter (read-only token store + Trouter push + adaptive idle backoff) behind `SourceAdapter`.
- Optional Phase 1.5: add SSH/Tailscale tunnel helper (`airdust connect <host>`) for remote devbox agents.

## Phase 2 — Single WAL Store, `account_key` FTS5 & Unified Inbox

- Build `store.sqlite` (`apps/daemon/src/store/StoreDb.ts`) with canonical `accounts`, `inbox_items`, `threads`, `items`, `items_fts` (indexed `account_key`), `identities`, and `handles`.
- Project Mail metadata/FTS (rebuildable, live flags federated from `Envelope Index`, `.emlx` untouched) and Teams `CacheDb` into `store.sqlite`.
- Wire Unified Inbox notification ingestion (new emails, DMs, channel messages/mentions, agent drafts) and universal settle/snooze verbs.
- Add `scripts/perf/check.ts` verifying `daemon.idleRssMb`, `daemon.idleCpu2sMs`, `<15 ms` unified inbox, and `<20 ms` account-scoped FTS5 search.

## Phase 3 — Unified Calendar (Swift EventKit + Teams Profiles)

- Build the tiny bundled Swift `airdust-calendar-helper` (`EKEventStore` read/write + `EKEventStoreChanged` stream).
- Unify Apple Calendar and Teams profile calendars in `calendar_events` keyed per `(account_id, source, source_event_id, recurrence_id)` with UI-only `ical_uid` merging.
- Add `airdust cal` CLI/MCP operations, RSVP routing, and optional one-way busy-block mirroring.

## Phase 4 — Unified Desktop Shell (`Airdust.app`) & New Adapters

- Build `packages/client-runtime` WS/socket transport and `@effect/atom-react` state stores.
- Implement the four hardcoded UI archetypes in `apps/web` (Unified Inbox with polymorphic right pane, Chat Stream, Calendar Agenda, Global Search & Agent Activity) and wire `apps/desktop` (Electron with `RunAsNode` disabled, full exit on window close).
- Add Slack, WhatsApp Desktop, and headless-only adapters (Safari, Notes, Reminders) against the proven `SourceAdapter` contract.
