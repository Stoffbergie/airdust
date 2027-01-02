# Airdust Design System

Airdust carries forward the visual craft and keyboard-first discipline refined in Maildust and Teamdust: one continuous ground, hairlines instead of boxes, and typography doing the work that cards and chrome do elsewhere.

## Named Rules

- **The Meaning Rule.** Everything stays neutral unless colour carries meaning: amber is a flag/star or an agent that waits for your answer (also while its row is open), red is an error, a destructive confirm word or a call that is being recorded, a dot is a person's presence (paired with words where space allows), a muted tint identifies a person, and the colour of links is for links, mentions and the arrow at a quoted message. Unread, open, picked, and active states use weight and neutral steps only, never colour.
- **The Thread Line Rule.** A single 1px strong hairline (`border-l border-hairline-strong`) draws every parent-to-child relationship: team -> channels, post -> replies, root -> thread pane, quoted words. Never thicker than 1px, never coloured, never on a filled or rounded box. The one box is a message inside another: see "Conversations". In the search window the line curves from a chat into each message found in it, and is 1.5px so that the curve reads.
- **The Silent Health Rule.** Healthy states draw nothing. No permanent green "Up to date" dots, no "Available" pills, no decorative status badges. A single quiet notice bar appears only when an actionable failure requires the user (missing permission, sign-in expired, send problem) and vanishes once resolved.
- **A notice stands on the thing it is about.** Undo and what went wrong show on that row, message, file or event. A message shows as sent from the moment it is written. Only one that waits for a connection or was not sent says so, on the message itself. What has no such place is plain words beside the buttons in the header of the page on screen (`HeaderWords`), and stays with that page. Nothing ever floats over the window or along its edge: no popup, no toast, no bar.
- **Guide, or offer Report.** A failure Airdust knows is a `KnownFailure`: it says what to do and is never called an error. Any other says plainly what did not happen, never the raw error, and offers Report, which fills in the feedback and waits. Report text holds no names and no message text.
- **The Raised Rule.** Anything that opens over the page has no outline: menus, hover cards, pickers, tooltips, the message toolbar, dialogs and drawers. It sits on a lighter surface with a soft shadow (`airdust-raised`, or `airdust-pop` with rounded corners). In dark every surface, line and quiet text inside it is one step lighter than on the page.
- **The Fill Rule.** Nothing on the page is drawn with an outline: mentions, cards, chips, buttons and choices are a soft fill, and what is chosen has a stronger one. The reply box is a fill as well, with its whole row of tools always in view. Dividers and the ring of the keyboard focus stay.
- **The Icon Rule.** Every icon is `<Icon name="…" />` from `ui/icons/icon.tsx`, in one rounded style (Reicon). It is an outline, and filled for what is selected or switched on: the open section, a set flag. The lines are 1.2px thick at every size, and there are four sizes: `tiny` 12 in a chip or a dense row, `small` 14 beside small text, `medium` 16 for buttons and menus, and `large` 18 at the head of a row. `fit` fills a picture, such as a face or the tile of an agent. Sizes and thickness are only set there, never where an icon is used. Logos of apps and providers keep their own look.
- **Keyboard-First, Zero Printed Hints.** Every action has a shortcut and no shortcut is printed in chrome or tooltips; the shortcuts reference opens only from the command palette (`⌘K`). There are two exceptions, where nothing else says what a key can do: the small Tab key behind a suggested reply, and the small arrow on the selected line of the search window, which opens and closes the preview. High-frequency navigation (`J`/`K`, `⌘K`, Snooze) never animates. Folding the sidebar does: its edge and icons glide to their new places in 200ms, and a click works all the while.
- **Locked Reply Identity.** In Chats across all accounts, replying always locks the outbound account and source to the focused item's own account and displays a quiet account label beside Send so cross-account mistakes cannot happen.

## Ground & Themes

- All colours live as semantic `light-dark()` tokens in `apps/web/src/index.css`. One block per theme holds both its light and its dark values, so a component names a token and never a theme.
- Five themes: Plain (the default), Clear sky, Garden, Dusk and Deep water. Each is light, dark, or follows the Mac. `data-theme` and `data-appearance` on `<html>` choose them, and `modules/settings/look.ts` is the only place that sets them.
- Plain has a texture of faint dots behind the reading pane, one still picture for light and one for dark, calmer in the middle where the text is. No dot is so strong that the small text of the app loses its 4.5 to 1 on it. It lies on the pane itself, which never scrolls, so scrolling does not draw it again. Lists and the sidebar stay even, and the other themes have none.
- The page draws nothing before its look is known, and a switch repaints everything in one frame.
- Body text keeps at least 4.5:1 contrast on its ground.
- Typography: Hanken Grotesk (`@fontsource-variable/hanken-grotesk`) for UI and body, system monospace for code, `tabular-nums` for times and counts.

