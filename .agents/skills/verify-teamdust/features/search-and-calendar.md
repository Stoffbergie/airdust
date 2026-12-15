# Search and Calendar

## Sub-features

- Local SQLite FTS5 message search opened via `/` or the `Search` button (`aria-label="Search"`), showing `[data-search-hit]` results with highlighted terms.
- Clicking a search hit opens the target conversation and closes search mode.
- Activity feed (`Activity` in `nav[aria-label="Places"]`) showing `[data-activity-row]` mentions, replies, and reactions that jump to the source conversation.
- Calendar agenda (`Calendar` in `nav[aria-label="Places"]`) listing `[data-agenda-row]` events grouped by day with `Accept`, `Maybe`, and `Decline` RSVP controls.

## How to get to it

- **Search**: press `/` (outside an editable field) or click `button[aria-label="Search"]` in the list header.
- **Activity**: click `Activity` inside `nav[aria-label="Places"]`.
- **Calendar**: click `Calendar` inside `nav[aria-label="Places"]`.

## Driving it

- Press `/` and wait for `input[aria-label="Search chats and messages"]`.
- Type `"SQLite"` and wait past the 120 ms debounce for `document.querySelectorAll('[data-search-hit]').length >= 1`.
- Click the first `[data-search-hit]` and verify the search input closes and the target conversation transcript opens.
- Click `Activity` in `nav[aria-label="Places"]`, confirm `[data-activity-row]` items render, and click one to jump into its conversation.
- Click `Calendar` in `nav[aria-label="Places"]`, wait for `[data-agenda-row]` rows, click `Maybe` inside a non-organizer event's `div[role="group"][aria-label^="Respond to "]`, and verify the button reflects the updated RSVP state.

## Gotchas

- Search queries are debounced by 120 ms before issuing the `messages.search` RPC; always wait on `[data-search-hit]` (or the empty state text) instead of checking synchronously.
- Search is tenant-scoped to the active account; switching from `Acme Engineering` to `Stoff Studio` changes which messages FTS5 returns.
- Calendar events where `responseStatus === "organizer"` render `"You're organising"` instead of Accept/Maybe/Decline buttons.
