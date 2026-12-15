# Product

<!-- impeccable:product-schema 1 -->

Written from the owner's principles in `AGENTS.md` and their direct brief for the interface. Lines marked _(inferred)_ were not confirmed by the owner in an interview.

## Platform

web

The web UI ships inside an Electron shell on macOS (`dev.stoff.teamdust`, inset title bar, window-drag regions) backed by a local Effect 4 server on Node 26. It also runs in a browser against that server during development. A native Rust CLI and MCP server (`teamdust`) work beside `Teamdust.app`, or standalone through `Teamdust Helper.app`.

## Users

One person: the owner, who spends the working day in Microsoft Teams across more than one tenant, in chats, channels and meetings, and wants to get through all of it from the keyboard. They judge the app by how it feels in daily use. _(inferred)_ Agents the owner runs on the same Mac are the second audience, through the CLI and MCP server, never through this interface.

## Product Purpose

Microsoft Teams is slow, heavy and noisy. Teamdust reuses the Teams 2 session already signed in on the Mac, mirrors conversations, channels, messages, presence and meetings into a local SQLite and FTS5 cache, and puts every capability behind a calm keyboard-first interface, a CLI and an MCP server. The user never signs in to anything. Success is Teams that feels instant to read, triage and answer.

## Positioning

It reads the Teams session the Mac already has, so switching chats, opening a thread and searching every message come from a local database in milliseconds. It is the sibling of Maildust: the same hand, tuned for conversation instead of mail.

## Operating Context

- The owner runs the packaged app all day beside their other work, usually next to Maildust. The two must be told apart at a glance without either one shouting: Maildust sits on cold carbon, Teamdust on warm stone, and Teamdust's structure is a chat's, not a mailbox's.
- The interaction model is keyboard-first: single-key shortcuts, a command palette, type to reply, moving on to the next chat.
- Places the owner uses: Chats (All, Direct, Groups, Meetings), Unread, Activity, Saved, Snoozed and Calendar, then Teams with their channels. Channels open a post with its replies in a thread beside the channel.
- More than one tenant can be signed in. The workspace switcher at the top of the sidebar names the one on screen and holds the others, with the owner's own status.
- No shortcut is printed anywhere in the interface. The shortcuts reference opens only from the command palette.

## Capabilities and Constraints

- Reads from the local cache: chats and channels, messages with reactions, edits and quoted replies, thread replies, members and presence, meetings, and search across every message.
- Writes go to Teams and update the screen optimistically: send (formatting, mentions, attachments, quote reply, thread reply), edit, delete, react, mark read or unread, favorite, set status, answer a meeting invite, start a chat.
- Saved and Snoozed are Teamdust's own state, kept by its server. A snoozed chat leaves the lists until its time.
- Engine states the interface must handle: Teams 2 not signed in, the local server unreachable, a sync or a write that failed.
- Local tokens let the CLI or an MCP client act as the owner on this Mac. A token is shown once, when it is made.
- Development away from macOS runs against fake data (`pnpm dev:fake`); live mode needs macOS with Microsoft Teams 2 signed in.

## Brand Commitments

- In theme with the owner's other products: disciplined monochrome on stone, crisp type, tactile grain. Colour carries meaning only.
- The owner rejects generic generated-looking interface on sight. Named rejections: purple or indigo dark mode, glowing accent bars on the left of rounded sidebar items, two-tone navy sidebar cards, chat-app profile footers, a lone green "Available" pill at the bottom of the sidebar, generic boxed cards.
- Never Microsoft's name, logo, colours or look for the interface itself. "Microsoft Teams" appears only where it names the service.

## Evidence on Hand

No marketing claims, testimonials or metrics exist. Measured facts in `AGENTS.md` are the only numbers that may be quoted.

## Product Principles

1. **Speed.** Switching chats, reading threads and searching every message happen from local SQLite in milliseconds. Lists are virtualised; writes are optimistic.
2. **Complete Teams coverage.** Direct and group chats, teams and channels with threaded replies, reactions, edits, quote replies, read and unread, search, presence, and meetings with one-click join.
3. **Keyboard-first and calm.** Single-key navigation, a command palette, built-in themes, light and dark. No shortcut printed outside the reference.
4. **Nothing on screen without a job.** A healthy state is silent; status appears only when it changes what the user should do.
5. **Agent-native.** Scoped local tokens, dry-run previews, undo by id, and a fast native CLI and stdio MCP bridge.

## Accessibility & Inclusion

Every action is reachable from the keyboard; shortcuts are listed in a reference the user opens from the command palette, never printed in the interface. Text meets WCAG AA contrast on every surface in light and dark, and presence is always named in words beside its colour. _(inferred)_ Motion stays short and respects reduced-motion settings.
