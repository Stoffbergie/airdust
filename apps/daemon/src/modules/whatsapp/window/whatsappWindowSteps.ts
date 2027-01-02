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
const QUOTE = "ReplyContextView_DismissButton";
const MAX_LOOKED_AT = 4000;
const MAX_PAGES = 40;
const MAX_COMPARED = 80;
/** Words this long are in no label by chance. */
const MIN_SURE = 13;
/**
 * Before today there is a date too: "30 December at 21:47", or "December 30, 2025 at 9:47 PM". Only
 * the half of the day comes between it and the next comma. The words of a message, and of the one it
 * answers, can hold a time as well.
 */
const TIMES_RE =
  /,(?:[^,\n]*,\s*\d{4})?(?:[^,\n]*\s)?(\d{1,2})[:.](\d{2})([^\d,:]{0,12})(?=,|$)/gsu;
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
/** Whether WhatsApp shows someone by this number, which it reads out in groups of digits. */
function isNumber(shown, phone) {
  return Boolean(phone) && /^[\d\s+,().-]+$/.test(shown) && shown.replace(/\D/g, "") === phone;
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
function findMenuItem(id) {
  const bar = ax.element(ax.app(), "AXMenuBar");
  return bar ? find(bar, id) : undefined;
}

function findWindow() {
  return ax.list(ax.app(), "AXWindows").find((window) => find(window, LIST));
}
function requireWindow(isOutOfSight) {
  if (!ax.app()) refuse("whatsapp_closed");
  const shown = findWindow();
  if (shown) return shown;
  if (isOutOfSight) refuse("whatsapp_no_window");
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

/**
 * Reads a label once for every time in it, as any of them can be when the message was sent. The
 * words are what comes before that time, without who wrote them.
 */
function readLabel(bubble) {
  const label = labelOf(bubble);
  const start = label.indexOf(", ");
  return [...label.matchAll(TIMES_RE)].map(({ index, 1: hour, 2: minute, 3: half }) => ({
    words: start < 0 || index <= start ? "" : toComparable(label.slice(start + 2, index)),
    hour: Number(hour),
    minute: Number(minute),
    half,
  }));
}
/** A long text may be cut off in a label, but what is there has to be the same up to its end. */
function isSameText(shown, words) {
  return words !== "" && (shown === words || (shown.length >= MAX_COMPARED && words.startsWith(shown)));
}

/** Whether a time is that of a message, on a clock of 24 hours or with the half of the day. */
function isSentAt({ hour, minute, half }, sentAtMs) {
  const sentAt = new Date(sentAtMs);
  if (minute !== sentAt.getMinutes()) return false;
  if (clean(half) === "") return hour === sentAt.getHours();
  const isMorning = sentAt.getHours() < 12;
  if (/^\s*a\.?\s?m/i.test(half) && !isMorning) return false;
  if (/^\s*p\.?\s?m/i.test(half) && isMorning) return false;
  return hour % 12 === sentAt.getHours() % 12;
}
/** Whether a label has the time and at least the words of a message, such as below a photo. */
function isLike(readings, { words, sentAtMs }) {
  return readings.some((reading) => isSentAt(reading, sentAtMs) && reading.words.includes(words));
}
/**
 * Finds for each label which message has exactly its words and its time, when no other label and no
 * other message has both. Without one it is -1.
 */
function pairUp(shown, messages) {
  const isSame = (readings, { words, sentAtMs }) =>
    readings.some((reading) => isSentAt(reading, sentAtMs) && isSameText(reading.words, words));
  return shown.map((readings) => {
    const alike = messages.flatMap((known, message) => (isSame(readings, known) ? [message] : []));
    if (alike.length !== 1) return -1;
    return shown.filter((other) => isSame(other, messages[alike[0]])).length === 1 ? alike[0] : -1;
  });
}

/**
 * Finds which labels certainly show which message, both with the newest first. That is so for a
 * longer text that no other label and no other message has. A short one can also be the name of
 * something, as in "Photo", so the messages right before and after it have to fit as well. The
 * first entry is the newest end of both.
 */
function findAnchors(shown, messages) {
  const found = pairUp(shown, messages);
  const isSure = (message, bubble) =>
    message >= 0 &&
    (messages[message].words.length >= MIN_SURE ||
      (message > 0 && found[bubble - 1] === message - 1 && found[bubble + 1] === message + 1));
  const sure = found.flatMap((message, bubble) => (isSure(message, bubble) ? [{ bubble, message }] : []));
  const isInOrder = sure.every((one, index) => index === 0 || one.message > sure[index - 1].message);
  return isInOrder ? [{ bubble: -1, message: -1, isEnd: true }, ...sure] : [];
}
/** Reads the bubbles in sight once, the newest first, and which of them are certain. */
function readBubbles(window, messages) {
  const bubbles = listBubbles(window).reverse();
  const shown = bubbles.map(readLabel);
  return { bubbles, shown, anchors: findAnchors(shown, messages) };
}
/**
 * Finds the bubble of one message. Without a longer text that nothing else has, it is known by its
 * place between two others that are certain, when every bubble there is like the message in that
 * place.
 */
function findShown({ bubbles, shown, anchors }, messages, wanted) {
  const sure = anchors.find(({ message }) => message === wanted);
  if (sure) return bubbles[sure.bubble];
  const newer = anchors.filter(({ message }) => message <= wanted).at(-1);
  const older = anchors.find(({ message }) => message >= wanted);
  if (!newer || !older) return undefined;
  const between = messages.slice(newer.message + 1, older.message + 1);
  const isWhole =
    older.bubble - newer.bubble === between.length &&
    between.every((message, index) => isLike(shown[newer.bubble + 1 + index], message));
  const place = newer.bubble + wanted - newer.message;
  return isWhole && isLike(shown[place], messages[wanted]) ? bubbles[place] : undefined;
}

/**
 * Whether the conversation in a window is the one that is meant: by its name or number, and by the
 * messages in it. Where somebody else has the same name, messages that are not in the other
 * conversation have to tell them apart. One found by its number has the name it was found under. The
 * person's own conversation can have any name before "(You)", so its messages have to tell.
 */
function isRightChat(window, chat) {
  const header = readHeader(window);
  if (header === "") return false;
  const names = chat.names.map(clean);
  const isExact = isNumber(header, chat.phone);
  const isNamed =
    isExact ||
    names.includes(header) ||
    (chat.isSelf && header.startsWith(names[0]));
  const isLikeOwn = chat.isSelf && /\(.+\)$/u.test(header);
  if (!isNamed && !isLikeOwn && chat.foundLabel !== header) return false;
  const hasOwnTitle = names.includes(header) || isLikeOwn;
  const isOnlyOne = isExact || (hasOwnTitle && !chat.hasNamesake);
  if (chat.messages.every(({ words }) => words === "")) return isOnlyOne;
  const bubbles = listBubbles(window).reverse().map(readLabel);
  /** An album from somebody else has no time in its label, so it tells nothing. */
  const dated = bubbles.filter((readings) => readings.length > 0);
  if (bubbles.length > 0 && dated.length === 0) return isOnlyOne;
  const isKnown = (readings) => chat.messages.some((message) => isLike(readings, message));
  const wanted = Math.min(dated.length, chat.messages.length) / 2;
  const telling = findAnchors(bubbles, chat.messages).filter(
    ({ isEnd, message }) => !isEnd && !chat.messages[message].isAlsoElsewhere,
  );
  const isTold = isNamed
    ? isExact || !chat.hasNamesake || telling.length >= NAMESAKE_MESSAGES
    : telling.length > 0 || (chat.foundLabel === header && dated.every(isKnown));
  if (isTold && dated.length > 0 && dated.filter(isKnown).length >= wanted) return true;
  const table = find(window, MESSAGES);
  if (table) ax.act(table, "AXScrollDownByPage");
  return false;
}

/** Finds what takes a quote away again. WhatsApp 27.1 has no name for it, so its place tells. */
function findQuote(window) {
  const composer = find(window, COMPOSER);
  const parts = composer ? ax.list(ax.element(composer, "AXParent"), "AXChildren") : [];
  const isCloseButton = (part) => part && ax.text(part, "AXRole") === "AXButton" && idOf(part) === "";
  const quoted = parts.findIndex(
    (part, index) =>
      ax.text(part, "AXRole") === "AXGenericElement" && isCloseButton(parts[index + 1]),
  );
  return quoted < 0 ? find(window, QUOTE) : parts[quoted + 1];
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
  return chat.sharedNames.map(clean).includes(header) || listRows(window, { names: [header] }).length > 1;
}

/** Opens a conversation, does something in it, and has WhatsApp show what it showed before. */
function workInChat(window, { chat, isOutOfSight }, work) {
  const before = { window, header: readHeader(window), pages: 0 };
  const chatWindows = listChatWindows();
  const isNew = (open) => !chatWindows.some((known) => ax.isSame(known, open));
  let hasLinked = false;
  try {
    if (!isRightChat(window, chat)) {
      if (isOpenOneShared(window, chat)) refuse("whatsapp_open_namesake");
      hasLinked = !isOutOfSight && chat.phone !== "";
      if (isOutOfSight) openOutOfSight(window, chat);
      else if (hasLinked) ax.openLink("whatsapp://send?phone=" + chat.phone);
      else before.pages = openFromList(window, chat);
    }
    const isThere = (shown) => isRightChat(shown, chat);
    const shownIn = until(8, () => [window, ...listChatWindows()].find(isThere));
    if (!shownIn) refuse("whatsapp_chat_not_found");
    if (chat.foundLabel) chat.names = [...chat.names, chat.foundLabel];
    return work(shownIn);
  } finally {
    closeOverlays();
    const opened = hasLinked ? listChatWindows().filter(isNew) : [];
    opened.forEach(closeChatWindow);
    if (opened.length === 0 && !isLeft) putBack(before);
  }
}
/**
 * Works in a conversation without being in the way of the person at the Mac. A WhatsApp without a
 * Dock icon is not always hidden, but anything that shows it would give it that icon.
 */
function inChat({ chat, isOutOfSight = false }, work) {
  requireFree();
  chat.messages = chat.messages.map((message) => ({ ...message, words: toComparable(message.words) }));
  const front = ax.readFront();
  const wasInFront = ax.isWhatsAppInFront();
  const wasHidden = isOutOfSight || (ax.app() ? ax.isHidden() : false);
  stayBehind = () => {
    if (!wasInFront && ax.isWhatsAppInFront()) ax.bringBack(front);
  };
  const window = requireWindow(isOutOfSight);
  if (findById("MultiSend_BackButton") || findRole("AXSheet")) refuse("whatsapp_busy");
  const run = () => workInChat(window, { chat, isOutOfSight: wasHidden }, work);
  try {
    return wasHidden ? whileOutOfSight(window, run) : run();
  } finally {
    stayBehind();
  }
}
`;
