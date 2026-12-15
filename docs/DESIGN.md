---
name: Teamdust
description: A quiet chat client on one warm stone ground, keyboard first, where a single hairline draws every thread.
colors:
  ground: "#0C0A09"
  faint-fill: "#131110"
  open-fill: "#1A1715"
  soft-fill: "#1C1917"
  chip: "#23201D"
  send: "#2B2724"
  hairline: "#1C1917"
  hairline-strong: "#2B2724"
  text-primary: "#F5F3F0"
  text-body: "#DDD8D2"
  text-read: "#BFB9B1"
  icon: "#A8A29A"
  text-secondary: "#9A948C"
  text-muted: "#8F8981"
  favorite: "#E9A23B"
  danger: "#E8806F"
  presence-available: "#6CBF8A"
  presence-busy: "#E0705C"
  presence-away: "#DBA54A"
  field: "#100E0C"
  panel: "#12100E"
  panel-border: "#2B2724"
  panel-divider: "#1E1B18"
  popover: "#161412"
  popover-border: "#2B2724"
  popover-chosen: "#221F1C"
  light-ground: "#FAF9F7"
  light-faint-fill: "#F4F2EF"
  light-open-fill: "#EEEBE7"
  light-soft-fill: "#EBE8E4"
  light-chip: "#E6E2DD"
  light-send: "#E3DFD9"
  light-hairline: "#EBE8E4"
  light-hairline-strong: "#D6D1CA"
  light-text-primary: "#1C1917"
  light-text-body: "#292524"
  light-text-read: "#44403C"
  light-icon: "#57534E"
  light-text-secondary: "#5F5953"
  light-text-muted: "#655F59"
  light-favorite: "#A86A05"
  light-danger: "#B2382A"
  light-presence-available: "#2F8A57"
  light-presence-busy: "#C4432F"
  light-presence-away: "#A86A05"
  light-surface: "#FFFFFF"
  light-surface-border: "#DCD7D0"
  light-popover-chosen: "#EFECE8"
typography:
  title:
    fontFamily: Hanken Grotesk
    fontSize: 20px
    fontWeight: 600
    lineHeight: 26px
    letterSpacing: -0.012em
  heading:
    fontFamily: Hanken Grotesk
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: -0.005em
  body:
    fontFamily: Hanken Grotesk
    fontSize: 15px
    fontWeight: 400
    lineHeight: 23px
  ui:
    fontFamily: Hanken Grotesk
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  label:
    fontFamily: Hanken Grotesk
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
  meta:
    fontFamily: Hanken Grotesk
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
  code:
    fontFamily: ui-monospace
    fontSize: 12.5px
    fontWeight: 400
    lineHeight: 20px
rounded:
  row: 8px
  button: 7px
  popover: 10px
  field: 10px
  panel: 14px
  clip: 6px
  segment: 5px
  person: 9999px
spacing:
  sidebar: 208px
  list: 344px
  list-narrow: 296px
  thread: 384px
  members: 264px
  top-line: 56px
  top-line-padding: 12px
  row: 56px
  place: 32px
  icon-button: 30px
  small-button: 26px
  reader-margin: 28px
  measure: 72ch
  agenda: 880px
  panel-top: 104px
  field-row: 48px
  option: 36px
  chip: 26px
components:
  icon-button:
    size: 30px
    rounded: "{rounded.button}"
    textColor: "{colors.icon}"
  place-row-active:
    backgroundColor: "{colors.soft-fill}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.row}"
    height: 32px
    padding: 0 10px
  conversation-row-open:
    backgroundColor: "{colors.open-fill}"
    rounded: "{rounded.row}"
    height: 56px
    padding: 0 12px
  composer:
    backgroundColor: "{colors.field}"
    rounded: "{rounded.field}"
    padding: 10px 14px 4px
  send-button:
    backgroundColor: "{colors.send}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.button}"
    height: 26px
    padding: 0 10px
  commit-button:
    backgroundColor: "{colors.text-primary}"
    textColor: "{colors.ground}"
    rounded: "{rounded.button}"
    height: 30px
    padding: 0 14px
  reaction:
    backgroundColor: "{colors.soft-fill}"
    textColor: "{colors.text-read}"
    rounded: "{rounded.person}"
    height: 26px
    padding: 0 9px
  message-toolbar:
    backgroundColor: "{colors.popover}"
    rounded: "{rounded.button}"
    height: 28px
  panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.panel}"
  option-chosen:
    backgroundColor: "{colors.popover-chosen}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.row}"
    height: 36px
    padding: 0 14px
