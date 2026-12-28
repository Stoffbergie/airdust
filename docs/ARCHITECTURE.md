# Airdust Architecture

Airdust combines zero-sign-in, zero-consent local macOS piggybacking, sub-millisecond SQLite performance, and visual craft with strict Effect-TS package boundaries and account-scoped local access control.

## 1. Core Principles

1. **Zero sign-in, zero consent.** Airdust never asks for OAuth logins, never registers third-party cloud apps, and never requires IT admin consent. Every integration piggybacks directly on the signed-in macOS apps and OS stores already on disk: Apple Mail (`Envelope Index` + lazy `.emlx` + persistent JXA writes), Microsoft Teams 2 (`WV2Profile_tfw/Cookies` + Trouter v4), Slack Desktop (`Local Storage/leveldb` + `Cookies` + `wss-primary.slack.com`), WhatsApp (`ChatStorage.sqlite` + `Message/Media/`, read-only), Apple Calendar & Reminders (bundled Swift `EventKit` helper + read-only `remindd` overlay), and Apple Notes (`NoteStore.sqlite` + `Media/`).
2. **Single-file FULL WAL store with 3-lane concurrency.** One owner-only `store.sqlite` (`journal_mode = WAL`, `synchronous = FULL`, `mmap_size = 0`, `temp_store = MEMORY`) holds both durable intent (`outbox`, `drafts`, `connections`, `snoozes`, `local_triage_intent`, `sync_cursors`) and rebuildable projections in one ACID file. The main thread serves bounded sub-millisecond interactive reads, a Writer Worker serializes batched `BEGIN IMMEDIATE` writes, and a Search Worker runs isolated FTS5 queries with `SharedArrayBuffer` `Atomics` latest-wins cancellation.
3. **Hard per-account scoping with zero cross-account leakage.** Real principals (`mail:<addr>`, `teams:<tenant_id>:<subject_oid>`, `slack:<org_id>:<workspace_id>:<user_id>`, `whatsapp:<number>@s.whatsapp.net`, `calendar:<account>`, `notes:<account>`, `reminders:<account>`) are the atomic scope unit. Search indexes are strictly partitioned per account (`fts_body_<seq>`, `fts_head_<seq>`, `fts_ent_<seq>`) so hidden accounts can never leak visibility or BM25 document-frequency rankings.
4. **3-layer lossless data format.** Layer 1 stores external lazy references (`.emlx`, Notes `Media/`) or Zstd level-1 compressed raw provider bytes (`>= 512 B` with `< 0.95x` guard). Layer 2 stores versioned semantic Rich IR blocks with explicit unsupported-block placeholders. Layer 3 projects narrow hot rows (`items`, M:N `item_containers`, `inbox_items`, `attachments`, `calendar_events`) for instant UI reads.
5. **Opinionated first-party archetypes.** Four hardcoded layout archetypes (Unified Inbox / Triage, Chat Stream, Calendar Agenda, Global Search & Agent Activity) sit over a typed `SourceAdapter` contract with dynamic capabilities, coverage, freshness, revisions, and retention semantics.

## 2. Process & Lifecycle Model

```
┌──────────────────┐  0700 UDS (d.sock)  ┌─────────────────────────────────────────┐
│  airdust (Rust)  │◄───────────────────►│        airdustd (Node 26 + Effect)      │
│  CLI + stdio MCP │                     │  Lane 1: Main Thread (RO fast reads)    │
└──────────────────┘                     │  Lane 2: Search Worker (FTS5 + Atomics) │
                                         │  Lane 3: Writer Worker (FULL WAL batch) │
┌──────────────────┐  UDS / loopback WS  │  • ScopeGuard + Keychain MAC + ScopedDb │
│ Airdust.app (UI) │◄───────────────────►│  • Single store.sqlite (WAL · FULL)     │
│ Electron shell   │                     │  • Zero-auth adapters (Mail, Teams,     │
│ RunAsNode = OFF  │                     │    Slack, Calendar, Notes, Reminders)   │
└──────────────────┘                     │  • Crash-safe Outbox / Undo / Audit Log │
  (quits completely                      └─────────────────────────────────────────┘
   when window closed)
```

### Key lifecycle choices

