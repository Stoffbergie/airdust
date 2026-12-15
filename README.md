# Teamdust

**Microsoft Teams at the speed of a keypress.**

A fast, keyboard-first Microsoft Teams desktop client, CLI, and MCP server for macOS. Teamdust reads your local macOS Microsoft Teams 2 session, caches conversations, channels, messages, presence, and calendar events in a local SQLite + FTS5 database for instant switching and search, and syncs live with Teams.

This project is independent and is not affiliated with, endorsed by, or supported by Microsoft.

## Install

On Apple Silicon macOS (Sonoma 14+):

```sh
brew install --cask stoffbergie/tap/teamdust       # Desktop app + `teamdust` CLI
brew install --cask stoffbergie/tap/teamdust-cli   # Standalone CLI & MCP server (Teamdust Helper.app)
```

Signed and notarized `Teamdust-arm64.dmg` builds are also published on [GitHub Releases](https://github.com/Stoffbergie/teamdust/releases). Once installed, `Teamdust.app` checks for updates quietly in the background and shows a single **Restart to update** button in the sidebar when a new version is ready.

## Architecture

- `apps/server`: Effect 4 Node 26 server (local `node:sqlite` + FTS5 cache, Teams 2 cookie/Keychain/CDL reader, Teams API & real-time sync, fake sample mode, WebSocket RPC, local CLI/MCP API)
- `apps/web`: React 19 + Vite+ + Tailwind 4 + TanStack Router + `@effect/atom-react` UI
- `apps/desktop`: Electron shell bundling `apps/server` and `apps/web`
- `apps/cli`: `teamdust` CLI manifest generator and Node fallback
- `apps/mcp-pipe`: Native Rust `teamdust` CLI, stdio MCP bridge, and `teamdust-helper` launcher
- `packages/contracts`, `packages/shared`: Effect Schema RPC contracts, message formatters, themes, and shared helpers

## CLI and MCP

Use `teamdust` alongside `Teamdust.app` or standalone via `Teamdust Helper.app`:

```sh
teamdust init --claude     # create scoped local token and register Claude Desktop MCP (also --claude-code, --cursor, --codex)
teamdust doctor            # verify token permissions, endpoint, and server health
teamdust overview          # accounts, unread counts, permissions, and sync state
teamdust conversations --filter unread
teamdust search "FTS5"
teamdust send <conversationId> --content "Hello" --dry-run
teamdust triage <conversationId> --action save
teamdust undo <undoId>
teamdust mcp               # stdio JSON-RPC 2.0 MCP server
```

Build the macOS desktop app with `pnpm build:desktop` (pass `-- --release` for auto-update archives) or the standalone helper bundle with `pnpm build:helper`.

## Development

Requires Node `26.14.0` and pnpm `12`.

```sh
pnpm install
pnpm dev:fake          # sample multi-tenant Teams data (works on Linux & macOS)
pnpm dev               # against your local macOS Microsoft Teams 2 session
pnpm dev:readonly      # live read-only mode (refuses writes)
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Security & Privacy

No Teamdust servers, accounts, or analytics. Everything stays on your machine and local endpoints bind strictly to `127.0.0.1`. Do not paste tokens, cookie database contents, or private chat transcripts into issues.

## License

MIT. See [LICENSE](LICENSE).