---

# Design System: Teamdust

## Overview

Teamdust is a Microsoft Teams client for one person who lives on the keyboard. It is the sibling of Maildust and is built by the same hand: one ground, hairlines instead of boxes, type doing the work that cards and colour do elsewhere. It is an Operate surface. The conversation is the content; the chrome stays out of its way.

It must never be mistaken for Maildust at a glance, and never earn that by shouting. Three things tell them apart:

- **Stone, not carbon.** Maildust sits on a true-neutral `#0A0A0A`. Teamdust sits on warm stone, `#0C0A09` dark and `#FAF9F7` light, with every grey step carrying the same faint warmth.
- **A chat's structure, not a mailbox's.** A workspace switcher where Maildust has accounts, a team tree, people as round monograms and spaces as rounded squares, a transcript that groups by sender and by day and is anchored to the newest message, a composer docked under it.
- **The thread line.** One 1px strong hairline draws every parent-to-child relationship in the app. See "The Thread Line Rule".

Every action has a key, and no key is printed anywhere: not on buttons, not in tooltips, not in the command palette. The shortcuts reference opens only when asked for from the command palette.

Colours, sizes and type steps are theme tokens, and components use them by name (`bg-soft`, `text-secondary`, `text-title`, `h-row`, `w-list`). Do not scatter literal values through components. Tokens live in `apps/web/src/index.css`; each colour is written once with `light-dark()`.

## Colors

Tailwind's stone ramp, tuned by hand: a near-black warm ground, one step up for hover, one more for what is open, and warm grey text. Colour appears only where it means something.

### Neutral

- **Ground** (`#0C0A09` dark, `#FAF9F7` light): the window and every pane, under a fractal-noise grain (`--grain`, 256px tile, 3.2%). The page paints the ground before any script runs.
- **Faint fill** (`#131110`): hover on a row and on a message.
- **Open fill** (`#1A1715`): the open conversation in the list.
- **Soft fill** (`#1C1917`): the active place or channel, a space's icon, a reaction, a hovered icon button, an attachment.
- **Chip** (`#23201D`): a pressed or active toggle, your own reaction, a chosen person in New Chat.
- **Send** (`#2B2724`): the pane's primary worded button.
- **Hairline** (`#1C1917`) between panes and between agenda rows; **strong hairline** (`#2B2724`) for the thread line, quotes, the composer border and segmented controls.
- **Text ladder**: primary `#F5F3F0`, message body `#DDD8D2`, read names and previews `#BFB9B1`, icons `#A8A29A`, secondary labels and times `#9A948C`, muted counts and quiet previews `#8F8981`. Every step keeps 4.5:1 on each fill it can sit on, the chip and a popover's chosen row included (lowest: muted on chip, 4.68:1 dark, 4.88:1 light).
- **Surfaces over the app**: dialogs and the command palette are `#12100E` with a `#2B2724` border and `#1E1B18` dividers; menus and the message toolbar `#161412` with the same border; the chosen row in any of them `#221F1C`; a text field `#100E0C`. In light all three surfaces are white with a `#DCD7D0` border.
- **Unread** is weight and brightness, never colour: an unread row's name is primary text at 600 and its count is primary text. Read rows step down to read and muted text.

### Meaning

- **Favorite** (`#E9A23B` dark, `#A86A05` light): the star on a favorite chat and its header button. Nothing else.
- **Danger** (`#E8806F` dark, `#B2382A` light): the words of a failed send or sync, and the Delete and Revoke words in a two-step confirm.
- **Presence** (available `#6CBF8A`, busy and do not disturb `#E0705C`, away and be right back `#DBA54A`, offline is the muted grey): an 8px dot on a person's monogram, always paired with the word in the header, the members list or the status menu.
- **Sender tints**: ten muted monogram tints chosen stably from the person's id; your own is neutral stone.

