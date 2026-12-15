# Messaging and Threads

## Sub-features

- Rendering rich message transcripts (`[data-message][data-message-id]`), Adaptive Cards (`[data-adaptive-card]`), mentions (`[data-mention]`), and pagination for older history.
- Composing and sending messages via Tiptap composer (formatting toolbar, inline `@mention` picker `[data-mention-picker]`, file attachment input, and `Send` button).
- Quote reply (`r` on latest message), inline thread drawer (`[data-thread-open]`), reactions (`[data-emoji-picker]`), pin (`[data-pinned-badge]`), bookmark (`[data-bookmark-badge]`), edit, and delete.

## How to get to it

From `Chats`, select Maya Lin's DM (`19:maya_dirk@unq.gbl.spaces`, seeded with 120+ archived history notes plus rich messages) or any channel under `Teams`.

## Driving it

- Wait for `document.querySelectorAll('[data-message]').length >= 1`.
- Focus the composer's `[contenteditable="true"]` editor, insert text, and click `button` with text `Send` (or press `Enter`). Confirm a new `[data-message]` appears with the sent text.
- Type `@Maya` inside the composer to open `[data-mention-picker]`, select the matching `role="option"`, and send to confirm mention rendering (`[data-mention]`).
- Press `Escape` to leave the editor, then press `r` to quote-reply to the latest message; send a reply and verify the quoted excerpt renders above the body.
- Click a message's thread reply trigger (`[data-thread-open]`) to open the side thread drawer and post a reply inside it.
- Scroll to the top of Maya Lin's DM (or trigger older-history load) to confirm composite-cursor pagination fetches older messages without duplicates.

## Gotchas

- The composer uses Tiptap (`contentEditable`), not a `<textarea>`. Use CDP `Input.insertText` or Playwright `.fill()` / `.type()` after clicking `[contenteditable="true"]`.
- `Send` is disabled while the editor is empty and no attachments are staged, or when `accountMismatch` is true.
- Drafts persist per `(tenantId, conversationId)` in `localStorage`; if a previous interaction left unsent text, clear the editor before asserting empty state.
