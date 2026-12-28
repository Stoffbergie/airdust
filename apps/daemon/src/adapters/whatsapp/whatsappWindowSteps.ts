/**
 * The part of the window program that finds its way: it opens the right conversation without
 * bringing WhatsApp to the front, proves that it is the right one, and puts everything back.
 */
export const WINDOW_STEPS_SOURCE = String.raw`
const LIST = "ChatListView_TableView";
const HEADER = "NavigationBar_HeaderViewButton";
const MESSAGES = "ChatMessagesTableView";
const BUBBLE = "WAMessageBubbleTableViewCell";
const COMPOSER = "ChatBar_ComposerTextView";
const SEND = "ChatBar_SendButton";
const MAX_LOOKED_AT = 4000;
const MAX_PAGES = 40;
const MAX_COMPARED = 80;
/** Words this long are in no label by chance. */
const MIN_SURE = 13;
const LAST_TIME_RE = /,\s*(\d{1,2})[:.](\d{2})(?!.*,\s*\d{1,2}[:.]\d{2})/su;
const NAMESAKE_MESSAGES = 3;
const QUIET_SECONDS = 4;

class Refusal extends Error {}
function refuse(reason) {
  throw new Refusal(reason);
}

function clean(text) {
  return text
    .normalize("NFC")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
/** Signs become looks in WhatsApp, so only letters and digits are compared where there are any. */
function toComparable(text) {
  return clean(text).replace(/[^\p{L}\p{N}]+/gu, "") || clean(text);
}
function idOf(element) {
  return clean(ax.text(element, "AXIdentifier"));
}
function labelOf(element) {
  return clean(ax.text(element, "AXDescription") || ax.text(element, "AXTitle"));
}
function valueOf(element) {
  return ax.text(element, "AXValue");
}

/** Goes through everything in a window, but not into its two long lists. */
function* walk(root) {
  const waiting = [root];
  for (let index = 0; index < waiting.length && index < MAX_LOOKED_AT; index += 1) {
    const element = waiting[index];
    const id = idOf(element);
    yield { element, id };
    if (id !== LIST && id !== MESSAGES) waiting.push(...ax.list(element, "AXChildren"));
  }
}
function find(root, wantedId) {
  for (const { element, id } of walk(root)) if (id === wantedId) return element;
  return undefined;
}
function findAnywhere(matches) {
  const seen = ax.list(ax.app(), "AXWindows").flatMap((window) => [...walk(window)]);
  return seen.filter(({ element, id }) => matches(element, id)).map(({ element }) => element);
}
function findById(wantedId) {
  for (const window of ax.list(ax.app(), "AXWindows")) {
    const element = find(window, wantedId);
    if (element) return element;
  }
  return undefined;
}
function findRole(role) {
  return findAnywhere((element) => ax.text(element, "AXRole") === role)[0];
}
function until(seconds, look) {
  const end = ax.now() + seconds * 1000;
  for (;;) {
    const seen = look();
    if (seen) return seen;
    if (ax.now() >= end) return undefined;
    ax.wait(0.1);
  }
}
function press(element, reason) {
  if (!ax.act(element, "AXPress")) refuse(reason);
}
function findMenuItem(...ids) {
  const bar = ax.element(ax.app(), "AXMenuBar");
  return bar ? ids.map((id) => find(bar, id)).find((item) => item !== undefined) : undefined;
}

function findWindow() {
  return ax.list(ax.app(), "AXWindows").find((window) => find(window, LIST));
}
function requireWindow() {
  if (!ax.app()) refuse("whatsapp_closed");
  const shown = findWindow();
  if (shown) return shown;
  ax.showWindow();
  return until(10, findWindow) || refuse("whatsapp_no_window");
}
/** One conversation in a window of its own, which a link sometimes opens. */
function listChatWindows() {
  return ax
    .list(ax.app(), "AXWindows")
    .filter((window) => !find(window, LIST) && find(window, "Chat_Window"));
}
function readHeader(window) {
  const header = find(window, HEADER);
  return header ? labelOf(header) : "";
}
function listBubbles(window) {
  const table = find(window, MESSAGES);
  if (!table) return [];
  return ax.list(table, "AXChildren").filter((element) => idOf(element) === BUBBLE);
}

/** The words in a label, without who wrote them, the time, and what comes behind that. */
function readWords(bubble) {
  const label = labelOf(bubble);
  const start = label.indexOf(", ");
  const end = label.search(LAST_TIME_RE);
  return start < 0 || end <= start ? "" : toComparable(label.slice(start + 2, end));
}
/** A long text may be cut off in a label. */
function isSameText(shown, words) {
  if (words === "") return false;
  return shown === words || (words.length > MAX_COMPARED && shown.startsWith(words.slice(0, MAX_COMPARED)));
}

/**
 * Finds which bubbles certainly show which message, both with the newest first. That is so for a
 * longer text that no other bubble and no other message has. A short one can also be the name of
 * something, as in "Photo", so the messages right before and after it have to fit as well. The
 * first entry is the newest end of both.
 */
function findAnchors(bubbles, messages) {
  const shown = bubbles.map(readWords);
  const findOnly = (words) => {
    const alike = messages.flatMap((known, message) => (isSameText(words, known.words) ? [message] : []));
    if (alike.length !== 1) return -1;
    const same = shown.filter((other) => isSameText(other, messages[alike[0]].words));
    return same.length === 1 ? alike[0] : -1;
  };
  const found = shown.map(findOnly);
  const isSure = (message, bubble) =>
    message >= 0 &&
    (messages[message].words.length >= MIN_SURE ||
      (message > 0 && found[bubble - 1] === message - 1 && found[bubble + 1] === message + 1));
  const sure = found.flatMap((message, bubble) => (isSure(message, bubble) ? [{ bubble, message }] : []));
  const isInOrder = sure.every((one, index) => index === 0 || one.message > sure[index - 1].message);
  return isInOrder ? [{ bubble: -1, message: -1, isEnd: true }, ...sure] : [];
}
/** Whether a label has a time in it, on a clock of 24 hours or with the half of the day behind it. */
function isSentAt(label, sentAt) {
  const time = label.match(LAST_TIME_RE);
  if (!time || Number(time[2]) !== sentAt.getMinutes()) return false;
  const [half] = label.slice(time.index + time[0].length).split(",");
  if (clean(half) === "") return Number(time[1]) === sentAt.getHours();
  const isMorning = sentAt.getHours() < 12;
  if (/^\s*a\.?\s?m/i.test(half) && !isMorning) return false;
  if (/^\s*p\.?\s?m/i.test(half) && isMorning) return false;
  return Number(time[1]) % 12 === sentAt.getHours() % 12;
}
/** Whether a label has the words and the time of a message. */
function isLike(bubble, { words, sentAtMs }) {
  return isSentAt(labelOf(bubble), new Date(sentAtMs)) && readWords(bubble).includes(words);
}
/**
 * Finds the bubble of one message. Without words that only it has, it is known by its place
 * between two others that are certain, when every bubble there is like the message in that place.
 */
function findShown(bubbles, messages, wanted) {
  const anchors = findAnchors(bubbles, messages);
  const newer = anchors.filter(({ message }) => message <= wanted).at(-1);
  const older = anchors.find(({ message }) => message >= wanted);
  if (!newer || !older) return undefined;
  const between = messages.slice(newer.message + 1, older.message + 1);
  const isWhole =
    older.bubble - newer.bubble === between.length &&
    between.every((message, index) => isLike(bubbles[newer.bubble + 1 + index], message));
  const bubble = bubbles[newer.bubble + wanted - newer.message];
  return isWhole && isLike(bubble, messages[wanted]) ? bubble : undefined;
}

/**
 * Whether the conversation in a window is the one that is meant: by its name or number, and by the
 * messages in it. Where somebody else has the same name, messages that are not in the other
 * conversation have to tell them apart.
 */
function isRightChat(window, chat) {
  const header = readHeader(window);
  if (header === "") return false;
  const names = chat.names.map(clean);
  const isNamed =
    names.includes(header) ||
    (chat.phone !== "" && header.replace(/\D/g, "") === chat.phone) ||
    (chat.isSelf && header.startsWith(names[0]));
  if (!isNamed) return false;
  const known = chat.messages.filter(({ words }) => words !== "");
  if (known.length === 0) return !chat.hasNamesake;
  const bubbles = listBubbles(window).reverse();
  const isKnown = (bubble) => known.some(({ words }) => readWords(bubble).includes(words));
  const wanted = Math.min(bubbles.length, known.length) / 2;
  const telling = findAnchors(bubbles, chat.messages).filter(
    ({ isEnd, message }) => !isEnd && !chat.messages[message].isAlsoElsewhere,
  );
  const isTold = !chat.hasNamesake || telling.length >= NAMESAKE_MESSAGES;
  if (isTold && bubbles.length > 0 && bubbles.filter(isKnown).length >= wanted) return true;
  const table = find(window, MESSAGES);
  if (table) ax.act(table, "AXScrollDownByPage");
  return false;
}

function pageBack(window, pages) {
  const list = find(window, LIST);
  for (let page = 0; list && page < pages; page += 1) {
    ax.act(list, "AXScrollUpByPage");
    ax.wait(0.15);
  }
}
function listRows(window, name) {
  const list = find(window, LIST);
  const isNamed = (label) => label === name || label.startsWith(name + ",");
  return ax.list(list, "AXChildren").filter((row) => isNamed(labelOf(row)));
}
function pressRow(row) {
  ax.act(row, "AXScrollToVisible");
  ax.wait(0.2);
  press(row, "whatsapp_chat_not_found");
}
/** Presses a conversation in the list, further down when needed, and counts the pages. */
function openFromList(window, chat) {
  const name = clean(chat.names[0]);
  const list = find(window, LIST);
  const listLabels = () => ax.list(list, "AXChildren").map(labelOf).join("\n");
  for (let pages = 0; ; pages += 1) {
    const rows = listRows(window, name);
    if (rows.length === 1) {
      pressRow(rows[0]);
      return pages + 1;
    }
    const before = listLabels();
    const hasMoved =
      rows.length === 0 &&
      pages < MAX_PAGES &&
      ax.act(list, "AXScrollDownByPage") &&
      until(1, () => listLabels() !== before);
    if (hasMoved) continue;
    pageBack(window, pages);
    refuse(rows.length > 1 ? "whatsapp_same_name" : "whatsapp_chat_not_found");
  }
}

/** Closes what this program opened over a conversation, such as a menu or the reactions. */
function closeOverlays() {
  for (let tries = 0; tries < 3; tries += 1) {
    const overlay = findRole("AXPopover") || findById("ReactionsTray_ReactionButton");
    if (!overlay) return;
    ax.act(overlay, "AXCancel");
    ax.wait(0.25);
  }
}
function closeChatWindow(window) {
  until(3, () => {
    if (!listChatWindows().some((open) => ax.isSame(open, window))) return true;
    const button = ax.element(window, "AXCloseButton");
    if (button) ax.act(button, "AXPress");
    ax.wait(0.4);
    return false;
  });
}
function putBack({ window, header, pages }) {
  pageBack(window, pages);
  if (readHeader(window) === header) return;
  if (header === "") {
    const close = findMenuItem("close_chat");
    if (close) ax.act(close, "AXPress");
    return;
  }
  try {
    pageBack(window, openFromList(window, { names: [header] }));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
  }
}

/** Whether the conversation that is open now could not be found again in the list. */
function isOpenOneShared(window, chat) {
  const header = readHeader(window);
  if (header === "") return false;
  return chat.sharedNames.map(clean).includes(header) || listRows(window, header).length > 1;
}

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

/** Opens a conversation, does something in it, and has WhatsApp show what it showed before. */
function inChat({ chat, kind }, work) {
  requireFree();
  chat.messages = chat.messages.map((message) => ({ ...message, words: toComparable(message.words) }));
  if (kind === "read" && !(ax.app() && findWindow())) refuse("whatsapp_no_window");
  const front = ax.readFront();
  const wasInFront = ax.isWhatsAppInFront();
  const wasHidden = ax.app() ? ax.isHidden() : false;
  const window = requireWindow();
  if (findById("MultiSend_BackButton") || findRole("AXSheet")) refuse("whatsapp_busy");
  const before = { window, header: readHeader(window), pages: 0 };
  const chatWindows = listChatWindows();
  const isNew = (open) => !chatWindows.some((known) => ax.isSame(known, open));
  let hasLinked = false;
  try {
    if (!isRightChat(window, chat)) {
      if (isOpenOneShared(window, chat)) refuse("whatsapp_open_namesake");
      hasLinked = chat.phone !== "";
      if (hasLinked) ax.openLink("whatsapp://send?phone=" + chat.phone);
      else before.pages = openFromList(window, chat);
    }
    const isThere = (shown) => isRightChat(shown, chat);
    const place = until(8, () => [window, ...listChatWindows()].find(isThere));
    if (!place) refuse("whatsapp_chat_not_found");
    return work(place);
  } finally {
    closeOverlays();
    const opened = hasLinked ? listChatWindows().filter(isNew) : [];
    opened.forEach(closeChatWindow);
    if (opened.length === 0 && !isLeft) putBack(before);
    if (wasHidden) ax.hide();
    if (!wasInFront && ax.isWhatsAppInFront()) ax.bringBack(front);
  }
}
`;