## First run

The setup of a new Mac is black in every theme, with one ball of dust behind it (`modules/firstRun/dustBall.ts`).

- **The dust is the progress.** It floats loose at the welcome and gathers on the ball with every step. While accounts sync it follows the real progress, and at "All clear" the ball is whole. The bar under it counts only what was still to come when it started, goes fast at first and slower at the end, and never back. Each app says how far it is in its own numbers, as in "12 of 48 chats".
- **One ball, never cut.** It glides from its place in one step to its place in the next, always beside or below the words and never behind them.
- **White on black.** Buttons, dots and progress are white, cards are a dark fill. The only colours are those of the apps, of a macOS switch or question that is shown, and amber for something that needs attention.
- **Less movement** keeps the ball still and puts it in place at once.

## The Four First-Party Layout Archetypes

Airdust intentionally rejects third-party UI plugins. Every source adapter renders inside one of four hardcoded, sub-millisecond archetypes:

1. **Chats (Notifications & Triage):** Three panes (Sidebar -> virtualised notification list -> polymorphic native right pane). Incoming emails, DMs, channel messages/mentions, calendar invites, and agent approval drafts land in one feed with one universal verb (`E` settle, `A` archive, `H` snooze, `S` flag, `R` reply). The right pane swaps cleanly to Mail reader, Chat stream, Invite RSVP card, or Agent draft approval based on the focused row. What agents ask for stands above the feed, like the meetings that are on, with what it asks in amber. It opens beside the list, cannot be settled or snoozed, and goes when it is answered.
2. **Chat Stream (Teams, Slack, WhatsApp):** One column of messages beside the list with a docked composer, and a pane beside it for a thread or for details on request. See "Chats" and "Conversations".
3. **Calendar Agenda (Apple Calendar + Teams Profiles):** Flat `max-w-[880px]` day-grouped agenda merging all accounts in the human view (collapsing matching `ical_uid`s visually only), with fixed time column, inline Accept / Maybe / Decline, Join, and jump-to-thread.
4. **Global Search & Agent Activity (`⌘K`):** Single-column `max-w-[880px]` instant cross-source search filterable by account/source/person, plus a live Agent Activity & Approval queue showing what scoped tokens read, drafted, or queued.

## Settings

- **One list.** The pages about Airdust as a whole come first: General, Look, Notifications, Replies, Offline and Agents. Under them is every app with its own page, one click away.
- **An app that needs something says so in the list** in amber, "Sign in" or "No access". One that is off or was never connected is muted. One that is well says nothing.
- **Every app page has the same order:** its accounts, what comes in, the app itself, then what Airdust can change, which stays within reach while the app is off.
- **A switch lives in one place.** What is about one app is on the page of that app. What is about all of them, like sending, is on a page above.
- **A choice that gives up a safeguard** is amber with a warning sign for as long as it is on, and pointing at it says what is given up.
- **Rows that belong together share one soft fill** with a name above it. A row says under its name what the switch does when the name does not.
- **A choice that can be seen is a picture:** the themes, the chats list and the app icon.

## Chats

The list called Chats starts with Flagged, when there is anything in it, and then New: everything else that is not settled, with mail, invitations and drafts of agents among it, and then the reminders that are due. Below it stand the settled chats, by day and then by month. Mail, invitations, reminders and drafts leave the list once they are settled, and are found in their folder and in the search.