### Named Rules

**The Meaning Rule.** Everything is stone unless the colour says something: amber is a favorite, red is a failure or a destructive word, a dot is a person's presence, a tint is a person. Unread, open, picked and active are shown with weight and grey steps.

**The Thread Line Rule.** One mark draws a relationship: a 1px line in the strong hairline. It runs from a team down its channels in the sidebar, from a post's author down to its reply count in a channel, from the root post down the replies in the thread pane, and beside a quoted message. It is never thicker than 1px, never coloured, never used for selection or emphasis, and never on the edge of a filled or rounded box.

**The Silent Health Rule.** Nothing reports that things are fine. Being Available draws nothing in the sidebar; any other status draws one dot beside the workspace name. A notice bar appears only for a failure the user can act on.

**The Light Theme Rule.** Light is the same ramp reversed on `#FAF9F7`, with floating surfaces raised to white. The appearance follows the system unless the user picks Light or Dark.

### Themes

The values above are the default theme, Teamdust. The command palette's "Theme and appearance" also offers Grove, Ocean, Ember and Iris, each a canvas with optional text colours. `apps/web/src/lib/themeApply.ts` derives every other token from the canvas: fills and hairlines step toward white in dark and toward black in light, floating surfaces rise toward white, and text steps are mixed between the ink and the canvas. A theme never adds an accent; the Meaning colours stay as they are.

## Typography

**Family:** Hanken Grotesk, variable, bundled from `@fontsource-variable/hanken-grotesk`. Code is the system monospace. Times and counts use tabular numerals (`tabular`). Nothing is smaller than 12px except monograms.

### Hierarchy

