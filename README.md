# Teamdust

**Microsoft Teams at the speed of a keypress.**

A fast, keyboard-first Microsoft Teams desktop client, CLI, and MCP server for macOS. Teamdust reads your local macOS Microsoft Teams 2 session, caches conversations, channels, messages, presence, and calendar events in a local SQLite + FTS5 database for instant switching and search, and syncs live with Teams.

This project is independent and is not affiliated with, endorsed by, or supported by Microsoft.

## Architecture

- `apps/server`: Effect 4 Node 26 server (local `node:sqlite` + FTS5 cache, Teams 2 cookie/Keychain/CDL reader, Teams API & real-time sync, fake sample mode, WebSocket RPC, local CLI/MCP API)
- `apps/web`: React 19 + Vite+ + Tailwind 4 + TanStack Router + `@effect/atom-react` UI
- `apps/desktop`: Electron shell bundling `apps/server` and `apps/web`
- `packages/contracts`, `packages/shared`: Effect Schema RPC contracts, message formatters, themes, and shared helpers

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