- **Flagged stays on top until the flag is taken off.** A flagged chat, mail or invitation stands there and nowhere else, settled or not, newest first. Its row has no buttons and keeps its time while the pointer is on it. A flagged chat cannot be settled, archived or snoozed at all, not with the keys, in its menu or in the open chat, and the service refuses it too. Flagging a snoozed or archived chat brings it back. Something new makes it bold again in the same section. Flagged mail and invitations can still be put away from their menu, their header and with the keys: settling one only makes it quiet, and the row, its place and what is open stay. Without its flag something goes to New when it is not settled, and otherwise to its day. Mail keeps its place only when it was in the list while it was flagged, or was flagged in Airdust, so that old mail flagged in Apple Mail never fills the section (`is_flag_kept`). An invitation stands there until it is answered, as it is an event in the calendar from then on. Flagged reminders stay under Reminders.
- **Which chats:** every chat with one person and every group. A channel the user never wrote in nor settled shows once something comes in from it (`IS_LISTED_CHANNEL_SQL` in `chatsWithoutRow.ts`).
- **The newest first.** New goes by what last came in for the user or what they wrote after it. A settled chat stands at the newest message that comes in for the user, with that text, also when they read it elsewhere, or at what they wrote after it. Talk that they keep out, in a muted chat or one that only brings mentions, moves nothing. Something new for the user brings a settled chat back to New.
- **A settled chat with something unread** has its name in bold, as in a muted chat. Nothing says that there is nothing new: the list then starts with its first day.
- **The title says where:** `#product-launch`, the name of the group, or the person. The face is of whoever wrote last, and the message starts with their first name where more than two people are.
- **A settled chat takes one line**, whatever the list is set to, and its heading stays at the top while its rows scroll.
- **Settle, Archive and Snooze are in the place of the time** while the pointer or the keyboard is on a row. A settled chat has one button there, Archive. Moving it back to New is in its menu.
- **Archived is out of the list** until somebody else writes something that comes in as new. What the user or an agent writes there does not bring a chat back, and neither does talk they keep out. The search in the list has archived chats under a heading of their own, with the arrow up that moves one back to New.
- **Undo takes back what was done in one go.** `⌘Z` brings back everything that was settled, archived, snoozed, deleted or moved in the list, each within three seconds of the one before, and the next press the time before that. Each gets its place, its time and its unread look back, and what was open opens again. The header of the list says what it was ("4 archived") with Undo beside it, next to its title and its buttons. What somebody wrote meanwhile keeps its chat in New. Mail that Apple Mail moved already is moved back there too, and what takes a moment says that it is on its way. In a text field `⌘Z` is for the text.
- **A settled chat travels to its place.** The row glides over the list in a little over 0.4 s, which starts at the click and comes to rest softly, and turns into the small row on the way; moved back to New it goes the other way, and a flag moves it just so. The list makes room in the same movement. Only the movement takes time: the chat is settled and the next one open at once, and a row that is on its way carries on from where it is. What leaves the list, such as an archived chat, goes off to the left and fades in 0.2 s while its gap closes, also from halfway. What lands out of sight slips past the edge of the list. Going through the list with the keys moves nothing, and neither does anything with reduced motion (`useRowMotion.ts`, `rowJourney.ts`, `rowExit.ts`).
- **The search icon finds a chat in the list**, by its name first and then by who is in it, in every chat there is. The box takes the place of the title, and the results stay after one is opened. Escape or the cross brings back the list where it was. The last row takes the same words to `⌘K`, which searches in messages. In a mail folder the icon opens `⌘K`.

`⌘K` has all chats too. Under Browse it opens every channel, group chat or person: channels by team, the others with the latest first. Typing there narrows the list by name or team, and one press keeps it to one account. Backspace before the text goes back. While something is typed, channels and group chats have headings of their own, with some that only match by name or team, and a heading that has more says "All 12 by name" and opens those. `⌘K` offers the latest chats before anything is typed, and one with something unread has a heavier name and the number. A chat that is opened there stands beside the list, with its row selected when it has one. Settling it there opens the next row. With one mail account on screen `⌘K` still finds every chat.

