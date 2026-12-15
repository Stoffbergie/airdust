# Teamdust Critical Flows

Only the core user flows where the product is broken if they fail:

1. [Chats and Triage](chats-and-triage.md) — navigating places and channels, keyboard `j`/`k` selection, kind tabs (`All`, `Direct`, `Groups`, `Meetings`), and unread/favorite/saved/snooze triage.
2. [Messaging and Threads](messaging-and-threads.md) — reading message transcripts, loading older history, composing and sending messages with formatting/`@mentions`, quote replies, thread replies, reactions, pin/bookmark, and edit/delete.
3. [Search and Calendar](search-and-calendar.md) — FTS5 full-text search (`/`), jumping to hits, Activity mentions/reactions feed, and Calendar agenda with RSVP actions.
4. [Multi-Tenant and Safety](multi-tenant-and-safety.md) — switching workspaces (`Acme Engineering` and `Stoff Studio`), setting presence, enforcing cross-tenant write guards (`TenantMismatchError`), and verifying `allowedTenants` scoping.
5. [Local CLI and MCP](local-cli-and-mcp.md) — scoped Bearer auth on `/local/call` and `/local/mcp`, Node and Rust `teamdust` CLI operations, `dry-run` previews, `undo`, and JSON-RPC 2.0 MCP stdio/HTTP transport.
