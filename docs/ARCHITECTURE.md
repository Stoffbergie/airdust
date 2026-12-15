# Airdust Architecture

Airdust combines the battle-tested macOS local piggybacking, sub-millisecond SQLite performance, and visual craft of Maildust and Teamdust with the clean package boundaries and Effect-TS discipline of T3 Code.

## 1. Core Principles

1. **Zero-auth local piggybacking.** Reuse the signed-in macOS sessions already on disk: Apple Mail (`~/Library/Mail` read-only Envelope Index + lazy `.emlx` reads + invisible `osascript` redirect writes), Microsoft Teams 2 (read-only token store + Trouter push), and Apple Calendar (native EventKit).
2. **Sub-millisecond local reads, cache by default.** One synchronous `node:sqlite` WAL + FTS5 database serves unified inbox, search, and account-scoped queries in single-digit milliseconds without touching upstream servers on clicks.
3. **Hard per-account scoping, no synthetic workspace layer.** Real accounts (`mail:<addr>`, `teams:<tenant>`, `calendar:<account>`) are the atomic scope unit. Minting a CLI or MCP token selects exact accounts and permission groups in one approval step.
4. **Notifications as Unified Inbox.** Every incoming notification (new email, DM, channel message/mention, new calendar invite, agent approval draft) flows into one settleable `inbox_items` feed. Selecting any row renders its native right pane (Mail reader, Chat transcript, Invite RSVP card, or Draft approval).
5. **Opinionated archetypes, not third-party UI plugins.** Four first-party layout archetypes (Unified Inbox / Triage, Chat Stream, Calendar Agenda, Global Search & Agent Activity) sit over a typed `SourceAdapter` contract. Headless adapters (Safari, Notes, Reminders) expose CLI/MCP and command-palette actions without adding UI chrome.

## 2. Process & Lifecycle Model

```
┌──────────────────┐   Unix socket (0700)   ┌──────────────────────────────────┐
│  airdust (Rust)  │◄──────────────────────►│     airdustd (Node 26 + Effect)  │
│  CLI + stdio MCP │                        │  Signed Node SEA under           │
└──────────────────┘                        │  SMAppService LaunchAgent        │
                                            │                                  │
┌──────────────────┐   Unix socket / WS     │  • ScopeGuard + Keychain MAC     │
│ Airdust.app (UI) │◄──────────────────────►│  • Single WAL store.sqlite       │
│ Electron shell   │                        │  • Adapter runtime (Mail, Teams, │
│ RunAsNode = OFF  │                        │    Calendar, future Slack/WA)    │
└──────────────────┘                        │  • Outbox / Undo / Activity Log  │
  (quits completely                         └──────────────────────────────────┘
   when window closed)                        (~50 MB RSS; sleeps or backs off
                                               idle polling per adapter budget)
```

### Key lifecycle choices

- **Decoupled daemon and UI.** Closing the desktop window exits Electron/Chromium completely (`0 MB` GPU/renderer RAM, `0%` battery), while `airdustd` stays available for CLI, MCP, scheduled sends, and push adapters.
- **No `ELECTRON_RUN_AS_NODE=1`.** `Airdust.app` explicitly flips the Electron `RunAsNode` fuse off so no local process can spawn the app bundle as Node and inherit its macOS Full Disk Access or Automation TCC grants. `airdustd` ships as a signed standalone Node single-executable registered through `SMAppService`.
- **Single socket owner.** `SMAppService` + a `0700` Unix domain socket (`~/Library/Application Support/Airdust/airdust.sock`) replaces loopback TCP port files and SIGTERM handover races. A version handshake on connect triggers clean upgrades.
- **Per-adapter idle budgets.** Mail stays at `0 ms` idle CPU (FS event watcher only). Teams adapts polling intervals downward when no UI window is open. When only on-demand adapters are enabled, `airdustd` exits cleanly after an idle timeout and restarts on demand via `airdust`.

## 3. Single WAL SQLite Store (`store.sqlite`)

Physical layout under `~/Library/Application Support/Airdust/`:

| Artifact       | Permissions | Purpose                                                                                                                                                              |
| -------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `store.sqlite` | WAL, `0600` | Single local database for accounts, unified inbox, canonical items, FTS5, identities, calendar events, handles, MAC'd connections, outbox, snoozes, and activity log |
| `airdust.sock` | `0700` dir  | Owner-only Unix domain socket for CLI, MCP, and desktop UI                                                                                                           |

### Fast account-scoped FTS5 without post-filtering

A naive `UNINDEXED account_id` column in FTS5 forces SQLite to scan matches across every account and post-filter afterwards, making a small client account pay the scan cost of a 116k-message personal archive. Instead, `items_fts` indexes a deterministic single-token alphanumeric `account_key` column (`acc<8-hex>` from `@airdust/shared/accountKey`, with no underscore so `unicode61` keeps it as one token). Scoped searches run:

```sql
SELECT rowid FROM items_fts
WHERE items_fts MATCH 'account_key:(acc1a2b3c4d OR acc9f8e7d6c) AND (<query>)'
```

SQLite intersects the inverted index directly inside FTS5 before touching row payloads.

### Canonical tables