- **A chat shows its latest message**, also when the user wrote it: "You: on my way", at the time it was written and in the place that goes with it. One that did not go out says "Not sent". The row leads to where that message is, so a thread only opens when the latest message is in it. A chat with something unread keeps showing that until it was read. Writing in a chat that was settled does not bring it back.
- **A channel brings every new post by a person**, what mentions the user, and every reply in a thread they started or wrote in. Other replies and what an app writes only come in when they mention the user. One that is muted in its own app brings only mentions. Every message, New posts or Only mentions under the bell goes before this, and so does "All new messages" for it in Teams, which a choice in Airdust goes before.
- **A reaction on a message of the user** brings its chat back, wherever a mention would come in: the row says who reacted and leads to that message. It never takes the place of an unread message for the user.
- **Only what is meant for the user makes a notification.** A post in a channel comes in without one, unless the user chose Every message there or "All new messages" in Teams. So does a message in a group of more than five people, unless the user chose Every message there.
- **A group brings in everything**, whatever its size, as a chat with one person does, so nothing changes when somebody is added. One that is muted in its own app brings only mentions. Every message or Only mentions under the bell goes before this.
- **A channel that only brings mentions** keeps to them: its row shows the last mention, or what the user wrote after it. Other talk there never shows in the row in New and never moves it, read or not.
- **A click on the open row** writes in what is open, also in a thread the user opened there. Only when the row leads to another place than when it was opened does the click go there.
- **The picture** is the person's own, or initials without one, or a person sign for a phone number that is not saved. A group shows two of its people, or the group sign. A channel has a square with a `#`, so it is never taken for a person.
- **Presence** is a dot on the upper corner of the picture, because the app mark has the lower one.

## Mail

- **The mail is the page.** Its subject stands in the top bar, next to the buttons, on up to four lines when it is long. Below it come the face, who it is from, who it went to and when. The text starts on the edge of the pane, in no box of its own. Only the pane scrolls.
- **Every mail wears the theme.** The sender's paper gives way to the pane, panels and lines take our steps, and text takes our ink and type, in light and in dark (`modules/mail/message/mailTheme.ts`). Brand colours, pictures and coloured text stay, with the text readable where it lands. It starts from the light design a mail brings, never its dark one.
- **What you can read above is folded.** A mail that repeats earlier mails below its own text ends in a small `…`, which shows and hides them in place. The first mail of a conversation stays whole, as nothing above it says the same. So do a forwarded mail and quoted lines with answers between or below them (`modules/mail/message/mailHistoryFold.ts`, `mail/mailHistory.ts` in shared).
- **Marks stay visible.** A black or white logo that came with the mail is turned over when its ground changes. One from the web cannot be looked at, so it keeps the ground it was made for behind it.
- **A wide mail** wraps, then gets smaller, down to 70%. Only what is wider than that scrolls sideways.

### Apple Mail in the background

New mail only comes in while Apple Mail runs, so Airdust keeps it running out of sight: no Dock icon, no windows, on the efficiency cores.

- **It starts** 20 seconds after Airdust's background service does, when it is still closed then, or once the first mail account is there. Later it only starts to send or move a mail. A read mark or a flag waits until Mail is open, and so does a move that Mail was already asked for once. That service starts at login and lives on when the window closes, so opening the window never brings back a Mail that was quit.
- **A Mail with its Dock icon is left alone** until it is hidden with "Show Apple Mail in the Dock" in Settings, or "Show Apple Mail" in search. Hiding quits and starts it, because macOS only takes the Dock icon away at a start. A Mail that does not quit stays as it is, and one that quits a little later is started again out of sight. Showing waits for no mail. Hiding waits until a mail that is going out has a sent copy, for half a minute after it was handed over at most. When macOS leaves Mail in the Dock all the same, Airdust says so.
- **A Mail that was quit stays closed.** One line below the list says so, with a button. A Mail that Airdust quit itself and that does not come up again is started again every five minutes.
- **How Mail runs is read from macOS** and never kept as a setting, so Maildust and Airdust cannot undo each other. While Maildust runs, the restart that gives back memory is left to it.
- **Nothing here makes macOS ask for a permission.** The windows of a quiet Mail are only closed when Airdust may control Mail already.
- The start without a Dock icon uses an option macOS does not document. Without it Mail starts hidden, with its Dock icon.

### Setting WhatsApp up

WhatsApp needs its own app, a linked phone and access to its window. Where one of them is missing, Settings shows the three steps in place of the button that adds it.

- **All steps stay in view.** The next one is open, with what to do and one button. What is done gets a tick.
- **Airdust sees by itself** when a step is done, and adds WhatsApp after the last one.
- **Only what is missing is asked.** Somebody who has all three sees the button alone.
- **WhatsApp comes in front once,** when the person presses "Show the code". It goes out of sight again at the end.

### WhatsApp in the background

New WhatsApp messages only come in while its Mac app runs, so Airdust keeps that running the way it keeps Apple Mail: no Dock icon, no window in sight, on the efficiency cores.

