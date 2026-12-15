# Local CLI and MCP

## Sub-features

- Loopback HTTP API (`POST /local/call`, `POST /local/mcp`) gated by SHA-256 hashed `tdc_` Bearer tokens stored at `0600` in `<dataDir>/local-connections.json`.
- Scoped permission groups (`read`, `organise`, `send`, `calendar`, `presence`) and optional `allowedTenants`.
- Mutating operations with `--dry-run` preview (`sentAs` tenant + UPN confirmation) and reversible `undo` tokens (`u_*`).
- Node CLI (`apps/cli/dist/bin.mjs`) and native Rust CLI/MCP stdio bridge (`apps/mcp-pipe/target/debug/teamdust`).

## How to get to it

Ensure the isolated stack from `launch.mjs` is running and `doctor.mjs "$STATE"` passed. Extract env vars from `$STATE`:

```sh
eval "$(node -e 'const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(`export VERIFY_HOME=${JSON.stringify(s.home)} LOCAL_URL=${JSON.stringify(s.localUrl)} ACCESS_TOKEN=${JSON.stringify(s.accessToken)}`);' "$STATE")"
```

## Driving it

- **CLI overview & search** (build CLI first if missing: `pnpm --filter @teamdust/cli build`):
  ```sh
  HOME="$VERIFY_HOME" TEAMDUST_MODE=fake TEAMDUST_URL="$LOCAL_URL" TEAMDUST_ACCESS_TOKEN="$ACCESS_TOKEN" \
    node apps/cli/dist/bin.mjs overview --json
  HOME="$VERIFY_HOME" TEAMDUST_MODE=fake TEAMDUST_URL="$LOCAL_URL" TEAMDUST_ACCESS_TOKEN="$ACCESS_TOKEN" \
    node apps/cli/dist/bin.mjs search "SQLite" --json
  ```
- **Dry-run send & triage + undo**:
  ```sh
  HOME="$VERIFY_HOME" TEAMDUST_MODE=fake TEAMDUST_URL="$LOCAL_URL" TEAMDUST_ACCESS_TOKEN="$ACCESS_TOKEN" \
    node apps/cli/dist/bin.mjs send "19:maya_dirk@unq.gbl.spaces" --tenant-id tenant-acme --content "Dry run check" --dry-run --json
  ```
  Run `triage "19:maya_dirk@unq.gbl.spaces" --tenant-id tenant-acme --action unsave --json`, capture `undoId`, then run `undo "<undoId>" --json` to revert.
- **MCP JSON-RPC 2.0 over stdio** (Node or Rust `teamdust mcp`):
  ```sh
  printf '%s\n%s\n' \
    '{"jsonrpc":"2.0","id":1,"method":"initialize"}' \
    '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | HOME="$VERIFY_HOME" TEAMDUST_MODE=fake TEAMDUST_URL="$LOCAL_URL" TEAMDUST_ACCESS_TOKEN="$ACCESS_TOKEN" \
    node apps/cli/dist/bin.mjs mcp
  ```
  Verify `initialize` returns `serverInfo.name === "teamdust"` and `tools/list` includes `overview`, `conversations`, `search`, and `send`.

## Gotchas

- Always pass `TEAMDUST_MODE=fake` (and `HOME="$VERIFY_HOME"` or explicit `TEAMDUST_URL` + `TEAMDUST_ACCESS_TOKEN`) so the CLI reads the isolated `local-endpoint-sample.json` instead of any live `~/.config/teamdust/local-endpoint.json`.
- Mutating CLI calls (`send`, `triage`, `rsvp`, `set-presence`, `create-chat`) require `--tenant-id <tenantId>` whenever multiple accounts are signed in (fake mode always has 2 accounts).
- CLI flag names are kebab-case (`--tenant-id`, `--dry-run`) and automatically converted to camelCase (`tenantId`, `dryRun`).