- `accounts (id PRIMARY KEY, source, account_key, display_name, address, status, meta_json)`
- `inbox_items (id PRIMARY KEY, account_id, source, kind, thread_id, item_id, event_id, title, preview, actor_name, arrived_at, state, flagged, snoozed_until)`
- `threads (id, account_id, source, archetype, external_id, title, last_activity_at, unread_count, state, snippet, participants_json)`
- `items (id, thread_id, account_id, source, external_id, global_id, parent_id, sender_identity_id, created_at, edited_at, subject, plain_text, has_attachments, meta_json)`
- `items_fts (account_key, subject, sender_name, plain_text)` — rowid-aligned with `items`
- `identities (id, email, phone, handle, display_name, avatar_key, sources_json)`
- `calendar_events (account_id, source, source_event_id, ical_uid, recurrence_id, title, start_at, end_at, is_all_day, organizer_email, response_status, join_url, linked_thread_id, attendees_json, PRIMARY KEY (account_id, source, source_event_id, recurrence_id))`
- `handles (handle PRIMARY KEY, kind, account_id, source, target_json, updated_at)`
- `connections (id PRIMARY KEY, name, token_hash, account_ids_json, groups_json, send_policy, mac, created_at, last_used_at)`
- `activity_log`, `outbox`, `snoozes`, `reminders`

Source-specific lossless data (Teams reactions/adaptive cards/channel hierarchy, Mail mailbox mappings) lives in `<source>_*` extension tables inside the same database.

### Apple Mail hybrid (live flags + lazy `.emlx` + rebuildable FTS projection)

- **Never duplicate `.emlx` files** into `store.sqlite` (mailboxes easily exceed 20 GB); parse `.emlx` lazily on demand (`<1 ms`).
- **Never treat mirrored Mail flags as truth** (`Envelope Index` has no changelog, flag toggles do not bump `ROWID`, and `ROWID` changes on move). Project a narrow, rebuildable search/inbox index keyed on RFC `Message-ID` into `store.sqlite`, while reading live flags from `Envelope Index` for Mail triage and refreshing flags on search hits.

### Calendar unification (Swift EventKit helper + Teams profiles)

- **Native EventKit helper (`airdust-calendar-helper`).** A tiny Swift binary bundled inside `Airdust.app` reads/writes Apple Calendar via `EKEventStore` and streams `EKEventStoreChanged` events to `airdustd`. This gives reliable recurrence expansion, time zones, and iCloud/Exchange/CalDAV sync without reverse-engineering CoreData SQLite tables.
- **No cross-account storage deduplication.** Storing one merged row per `ical_uid` would leak attendees and notes across accounts when two accounts attend the same meeting. Store one row per `(account_id, source, source_event_id, recurrence_id)` and collapse identical `ical_uid`s only in the human's UI view.
- **RSVP & busy blocking.** Route Accept / Maybe / Decline to the owning account. Cross-calendar blocking uses optional one-way busy-block mirroring rather than bidirectional event mutation.

## 4. Security & Account-Scoped Access Boundary

> **Honest boundary:** A bearer token cannot stop an unsandboxed process running as the same macOS user with full shell access. Token scoping enforces an airtight boundary for MCP/tool-only agents, sandboxed agents, and remote agents (for example over an SSH/Tailscale tunnel) while preventing accidental cross-account leaks and prompt-injection exfiltration.

1. **Daemon-only token minting + Keychain MAC.** `airdust init` requests a connection from `airdustd`, which requires a GUI or Touch ID approval sheet where the user picks exact accounts (email, Teams, calendar), action groups, and send policy. Connection rows are HMAC-signed with a key stored in macOS Keychain bound to `airdustd`'s code signature.
2. **Fail-closed defaults everywhere.** Empty `accountIds` = deny all. Omitted `groups` = `["read"]`. Omitted `sendPolicy` = `"known-only"`. Ambiguous multi-account write targets fail closed.
3. **Type-level `ScopedDb`.** `apps/daemon/src/localAccess/` handlers never receive an unscoped database handle (enforced by Oxlint). Every handle lookup checks `account_id IN allowedAccountIds` and returns generic `notFound` on mismatch with zero existence leakage.
4. **Anti-exfiltration controls across every adapter.**
   - `sendPolicy: "known-only"` restricts sends to existing correspondents and threads; new recipients require human approval.
   - Agent-authored drafts **never auto-load remote images** on preview, blocking pixel-beacon exfiltration prior to send.
   - Timed outbox undo window, `dryRun`, and structured `activity_log` with peer PID and code signature.

## 5. Module Contract (`SourceAdapter`)

Every integration implements one Effect service contract without injecting custom UI bundles:

- `kind`: `"mail" | "teams" | "calendar" | "slack" | "whatsapp" | "safari"`
- `archetype`: `"triage" | "chat" | "calendar" | "headless"`
- `capabilities`: set of supported actions (`read`, `search`, `reply`, `react`, `thread`, `rsvp`, `presence`, `draft`, `send`)
- `idlePolicy`: `{ maxCpuMsPer2s, keepsDaemonAlive }`
- `listAccounts`, `startSync(sink)`, `readDetail(ref)`, `execute(command, scopedContext)`
