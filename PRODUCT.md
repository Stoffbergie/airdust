# Product

## Platform

macOS desktop app (`dev.stoff.teamdust`) built with Electron hosting a Vite+ React web UI backed by a local Effect 4 Node 26 server, plus a native Rust CLI and MCP server (`teamdust`) that works both alongside `Teamdust.app` and standalone via `Teamdust Helper.app`.

## Purpose

Microsoft Teams is slow, heavy, and noisy. Teamdust reuses the Teams 2 session already signed in on the Mac, mirrors conversations, channels, messages, presence, and meetings into a local WAL SQLite + FTS5 cache for instant navigation and search, and exposes every capability through a calm keyboard-first interface, CLI, and MCP server.

## Product Principles

1. **Speed.** Switching chats, reading threads, and searching across messages happen from local SQLite in milliseconds. Lists are virtualised; writes update optimistically.
2. **Complete Teams coverage.** 1:1 and group chats, Teams and Channels with threaded replies, reactions, edits, quote-replies, read/unread, global search, presence, and Calendar meetings with one-click join.
3. **Keyboard-first and calm.** Single-key navigation, `⌘K` command palette, built-in themes, light and dark mode, silent healthy state. No inline shortcut clutter.
4. **Agent-native.** Scoped local tokens, dry-run previews, undo by id, and a fast native Rust CLI and stdio MCP bridge.