- **It starts** with Airdust, a few seconds after somebody quit it, and right away when a message has to go out. One that closed unnoticed is started within five minutes.
- **A WhatsApp that somebody opens** is any other app again, on all cores, and is left alone until it is quit or hidden with "Show WhatsApp in the Dock" in Settings. macOS puts one back in the Dock that is opened at login.
- **Its Dock icon can come back for a moment** while Airdust sends a file or a reply with a quote, reacts, or marks a chat as read in its window. It goes away again two minutes later, unless the window was opened meanwhile.
- **A text leaves it where it is.** It is typed while WhatsApp is hidden. To change to another chat its window is there for about a third of a second, under the one in front, and the keyboard stays where it was.
- **Hiding waits** until half a minute after the last message was handed over.

## New message

One window starts every message, over the app and where Search opens. It asks one thing at a time.

- **Who is it for?** The people written with last stand under the question, each with the day and the mark of the app that was in. Typing finds people, group chats, channels, numbers and any new address. Enter takes the first. Somebody who only sends mail, like a newsletter, is not among the first ones.
- **Then the message.** Who it is for and the app it goes out with stand on top. The app is the one last used with them, and pressing it lists only the other ways to reach them. What was written stays when it changes.
- **Only what the app has.** A chat has a text box. A mail also has a subject, Cc and Bcc on request, and the account it is from beside the tools. The formatting shows while text is selected.
- **More people** are only offered when one message can reach all of them.
- **Closing keeps what was written.** It is in Unsent, and the next new message offers it under the people. Who it was for alone is not kept.
- **Problems are said in the window,** and the text stays in its box.

## Conversations

A conversation fills its pane. The names of the writers, their words, quotes, files and reactions start on one edge. Faces and lines start to the left of it, on the edge of the pane.