- **Decoupled daemon and UI.** Closing the desktop window exits Electron/Chromium completely (`0 MB` GPU/renderer RAM), while `airdustd` stays alive for CLI, MCP, snooze wakeups, and push adapters. The CLI never starts the daemon; when it is not running it says to open Airdust.
- **Teams calls are Airdust's own.** The daemon signs in with the account's Teams session, joins, and passes on who is there (`adapters/teams/calls/`, `CallHost.ts`); the window holds the sound (`lib/calls/`). A call lives as long as its own event stream: closing, reloading or losing the window leaves the call. Outside a call there is no connection, no audio and no timer. Only leaving a call that lost its connection is tried again, for up to 45 minutes.
- **Huddles, and calls Airdust cannot join, run in the official web clients.** They open in a window of their own, sandboxed and without a preload, with storage per sign-in that Airdust itself never reads. `callSite.ts` holds which addresses it may show and which of those get the camera, the microphone and the screen; every other address opens in the browser, still wrapped when a mail filter wrapped it, so the check at the click is only skipped for the web clients themselves. The window stays when the main window closes, and Electron exits after the last one.
- **No `ELECTRON_RUN_AS_NODE=1`.** `Airdust.app` disables the Electron `RunAsNode` fuse so no local process can spawn the app bundle as Node and inherit its TCC grants.
- **Short socket path.** `~/Library/Application Support/Airdust/d.sock` stays well below Darwin's 104-byte `sun_path` limit even on long usernames.
- **No-send safety mode.** During development and read-only verification (`AIRDUST_ALLOW_SEND=0`), all outbound actions stage cleanly in the durable `outbox` without transmitting over any network or invoking AppleScript `send`.

## 3. Single WAL SQLite Store (`store.sqlite`)

### Per-account isolated search (`detail=full` + event-time-packed `rowid`)

Each account gets a collision-free monotonic integer `seq` and dedicated FTS5 tables (`fts_body_<seq>`, `fts_head_<seq>` with `content=''`, `contentless_delete=1`, `detail=full`, `tokenize='unicode61 remove_diacritics 2'`, plus `fts_ent_<seq>` with `tokenize='trigram'` for attachment filenames, channels, and endpoints). All contentless-delete statements enable `setReadBigInts(true)`.

`items.rowid` packs event time directly (`(created_at_sec << 20) | tie20`), so selective queries (`<= 500` hits) run exact `bm25()` and broad queries (`> 500` hits) early-stop via `ORDER BY rowid DESC LIMIT 200` with exact chronological recency even after arbitrary historical backfill. Multi-account queries run per authorized partition and merge via Reciprocal Rank Fusion with an authoritative relational `account_id` predicate.

### Canonical tables

- `accounts (seq INTEGER PRIMARY KEY AUTOINCREMENT, id UNIQUE, source, display_name, label, address, is_personal, status, config_json, meta_json)`
- `containers (id PRIMARY KEY, account_id, source, kind, parent_id, external_id, name, color_hex, emblem_key, unread_count, is_included, meta_json)`
- `threads (id PRIMARY KEY, account_id, source, archetype, container_id, external_id, title, snippet, last_activity_at, unread_count, reply_count, state, is_muted, is_favorite, participants_json, source_version)`
- `items (rowid INTEGER PRIMARY KEY, id UNIQUE, account_id, source, kind, thread_id, parent_item_id, external_id, global_key, sender_endpoint_id, sender_name, created_at, edited_at, subject, snippet, flags_mask, reply_count, reaction_summary_json, body_state, body_ref)`
- `item_containers (item_id, container_id, PRIMARY KEY (item_id, container_id))` — lossless M:N membership for Gmail labels
- `item_blobs (item_rowid INTEGER PRIMARY KEY, codec, rich_ir_blob, source_raw_blob, raw_hash, provider_rev, decoder_ver)`
- `inbox_items` (materialized hot feed with true covering index `idx_inbox_feed_covering` recomputed deterministically from provider facts + `local_triage_intent`)
- `attachments (id PRIMARY KEY, account_id, source, item_id, thread_id, container_id, filename, mime_type, size_bytes, is_inline, cid, is_downloaded, storage_ref, created_at)`
- `calendar_events` keyed by 4-part provider identity `(account_id, calendar_id, provider_event_id, occurrence_key NOT NULL)` with Two-Tier partial B-Tree indexes (`is_long = 0` `<= 24h` and `is_long = 1` `> 24h`) covering all years (`1900–2100+`) with zero float rounding; `busy_mirror_map` tracks one-way busy blocks by ownership UUID.
- `identity_endpoints (account_id, source, subject_id, kind, value_norm, display_name, avatar_key, tint, role_flags, meta_json)` — strictly account-scoped; `person_links` provides human-only visual linking above it.
- `drafts`, `draft_citations`, `handles`, `connections` (HMAC-signed), `activity_log`, `outbox`, `snoozes`, `local_triage_intent`, `sync_cursors`.

### Provider reconciliation & crash boundaries

