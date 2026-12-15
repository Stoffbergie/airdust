# Multi-Tenant and Safety

## Sub-features

- Workspace switcher (`[data-workspace-trigger]`) listing both fake accounts (`Acme Engineering` / `tenant-acme`, `Stoff Studio` / `tenant-studio`) and presence status options (`Available`, `Busy`, `Do not disturb`, `Be right back`, `Away`, `Offline`).
- Tenant-isolated conversation lists, search results, calendar events, and counts when switching accounts.
- Server-enforced cross-tenant write guards (`TenantMismatchError` -> HTTP `403 notPermitted` on `/local/call`) when `tenantId` is omitted across multiple accounts or does not match the target conversation/event.
- Per-connection `allowedTenants` isolation on local API/MCP tokens.

## How to get to it

Click `[data-workspace-trigger]` in `aside[aria-label="Sidebar"]` (or open Command Palette with `Cmd/Ctrl+K` and choose `Switch to Stoff Studio`).

## Driving it

- Click `[data-workspace-trigger]` to open `div[role="menu"][aria-label="Account and status"]`.
- Click the `role="menuitemradio"` containing `Stoff Studio`. Verify `[data-workspace-trigger]` updates to `Stoff Studio` and the conversation list switches to Elena Vance's DM (`19:elena_dirk@unq.gbl.spaces`).
- Re-open `[data-workspace-trigger]`, select `Busy` under `Status`, and confirm the presence indicator dot renders next to the workspace label (Available is intentionally silent; non-Available shows a dot).
- Verify cross-tenant write protection against `/local/call` with `$ACCESS_TOKEN`:
  ```sh
  curl -sS -w "\nHTTP %{http_code}\n" -X POST "$LOCAL_URL/local/call" \
    -H "Authorization: Bearer $ACCESS_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"operation":"send","arguments":{"tenantId":"tenant-acme","conversationId":"19:elena_dirk@unq.gbl.spaces","content":"must be blocked"}}'
  ```
  Confirm HTTP `403` with `"code":"notPermitted"`.
- Confirm omitting `tenantId` on a write with 2 accounts signed in also returns HTTP `403` (`"code":"notPermitted"`).

## Gotchas

- When `selfAvailability === "Available"`, the UI intentionally omits the status dot (`AGENTS.md`: a healthy state is silent). Test presence visibility with `Busy`, `DoNotDisturb`, or `Away`.
- Switching accounts clears `selected`, `messages`, and `threadRoot` before loading the new tenant's snapshot; wait for the new tenant's `[data-conversation-row]` before asserting.
