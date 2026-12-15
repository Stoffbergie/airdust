<p align="center">
  <img src="site/public/icon-192.png" width="84" height="84" alt="Teamdust icon">
</p>

<h1 align="center">Teamdust</h1>

<p align="center">
  <strong>Let the dust settle.</strong><br>
  A fast, lightweight Microsoft Teams app, CLI, and MCP server for macOS.
</p>

<p align="center">
  <a href="https://github.com/Stoffbergie/teamdust/releases/latest"><img src="https://img.shields.io/github/v/release/Stoffbergie/teamdust?style=flat-square&label=release&color=262626&labelColor=111111" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20silicon-262626?style=flat-square&labelColor=111111&logo=apple&logoColor=eeeeee" alt="macOS on Apple silicon">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-262626?style=flat-square&labelColor=111111" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://teamdust.stoff.dev/download"><strong>Download for macOS</strong></a>
  &nbsp;·&nbsp;
  <a href="https://teamdust.stoff.dev">Website</a>
  &nbsp;·&nbsp;
  <a href="#cli-and-mcp">CLI &amp; MCP</a>
  &nbsp;·&nbsp;
  <a href="#build-from-source">Build from source</a>
</p>

<br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="site/public/media/hero-poster.webp">
    <source media="(prefers-color-scheme: dark)" srcset="site/public/media/style-2-midnight-obsidian.webp">
    <img src="site/public/media/hero-poster.webp" alt="Teamdust chats on macOS">
  </picture>
</p>

<br>

Teamdust has no accounts or servers of its own. Keep the official Microsoft Teams app installed and signed in on your Mac; Teamdust reads that local session, caches chats, channels, messages, and calendar events in a local SQLite + FTS5 database, and syncs live directly with Microsoft Teams. Press `⌘K` inside the app for commands, themes, and the keyboard shortcuts reference.

## Everyday workflow

- **Local-first speed and instant search:** Chats, channels, and your calendar open from `~/Library/Application Support/Teamdust/cache.db` first and sync in the background. Press `/` to search cached messages across chats and channels, or `⌘F` to find inside an open thread.
- **Focused triage:** Unread, Activity, Saved, and Snoozed live in their own views so mentions and direct questions stay separate from noise. Navigate with `J`/`K`, mark read with `U`, favorite with `F`, mute with `M`, save with `S`, snooze with `H`, and quote-reply with `R`.
- **Calendar and built-in meetings:** Today and tomorrow sit in one list with inline **Accept**, **Maybe**, **Decline**, and **Join** controls. Join calls inside Teamdust (with device picker, join muted, screen share, and hold `Space` for push-to-talk), or hand off to official Microsoft Teams in one click whenever you need company recording or DLP.
- **Customizable themes:** Ships with five built-in themes (Teamdust, Grove, Ocean, Ember, and Iris) in light and dark modes, plus custom theme support to restyle colours, typography, and spacing.
- **Quiet background updates:** Signed with an Apple Developer ID, notarized by Apple, and published with `SHA256SUMS`. Updates download quietly from GitHub Releases and show a single **Restart to update** button in the sidebar when ready.

## Install

Requires a Mac with Apple silicon running macOS 14 (Sonoma) or later and Microsoft Teams signed in on the same Mac.

```sh
brew install --cask stoffbergie/tap/teamdust      # desktop app + `teamdust` CLI
brew install --cask stoffbergie/tap/teamdust-cli  # standalone CLI & MCP server only
```