- **Apple Mail:** Never `ATTACH` `Envelope Index` into `store.sqlite` and never duplicate `.emlx` files. Reconcile using sparse sorted typed arrays (`Uint32Array` + `Uint16Array`), fast counter acceleration, live-flag refresh on visible rows, and a periodic exact sorted diff over both `messages` and `labels` running on the Writer Worker regardless of fingerprints. Gmail defaults to non-destructive **"Settle in Airdust"** (never destructive 2-move Trash bounce). The Search Worker keeps a rebuildable, owner-only word index of subjects, previews and addresses in `mail-words.sqlite`, which is removed while mail is switched off.
- **Teams & Slack:** Strictly principal-scoped (`teams:<tenant_id>:<subject_oid>`, `slack:<org_id>:<workspace_id>:<user_id>`), push-first over bounded Trouter / `wss-primary.slack.com` sockets, lazy channel hydration with gap-bridging cursors, unified 401/429 rate budgets, and honest session-expiry notices when the host desktop app is closed.
- **WhatsApp:** Reads the database the Mac app keeps in its group container, never a linked device or an unofficial protocol, because those get numbers blocked. It is opened read-only with a read-only WAL index, for one short transaction: the list of chats only after its files changed, and the messages of a chat that changed or is on screen. Each pass also reads up to three recent chats again to catch late edits. A database that cannot be read counts as unreachable, as a lost connection does for the other chat apps. Without Full Disk Access the folder is not touched. Nothing is sent: the composer opens `whatsapp://send` with the text filled in, and the person sends it there. Reactions, edits, deletes and read marks stay in WhatsApp.
- **Calendar & Reminders:** EventKit Swift helper chunks queries `<= 4 years`, coalesces `EKEventStoreChanged` visible-window-first, and routes RSVPs strictly to verified native targets (Teams Middle Tier / verified RFC 6047 iMIP / `Calendar.app` handoff). Reminders EventKit baseline is optionally enriched read-only from `remindd` SQLite without resurrecting completed tasks. Ticking, moving and deleting a reminder goes through the same helper, only while `allowReminderChanges` is on, and is read back from `remindd` afterwards. The helper never asks macOS for access by itself, and refuses a reminder whose title is not the one the window showed. A reminder without an id of its own in `remindd` cannot be found by the helper, so it is refused before anything changes. A deleted reminder waits in `reminder_removals`, with a copy that undo falls back on, until undo is over, is claimed there before the helper is called, and comes back with the reason when Reminders does not delete it.
- **Outbox:** Every send/mutation commits `state = 'dispatching'` under `BEGIN IMMEDIATE` (`synchronous = FULL`) before calling a provider; restart recovery transitions any `dispatching` row to `uncertain` and never blindly retries.

## 4. Security & Account-Scoped Access Boundary

1. **Daemon-only token minting + Keychain MAC.** Connection rows are HMAC-signed with a Keychain-backed secret and carry an `auth_generation` bumped immediately on revocation or scope reduction. Without the key Airdust opens as usual, but no connection counts as valid and none can be added or changed.
2. **Fail-closed defaults everywhere.** Empty `accountIds` = deny all. Omitted `groups` = `["read"]`. Omitted `sendPolicy` = `"known-only"`. Private accounts start switched off and are named as private in the Touch ID or password prompt that grants them.
   - **Three levels, per account.** A connection reads the accounts in its signed list. Its signed `groups` name the accounts it may also write drafts in (`write-drafts:<account>`) and those it may also send from (`send-replies:<account>`). Each right only counts in an account that has the ones before it, and anything unknown grants nothing. A bare `write-drafts`, which earlier versions signed, covers the mail accounts in the list. The `draft` group that versions up to 0.2.2 signed for every connection grants nothing. `sendPolicy` never gives a right by itself. Every change that adds an account, a right or a wider choice asks for confirmation, in a sentence that names what the connection gets. Taking something away asks nothing and works at once.
   - **Drafts.** A connection chooses the mail and the words only: the mailbox and the recipients follow from the message it names, the words go out as plain text exactly as the person sees them, one draft per conversation waits at a time, a mail that wants its answer at an unknown address is refused, and it cannot change, approve or send a draft. Only the person approves, and the connection, its accounts and `sendPolicy` are checked again before the mail goes out. Taking the right away stops new drafts, but one that already waits can still go out, because the person approves each one. Revoking stops those too.
   - **Replies it sends by itself.** `replies.send` queues such a draft without approval. It waits one minute, in which the person can stop it. What was stopped stays behind as a draft. It only goes to people the person has written to from that account, which Apple Mail's index tells, or with `sendPolicy` `"any"` to anyone who wrote to it. What a connection sent by itself does not make anybody known. The sender of the answered mail has to be allowed too, because its Reply-To can name somebody else. A mail that Apple Mail has not loaded with its headers is only answered with a draft. A message gets one such answer: `isAnswered` says no when anything else in the outbox answers it, also what was stopped, or when somebody wrote after it. `findRefusal` asks all of this again, the signature, the rights, the account, the recipients and `isAnswered`, each time the reply is about to go out, so nothing depends on what was seen before. `takeBackAgentReplies` is the only way back: such a reply is queued, underway, sent, uncertain or a draft again, never held or failed. It runs after every change to the outbox, to a right, to an account or to sending, and at the start, when it also takes back what ran out of its minute while Airdust was closed. While sending is off nothing is queued and the connection is told why.
3. **Type-level `ScopedDb`.** `apps/daemon/src/localAccess/` never imports `StoreDb` or `node:sqlite` (enforced by Oxlint). Every handle lookup, hover peek, identity projection, and search query filters strictly by authorized `accountIds` and returns generic `notFound` on mismatch.
