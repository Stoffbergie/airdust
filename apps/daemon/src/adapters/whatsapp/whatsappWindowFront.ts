/** The part of the window program that stays out of the way of the person at the Mac. */
export const WINDOW_FRONT_SOURCE = String.raw`
function isInUse() {
  return !ax.isLocked() && ax.isWhatsAppInFront() && ax.secondsSinceInput() < QUIET_SECONDS;
}
/** Does nothing while the person uses WhatsApp, so that nothing changes under their hands. */
function requireFree() {
  if (ax.isLocked()) refuse("whatsapp_locked");
  if (isInUse()) refuse("whatsapp_in_use");
}

function pressWhenFree(element, reason) {
  requireFree();
  press(element, reason);
}

/** Puts the app the person is in back in front, when WhatsApp came there by itself. */
let stayBehind = () => undefined;

const NEEDS_PRESSES = ["react", "answer"];
/** A hidden WhatsApp takes no presses, so it comes out behind the app that is in front. */
function comeOutBehind() {
  if (!ax.isHidden()) return;
  ax.unhide();
  if (!until(2, () => !ax.isHidden())) refuse("whatsapp_no_window");
}

/**
 * Opens a conversation that shows in the list, because a link can bring the window forward. A row
 * can turn out to be another one, whose name begins the same.
 */
function openShownRow(window, chat) {
  if (chat.hasNamesake || ax.isHidden()) return false;
  const rows = listRows(window, clean(chat.names[0]));
  if (rows.length !== 1) return false;
  pressRow(rows[0]);
  return Boolean(until(3, () => isRightChat(window, chat)));
}

/** The newest message, when it is the last thing that shows in the conversation. */
function isNewestShown(window, chat) {
  const table = find(window, MESSAGES);
  const last = table && ax.list(table, "AXChildren").at(-1);
  const newest = findShown(listBubbles(window).reverse(), chat.messages, 0);
  if (last && newest && ax.isSame(last, newest)) return true;
  if (table) ax.act(table, "AXScrollDownByPage");
  return false;
}
/**
 * Opens the reactions of the newest message with WhatsApp's own key for that. It only works in an
 * empty message box, and never brings WhatsApp to the front, as the menu of a message does.
 */
function openNewestReactions(window, chat, messageId) {
  if (chat.messages[0]?.id !== messageId) return false;
  const composer = find(window, COMPOSER);
  if (!composer || clean(valueOf(composer)) !== "" || find(window, QUOTE)) return false;
  if (!until(1, () => isNewestShown(window, chat))) return false;
  requireFree();
  ax.set(composer, "AXFocused", true);
  ax.wait(0.2);
  if (!isNewestShown(window, chat)) return false;
  ax.pressKey(RIGHT_ARROW_KEY);
  return Boolean(until(2, () => findById(REACTION)));
}
`;