- **Title** (600, 20/26, -0.012em): the place name over a list or a pane. While searching, the query takes its place at the same size.
- **Heading** (600, 15/20, -0.005em): the open conversation's name, a drawer's or dialog's name, a meeting's subject.
- **Body** (400, 15/23): message text, in the transcript and the composer, held to 72ch.
- **UI** (400, 14/20; 600 for an unread name, a sender's name and the active tab): sidebar, rows, fields, buttons.
- **Label** (400, 13/18): previews, subtitles, quotes, section labels, small buttons.
- **Meta** (400, 12/16): times, counts, day lines, key caps.
- **Code** (12.5/20, monospace): inline code, tokens, commands.
- **Monograms** (600, .02em): 9/12 in a 20px icon, 11/14 in 28px, 12/14 in 32px, 13/16 in 36px.

## Layout

Panes side by side, no cards, no raised surfaces, no shadows in the main window.

- **Top line**: 56px tall with 12px top padding in every pane, so everything on it shares one centre line: the sidebar toggle, the list title with search and new chat, the conversation's icon, name and actions. The conversation header and each pane header carry a hairline under them.
- **Sidebar**: 208px. The workspace switcher first, then places in 32px rows with their counts (unread counts in primary text, totals muted), then Teams. A team is a quiet row with a chevron; its channels hang from the thread line.
- **List**: 344px, 296px when the window is under 1100px wide. Text tabs for All, Direct, Groups and Meetings under the title. Rows 56px with 2px between them: a 32px icon, then the name with its markers and time over a one-line preview with its count.
- **Conversation**: the rest. A transcript with 28px side margins anchored to the bottom, and the composer docked under it. Channels, Activity, Search and Calendar have no list beside them and take the full width.
- **Thread and members**: a 384px thread pane or a 264px members pane opens at the right of the conversation and narrows it. When the conversation would be left too narrow (under 820px for a thread, 620px for members) the pane takes the conversation's place instead, with its own close button.
- **Agenda, activity and search results**: one column held to 880px.
- **Sidebar folded**: the list starts at the window edge; the window buttons and the toggle move to the left of the first pane's top line.
- **Dialogs**: centred, 104px from the top, over the app behind a scrim. The command palette is 560px wide, New Chat 480px, Shortcuts 400px, Snooze 320px.

The real macOS window buttons sit over the reserved space at the left of the top line (52px wide). The window opens at 1320 by 880 and goes down to 960 by 620.

## Elevation & Depth

Flat. Depth exists only for what floats over the app.

### Shadow Vocabulary

- **Dialogs and the command palette** (`shadow-panel`): `0 4px 12px rgb(0 0 0 / 38%), 0 28px 70px rgb(0 0 0 / 58%)` dark, `0 4px 12px rgb(28 25 23 / 6%), 0 28px 70px rgb(28 25 23 / 15%)` light, radius 14.
- **Menus and pickers** (`shadow-popover`): `0 2px 6px rgb(0 0 0 / 36%), 0 16px 40px rgb(0 0 0 / 52%)` dark, `0 2px 6px rgb(28 25 23 / 6%), 0 16px 40px rgb(28 25 23 / 13%)` light, radius 10.
- **Scrim**: the ground colour at 68% over the panes.
- **The message toolbar** has a border and no shadow: it lives inside its row.
- **Menus live in the top layer.** The workspace menu and the mention picker are native popovers (`popover="manual"`, opened by `useTopLayer`) placed with CSS anchor positioning, so no pane, scroll area or stacking order can clip or cover them.

## Shapes

Rows 8px; buttons, icon buttons and tabs 7px; menus, the composer and text fields 10px; dialogs 14px; options inside a menu and inline code 6px; a segment inside a segmented control 5px, concentric with its 7px frame. People are round. Spaces (group chats, meetings, channels) are rounded squares at the row radius, so a person and a space are never confused. Reactions are pills.

## Motion & Interaction

- **Keyboard-first means zero delay on high-frequency actions**: moving between chats, folding the sidebar and the command palette never animate.
- **Occasional surfaces use strong ease-out** (`cubic-bezier(0.23, 1, 0.32, 1)`): centred dialogs and their scrim enter in 180ms; menus and pickers scale in from 0.98 in 150ms. Hover and state colours change in 120ms.
- **Tactile press stays subtle and never touches flat rows**: buttons (0.97) and icon buttons (0.95) scale slightly on `:active`; rows, places and options stay flat.
- **Reduced motion removes movement, not feedback**: under `prefers-reduced-motion: reduce` the scale tokens collapse to 1 while short opacity fades remain.
- **Focus stays visible**: every control shows a 2px focus ring from the keyboard; rows draw it inset (`focus-inset`) so it is never clipped. Dialogs trap focus and return it to where it came from.

## Components

### People and spaces

`SenderAvatar` is a round monogram at 20, 28, 32 or 36px in one of ten stable tints, with an 8px presence dot ringed in the surface it sits on. `SpaceAvatar` is a rounded square on the soft fill holding one icon: people for a group, a camera for a meeting, a hash for a channel.

### Workspace switcher

The first thing in the sidebar: the tenant's name and a chevron. It opens a menu with two groups, Accounts (each tenant with its address) and Status (Available, Busy, Do not disturb, Be right back, Away, Appear offline), each a radio list with a check on the current one. Closed, it shows a status dot only when the status is not Available. There is no profile block and nothing sits at the bottom of the sidebar except the quiet "Restart to update" button when an update is ready.

### Team tree

A team row folds and unfolds its channels; the chevron turns. Channels hang from the thread line, indented under the team's name. The active channel takes the soft fill. A channel with unread posts is primary text with its count; a folded team shows the sum.

### Conversation rows

One 56px row: icon, then two lines. The name is primary at 600 when unread, read text otherwise. After it sit the markers that are true (a filled amber star, a saved bookmark, a snooze clock) and the time. The preview is one line; in a group it starts with who wrote it. An unread count shows only above one. Hover is the faint fill, open is the open fill. No actions appear on hover.

### Conversation header

On the top line: the person's monogram or the space's icon, the name, and one quiet line under it (a person's presence and status message, a group's member count, a channel's team and member count). Actions at the right as icon buttons: mark read or unread, snooze, favorite, save, members. An action that is on shows filled.

### Transcript

Messages from one sender within five minutes share one name and monogram; later ones sit tight under the first. A day line (the day in meta text and a hairline) opens each day. The name is 600 with the time beside it in meta text. Text is held to 72ch and can be selected. A quote is label text beside the thread line. A mention is primary text at 500. "Edited" is a meta word under the text. Reactions are pills under the message; yours take the chip fill and a strong-hairline ring.

Hovering or focusing a message gives it the faint fill and shows its toolbar at the top right of the row: three quick reactions, more reactions, quote in reply, reply in thread in a channel, and edit and delete on your own. Delete asks once in the toolbar ("Delete this message?" Delete, Keep). Editing happens in place.

A post with replies in a channel shows its count ("2 replies") joined to the author's monogram by the thread line; it opens the thread pane.

### Thread pane

The root post at full body size, then its replies in UI text under smaller monograms, all on one thread line that ends at the last reply. A compact composer at the bottom replies in the thread.

### Composer

One field on the field colour with a strong hairline border, docked under the transcript: the text, then a row of formatting (bold, italic, strikethrough, code, list), mention and attach at 70% strength until the field has focus, and Send at the right. Send is the soft button and wakes when there is something to send. A quoted reply shows above the text with a way to drop it. A failed send says so in danger text above the field and keeps the text. Each chat keeps its own draft.

### Calendar

An agenda, not a grid of cards: a day heading ("Today" with the date in secondary text), then one row per meeting between hairlines. The start time and its length sit in a fixed column; the subject and one line of organiser, place and invited count beside it; then a segmented Accept, Maybe, Decline, a Chat button when the meeting has one, and Join. Join is the soft button until the meeting is on or about to start, when it becomes the filled commit button and the length is replaced by "Now" or "In 5 min".

### Activity and search results

Flat rows on one column: who did what and where ("Maya Lin mentioned you in Engineering / General"), the time, and one line of the message. Unread activity is primary text at 600. Search results show the place, the sender and the matching words in primary text at 600.

### Command palette and dialogs

One `Dialog` for everything that floats: a labelled panel, a scrim, a focus trap. The palette is an input over grouped options; the chosen option takes the chosen fill, with a quiet detail at its right where one helps. "Theme and appearance" and "Connect an agent" open inside it with a back arrow. New Chat is a people search that collects chips, with an optional first message. Snooze lists four times with what each resolves to. Shortcuts groups every key under Anywhere, Chats and Writing; it is the only place key caps are drawn.

### Buttons

Three worded tones: `soft` (the send fill) for a pane's primary action, `plain` for quiet ones, `main` (primary text on ground) for a dialog's commit and a meeting that is on. Two sizes, 30px and 26px. Icon buttons are 30px or 26px squares with Lucide icons at 16px or 14px and a 2.2 stroke; the label is both the accessible name and the tooltip.

### Notices

One 40px bar across the top of the window, only for something the user can act on: Teams is not signed in on this Mac, or a refresh from Teams failed. It says what happened in read text, offers "Try again", and goes when the problem does. When the local server cannot be reached at all, the window says so in its place with the same single action.

## Do's and Don'ts

### Do:

- **Do** use the theme tokens by name for every colour, size and type step.
- **Do** draw every parent-to-child relationship with the thread line, and nothing else with it.
- **Do** keep people round and spaces square.
- **Do** keep icons for actions and markers only, Lucide with a 2.2 stroke.
- **Do** keep every shortcut working while drawing none of them.
- **Do** keep everything a message's hover shows inside the message's own row; the transcript list clips what leaves it.

### Don't:

- **Don't** print a key anywhere outside the shortcuts reference.
- **Don't** put a bar down the side of a selected row, a glow on anything, or a border around the active item.
- **Don't** use colour for state: amber is only a favorite, and unread, open and active are grey steps and weight.
- **Don't** add status that has no job: no "Available" pill, no "Up to date", no profile footer, no decorative dots.
- **Don't** put cards, shadows or raised surfaces in the main window.
- **Don't** add a purple, indigo, navy or any other accent, or a second tone for the sidebar. The sidebar is the same ground as everything else.
- **Don't** bring back Maildust's star-field or its carbon greys; the warmth is what tells the two apart.
