# Design System: Teamdust

## Overview

Teamdust is a keyboard-first Microsoft Teams client built as Maildust's sibling: one continuous ground, hairlines instead of boxes, and typography doing the work that cards and colour do elsewhere. The conversation is the content; chrome stays out of its way.

Three things distinguish Teamdust from Maildust at a glance without shouting:

- **Warm stone, not cold carbon.** Teamdust sits on warm stone (`--ground` in `apps/web/src/index.css`) with a subtle fractal-noise grain, never Maildust's neutral `#0A0A0A` or star-field texture.
- **Chat structure, not a mailbox.** A top workspace switcher, a team tree, round monograms for people and rounded squares for spaces, a bottom-anchored transcript grouped by sender and day, and a docked composer.
- **The thread line.** A single 1px strong hairline (`border-l border-hairline-strong`) draws every parent-to-child relationship.

All colour, type, spacing, radius, and shadow tokens live in `apps/web/src/index.css` (`light-dark()`) and are enforced by `scripts/designInvariants.test.ts`. Custom themes (Grove, Ocean, Ember, Iris in `packages/shared/src/builtInThemes.ts`) derive neutral steps from the canvas in `apps/web/src/lib/themeApply.ts` without adding an accent.

## Named Rules

- **The Meaning Rule.** Everything is warm stone unless colour carries meaning: amber is a favorite star, danger red is a failure or destructive confirm word, a dot is a person's presence (always paired with words where space allows), and a tint identifies a person. Unread, open, picked, and active states use weight and neutral steps only, never colour.
- **The Thread Line Rule.** One mark draws a parent-to-child relationship: a 1px `border-l border-hairline-strong` line. It runs from a team down its channels in the sidebar, from a post's author down to its reply count in a channel, from the root post down the replies in the thread pane, and beside a quoted message or mention/reply preview. Never thicker than 1px, never coloured, never used for selection or emphasis, and never on the edge of a filled or rounded box.
- **The Silent Health Rule.** Nothing reports that things are fine. Being Available draws nothing in the sidebar; any other status draws one dot beside the workspace name. Never add an "Available" pill, an "Up to date" badge, or a sidebar profile footer. A notice bar appears only for a failure the user can act on.
- **No Microsoft branding.** "Microsoft Teams" appears only where it names the service, never Microsoft's logo, colours, or look in interface chrome.

## Typography and Layout

Hanken Grotesk (`@fontsource-variable/hanken-grotesk`) for UI and body; system monospace for code; `tabular` for times and counts.

- **Top line (`h-topline`, `pt-topline-pad`)**: shared centre line across sidebar toggle, list title/actions, and conversation header, with a bottom hairline on pane and conversation headers.
- **Sidebar (`w-sidebar`)**: workspace switcher at top (Accounts + Status radio menu in top-layer popover), places in `h-place` rows (unread counts in `text-fg`, totals in `text-muted`), then collapsible Teams whose channels hang from the thread line. Nothing sits at the bottom except the quiet "Restart to update" button when an update is downloaded.
- **List (`w-list`, `w-list-narrow` under 1100px)**: flat text filter tabs under the title (weight alone marks active, no fill chrome), `h-row` rows with 32px avatar, name + markers + time over one-line preview + unread count (shown only above 1). No hover actions on conversation rows.
- **Conversation**: bottom-anchored transcript (`px-reader`, body held to `72ch`) with 5-minute sender grouping, day dividers, hover/focus toolbar inside the row (two-step inline delete confirm, in-place edit), and docked composer below (formatting controls muted until focus, per-chat drafts).
- **Thread (`w-thread`) and members (`w-members`) drawers**: narrow the conversation on wide screens and take over the conversation pane below 820px / 620px.
- **Full-width panes (Calendar, Activity, Search)**: single column held to `max-w-[880px]` with no list beside them.

## Component Patterns

- **People vs spaces**: `SenderAvatar` is round (`rounded-full`) in one of ten stable tints (own is neutral stone) with a ringed 8px presence dot. `SpaceAvatar` is a rounded square (`rounded-row`) on `bg-soft` holding a single icon (people, camera, or hash).
- **Calendar**: flat agenda grouped by day heading ("Today" + date in `text-secondary`) with hairline-separated rows: fixed time/duration column (`Now` / `In X min` when imminent), subject + metadata line, segmented Accept / Maybe / Decline, optional Chat button, and Join (`tone="soft"`, switching to `tone="main"` when live or starting soon).
- **Activity and search results**: flat single-column rows (`max-w-[880px]`). Activity shows actor, action, location, tabular time, and preview (with the 1px thread-line cue beside non-empty mention/reply previews). Flat text filter controls stay aligned within the `880px` column without native checkboxes or filled pressed chrome; unread counts stay quiet and hide at `0`.
- **Dialogs and command palette**: one `Dialog` primitive (`apps/web/src/components/ui/dialog.tsx`) with scrim, focus trap, and focus return. High-frequency navigation (switching chats, folding sidebar, command palette) never animates; occasional dialogs/popovers use `--ease-out-quick` with `prefers-reduced-motion` collapsing scale tokens to `1`.
- **Buttons and icons**: worded `Button` tones `soft`, `plain`, and `main`; square `IconButton` where `label` is both `aria-label` and tooltip; Lucide icons at `strokeWidth={2.2}` using `ICON`, `SMALL_ICON`, and `MARKER_ICON` from `apps/web/src/components/ui/icons.tsx`.
- **Notices**: single 40px top bar only for actionable errors (Teams not signed in, refresh failed) with a single "Try again" action, disappearing when resolved.

## Don't

- Never introduce a purple, indigo, or navy accent token or a second tone for the sidebar; the sidebar shares `--ground` with every other pane.
- Never borrow Maildust's neutral carbon greys (`#0A0A0A` / `#FCFCFC`) or its star-field texture.
- Never put hover action buttons on conversation rows, tactile press scaling on flat rows/places/options, or a glow/border around the active item; draw keyboard focus inset (`focus-inset`) on rows so it never clips.
- Never place boxed cards or raised surfaces in main panes.