- **One row.** The timeline, a thread and the list draw a message with the same component. Messages of one person within five minutes form a group: one face, one name, and the same small distance between them, whatever hangs under a message. Later ones show their time in place of the face while the pointer is on them.
- **Reads from the top.** A short conversation starts under its name, so a new message never moves the ones above it. A long one opens at its newest message.
- **Lines, not boxes.** Another day, the unread messages and the replies of a thread start with a short label and a hairline to the right. The first day has no line: its messages say "Yesterday, 15:32" as their time. The line above the unread messages reads "New", says at its far end when you last looked, and stays for the visit. Two of these lines never stand right under each other: when the first unread message is also the first of its day, one line says the day and "New, last looked at 04:09".
- **On hover** a message gets a light shade and its actions over the top right corner, and its replies say who wrote last. Nothing moves. All of it also comes up with the keyboard.
- **A quoted or passed on message** is a card with a thin rounded edge: face, name, when, where it is from when that is another conversation, and its words, cut after five lines. Pressing it goes to the message, and pointing at it puts a blue arrow in front of that message when it is on the screen: in place of the face, or where the time would be. A quote without a message behind it is words beside a line.
- **A reply is in a thread**, whichever app it comes from. Teams chats have no threads of their own: there a message that starts with a quote of another message of the chat is a reply to it, and is in the thread of the first message of that chain. It stays in the conversation while the quoted message is not here. While something in a thread is unread, its line under the first message is shaded and says "3 replies · 1 new" and who wrote last. Opening it reads it at once. Nothing else in the conversation points to it.
- **A time in a message** ("tomorrow at 5 PM") is a soft grey button in the text. Without a day it is the next time after the message was sent, and only when the whole message does no more than ask for it or agree on it. A time on a clock elsewhere ("9 SA time") is added at the hour it is for the user, and one on a clock or a day that cannot be known is left alone. Pressing it opens the event right there, filled in from the message, with its place, calendar and reminder to change. Once it is added the mark is a filled calendar, and pressing it shows that event instead, so it is never offered twice. The event leads back to the message.
- **Links** get at most three cards below the message, 440 px wide and filled softly without an outline: a place on a small map, or a page with its picture, title and site. A card has its full size before anything is loaded. What cannot be loaded keeps its words, with a pin or a globe. Resting on a link shows the page behind it before it is opened. A page that is known to sign in, pay or be shared in private is never visited: only its address is shown.
- **A right click on a link** opens a small menu to open it or copy its address, in a message, a mail and a note alike.
- **A right click on a misspelled word** opens the menu of the Mac with its corrections, and lets the Mac learn the word. It is not one of our own menus, because it has to open over dialogs without taking the cursor out of the text. On a link in a draft it comes before the menu of the link.
- **The message you went to** lights up for a moment.
- **Fills mean something is yours or meant for you:** a reaction of your own is darker than those of others, and a mention stands in a chip.
- **Pointing at a reaction shows who reacted**, each with their face, and the time where the chat app tells it. Only the user's own reaction moves: the emoji lands, the count rolls, and one that nobody else gave shrinks away. What others do changes it without motion.
- **Pressing a person**, their face or name at a message or in the top line, opens their Details, in a group too, and puts the card away.
- **Mentions** say who it is on hover. Pressing a person opens the chat with them, or a new chat when there is none yet. Your own name, and the person whose chat is already open, keep the card. Pressing a group, a channel or everyone here lists its people beside the conversation, where Details stands: one of the two is open at a time.
- **Who, or which app.** The top line starts with the picture of the person or group. A channel has the mark of Teams or Slack there. The app and the workspace are in its hover title.
- **Presence** is a dot on the face in the top line. Pointing at the face says it in words: Online, Offline since 15:11. Since when is never older than what the person last wrote here, or their latest edit or reaction to a message of the last three days. Beside the name stands only what says whether and until when they can be reached: In a meeting, In a call, Presenting, Do not disturb, Out of office. A list of people says it all under the names, except that someone is simply there. What they wrote about themselves follows in muted text, and gives way first when there is little room. Out of office says until when. Unknown presence draws nothing. Do not disturb has a bar across its dot, away and right back are amber. Out of office is a yellow ring, filled while they are online, and gives way to the red of who is busy.
- **A table or a text** shows its first rows or lines under its name, and the last ones fade out. Their room is taken before they are read, so nothing moves.
- **An opened file** stands in a large window in the middle, with the app behind it. Pictures have a viewer of their own.
- **Sending** never shows. A message stands in its place at once, in its normal colour, and its words rise one after the other, done within half a second, while those above it glide up to make room. Pictures and files rise as a whole. With less motion it only fades in. Nothing moves on delivery. A message that did not go says why in one line under it, with the ways out.
- **The bell in the top line**, beside the button for the details, opens the menu for what comes into the inbox: every message, new posts or only mentions, or nothing for an hour, until tomorrow or for good. Pointing at it says in words what holds now. It has a line through it while nothing comes in, and while the menu is open the messages that come in carry a bell.
- **Details** are closed until asked for, and leave out what a conversation does not have. A chat with one person starts with that person: their face, what they do and their address, ways to call them or plan a meeting, what they are doing now, their day as a bar with one line on when they are free, and the next event you share. The bar is only there when their calendar can be seen. Below that come the people of a channel or group, the links, the photos and the files, each under a quiet title. A long list shows its first few, and "All 14" at the right opens all of them on a page over the details, with a search field on top that has the keyboard. Pressing a person opens who they are on such a page, with what they sent in this conversation and a button to write to them, while the chat sign at the end of their row goes straight to the chat. A page slides in from the right in 0.17 s and has a back arrow. Back and Escape slide it away again, and what was under it stands as it was scrolled. With less motion it is simply there. Every picture stands among the photos, also an old one whose place is still looked up, which shows an icon until then. What a channel is for reads like a message, with its links, names and emoji. Somebody who is not in the contacts has that said under their number. A link is named by its page, such as "airdust, pull request 633", with who sent it and when. It opens its page, while a photo or a file goes to its message. While the pointer is on a person, the messages of others step back.
- **Suggested reply:** one grey line in the empty box, where the placeholder was, with a small Tab key behind it. Tab, the right arrow or a click on the key writes it, typing the same words goes on with it, and Escape puts it away for that message. It never grows the box: one that does not fit is not shown. Nothing shows while it is being written or when that failed.

## Adding an icon

1. Pick one by what it looks like, not by its name, on [Reicon](https://icon-sets.iconify.design/reicon/), and look at it at 16px.
2. Add it to `ui/icons/icon-shapes.json`, in alphabetical order and named after what it means. Each has one path of 24 by 24: `lines` for strokes, or `shapes` for what is already an outline. Add `filled` when it can be selected or on.
3. Where nothing fits, draw it in the same style: strokes of 1.5 with round ends, and about 2 units of room at the edge.
4. An icon from another set needs a licence that allows it, and a line in `apps/web/public/third-party-notices.txt`.
