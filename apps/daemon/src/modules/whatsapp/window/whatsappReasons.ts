/**
 * Why an answer did not go out that can go without its quote: `only` where trying again with it
 * cannot help.
 */
export const WHATSAPP_QUOTE_PROBLEMS: Readonly<Record<string, "only" | "possible">> = {
  whatsapp_message_not_found: "only",
  whatsapp_not_offered: "possible",
  whatsapp_other_message: "possible",
};

/** Why WhatsApp did not do something, in words for the person. */
export const WHATSAPP_REASONS: Readonly<Record<string, string>> = {
  stopped: "This chat is turned off in Settings.",
  whatsapp_busy: "WhatsApp is in the middle of something else.",
  whatsapp_chat_not_found: "Not found in WhatsApp. Open the chat there once, then try again.",
  whatsapp_closed: "WhatsApp could not be opened.",
  whatsapp_draft: "Unfinished text there. Send or clear it in WhatsApp, then try again.",
  whatsapp_file_refused: "WhatsApp did not take the file.",
  whatsapp_in_use: "WhatsApp was in use. Try again when you are done there.",
  whatsapp_left: "The new text may still be in the message box of WhatsApp.",
  whatsapp_locked: "Your Mac was locked. Try again now.",
  whatsapp_message_not_found: "The message could not be found in WhatsApp.",
  whatsapp_no_access:
    "WhatsApp needs access. Allow Accessibility for it in Settings, then try again.",
  whatsapp_no_answer: "WhatsApp did not answer in time.",
  whatsapp_page_not_loaded: "WhatsApp Web did not load.",
  whatsapp_page_other_number: "Another phone was linked.",
  whatsapp_page_signed_out: "WhatsApp was not linked any more.",
  whatsapp_no_paste: "WhatsApp did not take the file.",
  whatsapp_no_shortcut: "Set up sending for WhatsApp in Settings first.",
  whatsapp_not_listed: "This chat is locked or hidden in WhatsApp.",
  whatsapp_no_window: "WhatsApp did not show its window.",
  whatsapp_not_newest: "Only the newest message of a chat can be changed here.",
  whatsapp_not_offered: "WhatsApp does not offer that for this message.",
  whatsapp_not_prepared: "This Mac could not prepare it. Check whether the disk is full.",
  whatsapp_not_taken: "WhatsApp did not take it.",
  whatsapp_not_typed: "WhatsApp did not take the text.",
  whatsapp_other_message: "WhatsApp did not pick the message that was meant.",
  whatsapp_other_recipient: "WhatsApp did not pick the person that was meant.",
  whatsapp_read_only: "Nobody can write in this chat now.",
  whatsapp_open_namesake:
    "The chat open in WhatsApp shares its name with another one. Open a different chat there first.",
  whatsapp_same_name:
    "Name is not unique. Several chats have it, so do this one in WhatsApp itself.",
  whatsapp_signed_out: "WhatsApp is not signed in to this account.",
  whatsapp_uncovered:
    "Window too small. WhatsApp hides behind the one in front, so make that larger and try again.",
  whatsapp_unreadable: "WhatsApp cannot be read right now.",
  whatsapp_window_changed: "The window of WhatsApp was not as expected.",
};
