# Chats and Triage

## Sub-features

- Sidebar places navigation (`Chats`, `Unread`, `Activity`, `Saved`, `Snoozed`, `Calendar`) and collapsible `Teams` channel tree.
- Chat kind filter tabs (`All`, `Direct`, `Groups`, `Meetings`) inside `Chats`.
- Keyboard list navigation (`j` / `k`) with live selected-row indicator (`[data-conversation-row][aria-current="true"]`).
- Triage actions: mark read/unread (`u`), favorite (`f`), save (`s`), snooze (`h`), and Command Palette (`Cmd/Ctrl+K`).

## How to get to it

Open `webUrl` from `$STATE`. The app lands on `Chats` in `Acme Engineering` (`tenant-acme`) with `[data-conversation-row]` items populated and the first conversation opened automatically.

## Driving it

- Wait for `document.querySelectorAll('[data-conversation-row]').length >= 3`.
- Move down and up with `j` and `k` (while focus is outside editable inputs); verify `[data-conversation-row][aria-current="true"]` changes and the thread pane header updates.
- Click kind filter buttons (`Direct`, `Groups`, `Meetings`, `All`) inside `section[aria-label="Chats"]` to filter conversation rows.
- Press `u` (read/unread), `f` (favorite star `aria-label="Favorite"`), or `s` (saved bookmark `aria-label="Saved"`), then switch to `Saved` or `Unread` in `nav[aria-label="Places"]` to confirm counts and list membership update.
- Press `h` to open the Snooze modal, choose a snooze preset, and verify the conversation appears under `Snoozed`.
- Click any channel button (`[data-channel]`) inside `nav[aria-label="Teams"]` to switch into channel view.

## Gotchas

- Single-key shortcuts (`j`, `k`, `u`, `f`, `s`, `h`, `/`, `c`, `r`) are intentionally ignored when focus is inside an `<input>`, `<textarea>`, `<select>`, or `contentEditable` element (including Tiptap's composer).
- `Unread` and `Chats` badges update asynchronously after RPC completion; wait for the row marker or sidebar count to settle rather than asserting immediately after `keydown`.
- `Saved` has two tabs (`Chats` and `Messages` for bookmarked messages); check which tab is active when inspecting saved items.
