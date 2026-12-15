---
name: verify-teamdust
description: Launch an isolated fake-mode Teamdust stack (server, web UI, and seeded local CLI/MCP connection), verify readiness, drive critical flows, run correctness and performance checks, capture evidence, and tear down cleanly without touching live Microsoft Teams or other worktrees.
---

# Verify Teamdust

Proves changes in Teamdust against a fully isolated fake-mode instance (`TEAMDUST_MODE=fake`). Never touches live macOS Microsoft Teams 2 cookies, Keychain, or SQLite stores, and uses dynamic loopback ports plus a throwaway `HOME` and `TEAMDUST_DATA_DIR` so multiple worktrees run side by side safely.

> Live and read-only modes require macOS with Microsoft Teams 2 signed in. On Linux and for all automated development proof, always run in `fake` mode. Never send real Teams messages or mutate real tenants during verification.

## Launch

Run the launcher helper from the worktree root:

```sh
STATE=$(node .agents/skills/verify-teamdust/scripts/launch.mjs)
cat "$STATE"
```

It picks two free loopback ports (`TEAMDUST_PORT` and `PORT`), creates a temporary `HOME` under `/tmp/teamdust-verify-home-*` and `TEAMDUST_DATA_DIR` inside it, seeds a `0600` `local-connections.json` with a full-access `tdc_` token (and writes `~/.config/teamdust/token` inside the temp `HOME`), starts `node scripts/dev-runner.ts dev --fake` in its own process group, waits for `/health` and the Vite web server, and prints the JSON state file path on stdout.

Key fields in `$STATE`:

- `pid`: process-group leader PID of `dev-runner.ts`
- `home`: isolated `HOME` holding `.config/teamdust/local-endpoint-sample.json` and `.config/teamdust/token`
- `dataDir`: isolated `TEAMDUST_DATA_DIR` holding `cache.db` and `local-connections.json`
- `serverPort`, `webPort`, `webUrl` (`http://localhost:<webPort>/#token=<webToken>`)
- `localUrl` (`http://127.0.0.1:<serverPort>`)
- `accessToken`: seeded `tdc_...` Bearer token for CLI and MCP calls
- `logFile`: combined server + Vite stdout/stderr log

## Doctor

One command confirms the isolated stack is ready or names what is missing:

```sh
node .agents/skills/verify-teamdust/scripts/doctor.mjs "$STATE"
```

Doctor checks:

1. `process-alive`: the launched `dev-runner.ts` process is alive.
2. `server-health`: `GET http://127.0.0.1:<serverPort>/health` returns `200` with `{ ok: true, mode: "fake" }`.
3. `web-ui`: `GET http://localhost:<webPort>/` returns `200`.
4. `endpoint-published`: `<home>/.config/teamdust/local-endpoint-sample.json` exists and points at `127.0.0.1:<serverPort>` in `fake` mode.
5. `local-auth`: authenticated `POST /local/call` `{ operation: "overview" }` with `accessToken` returns `200` with both sample tenants (`tenant-acme`, `tenant-studio`).
6. `local-unauth-rejected`: unauthenticated `POST /local/call` returns `401`.
7. `origin-guard`: `POST /local/call` with a browser `Origin` header returns `403`.
8. `local-mcp`: authenticated `POST /local/mcp` JSON-RPC `initialize` returns `200` with `serverInfo.name === "teamdust"`.

## Drive

- **Web UI**: open `webUrl` from `$STATE` in an automated headless browser (headless Chrome via CDP, Playwright, or Electron). Do not strip `#token=...` from the URL; `resolveSocketUrl()` consumes the hash token into `sessionStorage` on first load. Use the accessible roles, `aria-label`, and `data-*` selectors documented in `features/`.
- **Node CLI**: build once if missing (`pnpm --filter @teamdust/cli build`), then run:
  ```sh
  HOME="$VERIFY_HOME" TEAMDUST_MODE=fake TEAMDUST_URL="$LOCAL_URL" TEAMDUST_ACCESS_TOKEN="$ACCESS_TOKEN" \
    node apps/cli/dist/bin.mjs overview --json
  ```
- **Rust CLI & MCP bridge**: build with `cargo build --locked --bins --manifest-path apps/mcp-pipe/Cargo.toml`, then run `apps/mcp-pipe/target/debug/teamdust overview --json` or send newline-delimited JSON-RPC 2.0 to `apps/mcp-pipe/target/debug/teamdust mcp` (or `node apps/cli/dist/bin.mjs mcp`) with the same environment variables, or POST directly to `http://127.0.0.1:<serverPort>/local/mcp`.
- **Correctness, speed, and test suite**:
  - Full gate (format, lint, typecheck, build, JS & Rust tests, bundle sizes, 50k-message store bench, live browser/API nav bench): `pnpm verify:all`
  - Perf and correctness suites only (after `pnpm build`): `pnpm perf:check` (supports `--only=tests,bundles,store,nav`, `--skip-browser`, `--json`, and `--update-baseline`)
- **Mapped flows**: see [features/README.md](features/README.md) for the 5 critical user flows and gotchas.

## Evidence

Store evidence **outside** `$VERIFY_HOME` and **outside** the git worktree so cleanup never deletes it and nothing gets committed accidentally:

```sh
EVIDENCE_DIR="/tmp/teamdust-evidence-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$EVIDENCE_DIR"
```

Capture what proves the change:

- **UI changes**: full-viewport screenshots (light and dark if styling changed) plus DOM state snapshots saved to `$EVIDENCE_DIR/*.png` and `$EVIDENCE_DIR/*.json`.
- **Server, store, CLI, or MCP changes**: raw JSON outputs from `/local/call`, `/local/mcp`, CLI invocations, or `pnpm perf:check --json` saved to `$EVIDENCE_DIR/*.json`, plus relevant lines from `logFile`.
- Never log or copy real Microsoft Teams cookies, tokens, or chat transcripts from a live macOS session; fake-mode fixture data is safe.

## Cleanup

Always tear down using the state file so only the captured process group is stopped:

```sh
node .agents/skills/verify-teamdust/scripts/cleanup.mjs "$STATE"
```

Never kill processes by name (`pkill`/`killall`). After cleanup, confirm your files in `$EVIDENCE_DIR` still exist.

## Helpers

- `scripts/launch.mjs`: starts an isolated fake-mode stack on dynamic ports, seeds a `tdc_` connection token, waits for readiness, and prints the state file path.
- `scripts/doctor.mjs`: verifies process health, HTTP/Vite readiness, endpoint publication, Bearer auth, 401 rejection, and MCP `initialize`.
- `scripts/cleanup.mjs`: stops only the launched process group by PID and deletes the temporary `HOME`, `dataDir`, and state file.