Or [download the DMG directly](https://teamdust.stoff.dev/download) from [GitHub Releases](https://github.com/Stoffbergie/teamdust/releases) and drag Teamdust to Applications.

## CLI and MCP

Use `teamdust` alongside `Teamdust.app` or standalone via `Teamdust Helper.app`:

- **With `Teamdust.app`:** installing via Homebrew links `teamdust` automatically, or link it from inside the app and create a scoped token via `⌘K → Connect an agent`.
- **Standalone CLI / MCP only (no desktop app):** run `brew install --cask stoffbergie/tap/teamdust-cli` (or download [`teamdust-cli-arm64.tar.gz`](https://teamdust.stoff.dev/download/cli) and run `./install.sh`), then run `teamdust init` in your terminal.

```sh
teamdust init --claude     # create local token and configure Claude Desktop MCP (also --claude-code, --cursor, --codex)
teamdust doctor            # verify endpoint, server health, token permissions, and helper
teamdust overview
teamdust conversations --filter unread
teamdust search "Q4 forecast"
teamdust send <conversationId> --content "Ready for 2pm" --dry-run
teamdust triage <conversationId> --action save
teamdust undo <undoId>
```

The CLI and MCP server expose the same 19 compact operations (`overview`, `accounts`, `conversations`, `messages`, `search`, `teams`, `activity`, `people`, `presence`, `calendar`, `triage`, `undo`, `send`, `edit`, `delete`, `react`, `create-chat`, `rsvp`, and `set-presence`) with `--json`, `--dry-run` previews, and undo by id.

For MCP clients (use `/opt/homebrew/bin/teamdust` if installed via Homebrew):

```json
{
  "mcpServers": {
    "teamdust": {
      "command": "/opt/homebrew/bin/teamdust",
      "args": ["mcp"]
    }
  }
}
```

The token is read automatically from `~/.config/teamdust/token` (`0600`) or `TEAMDUST_ACCESS_TOKEN`. Run `teamdust guide` for the full command reference.

## How it works

```mermaid
flowchart LR
  m365[("Microsoft 365")] <-- "sync" --> teams["Microsoft Teams (signed in)"]
  teams -- "local session" --> teamdust["Teamdust"]
  m365 <-- "direct API & realtime" --> teamdust
  teamdust <--> cache[("cache.db (SQLite + FTS5)")]
  cli["CLI & MCP"] <--> teamdust
```

- `apps/server`: Effect 4 Node 26 server (local `node:sqlite` + FTS5 cache, Teams 2 session reader, Microsoft Teams API and real-time sync, calling signaling, WebSocket RPC, local CLI/MCP API)
- `apps/web`: React 19 + Vite+ + Tailwind 4 UI
- `apps/desktop`: Electron shell bundling `apps/server` and `apps/web`
- `apps/cli`: `teamdust` CLI manifest generator and Node fallback
- `apps/mcp-pipe`: Native Rust `teamdust` CLI, stdio MCP bridge, and helper launcher
- `packages/contracts`, `packages/shared`: Effect Schema RPC contracts, themes, message formatters, and shared helpers
- `site`: Static website for [teamdust.stoff.dev](https://teamdust.stoff.dev)

## Build from source

Requires Node `26.14.0`, pnpm `12`, and Rust (for `apps/mcp-pipe`).

```sh
pnpm install
pnpm dev:fake          # sample workspace (works on Linux and macOS)
pnpm dev               # against your local macOS Microsoft Teams session
pnpm dev:readonly      # live read-only mode (refuses writes)
pnpm build:desktop     # release/mac-arm64/Teamdust.app
pnpm build:helper      # release/mac-arm64/Teamdust Helper.app (standalone CLI/MCP)
```

## Privacy & license

No Teamdust servers, accounts, or analytics. Your messages and calendar sync directly between your Mac and Microsoft Teams; Teamdust itself only contacts GitHub Releases for update checks (messages that embed externally hosted images load those image URLs directly when viewed). Local cache and search files stay in `~/Library/Application Support/Teamdust` (protected by FileVault when enabled), and local CLI/MCP endpoints bind strictly to `127.0.0.1`. Do not paste tokens, cookie database contents, or private chat transcripts into issues.

[MIT](LICENSE). Independent project, not affiliated with, endorsed by, or supported by Microsoft.
