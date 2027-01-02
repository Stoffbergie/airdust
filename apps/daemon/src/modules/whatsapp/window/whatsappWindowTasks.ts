/** The part of the window program that does the work inside the right conversation. */
export const WINDOW_TASKS_SOURCE = String.raw`
const EDITOR_SEND = "WAMultiSendBottomBarView_SendButton";
const EDITOR_PERSON = "WAMultiSendBottomBarView_AudienceSelector";
const REACTION = "ReactionsTray_ReactionButton";
const QUICK_REACTIONS = 6;
/** WhatsApp drops these lines, but only counts text as typed when the box changes its height. */
const PADDING = "\n\n\n";

/** Becomes true right before the press after which a message can be on its way. */
let mayBeSent = false;
/** Whether what was prepared still stands in WhatsApp, where the person can send it. */
let isLeft = false;

function pressSend(button) {
  requireFree();
  mayBeSent = true;
  if (!ax.act(button, "AXPress")) ax.wait(0.5);
}
/** Tells whether the box could be emptied. WhatsApp does not hear every key while out of sight. */
function emptyBox(composer) {
  ax.act(composer, "AXPress");
  ax.set(composer, "AXFocused", true);
  until(2, () => ax.isOn(composer, "AXFocused"));
  const kept = ax.keepClipboard();
  const isEmpty = until(5, () => {
    if (ax.isOn(composer, "AXFocused")) ax.cutAll();
    return until(1, () => valueOf(composer) === "");
  });
  ax.restoreClipboard(kept, ax.countClipboard());
  return isEmpty === true;
}
/** Takes our text out of the box again, unless the person has taken over. */
function takeBack(window, chat, text) {
  isLeft = isInUse() || !isRightChat(window, chat);
  if (isLeft) return;
  const own = findOwnBox(window, chat, text);
  if (own) isLeft = !emptyBox(own);
}
/** Clears the box when it still has exactly this text, from a try the person interrupted. */
function clearLeftText(window, chat, text) {
  const own = until(3, () => find(window, COMPOSER)) && findOwnBox(window, chat, text);
  if (!own) return;
  requireFree();
  isLeft = !emptyBox(own);
  if (isLeft) return;
  const quote = findQuote(window);
  if (quote) ax.act(quote, "AXPress");
  until(2, () => !findQuote(window) && !find(window, SEND));
}
/** Finds the box, as long as nothing is written in it. */
function requireEmptyBox(window) {
  const composer = until(3, () => find(window, COMPOSER));
  if (!composer) refuse("whatsapp_read_only");
  if (clean(valueOf(composer)) !== "" || find(window, SEND)) refuse("whatsapp_draft");
  return composer;
}
/** Finds the box when no message was begun in it. A quote without a text is one too. */
function requireComposer(window) {
  const composer = requireEmptyBox(window);
  if (findQuote(window)) refuse("whatsapp_draft");
  return composer;
}
/** Finds the box again, as long as it has our text and is in the right conversation. */
function findOwnBox(window, chat, text) {
  const composer = find(window, COMPOSER);
  const isOwn = Boolean(composer) && clean(valueOf(composer)) === clean(text);
  return isOwn && isRightChat(window, chat) ? composer : undefined;
}
/** Writes a text and sends it, when the box, any quote and the conversation are still ours. */
function writeAndSend(window, chat, { text, isAnswer }) {
  const composer = requireEmptyBox(window);
  ax.act(composer, "AXPress");
  ax.set(composer, "AXFocused", true);
  ax.set(composer, "AXValue", text + PADDING);
  const findSend = () =>
    (!isAnswer || findQuote(window)) && findOwnBox(window, chat, text) && find(window, SEND);
  try {
    const isWritten = until(4, findSend);
    if (isWritten && /https?:\/\//.test(text)) ax.wait(2.5);
    const send = isWritten && findSend();
    if (!send) refuse(isWritten ? "whatsapp_in_use" : "whatsapp_not_typed");
    pressSend(send);
  } finally {
    if (!mayBeSent) takeBack(window, chat, text);
  }
  until(4, () => clean(valueOf(composer)) === "");
}

function closeEditor() {
  const back = findById("MultiSend_BackButton");
  if (back) ax.act(back, "AXPress");
  ax.wait(0.5);
}
/** The one recipient the editor names is written in full, by the first word, by number, or as "You". */
function isForChat(window, chat) {
  const people = findAnywhere(
    (element, id) => id.startsWith(EDITOR_PERSON) && ax.text(element, "AXRole") === "AXButton",
  );
  if (people.length !== 1) return false;
  const name = labelOf(people[0]);
  const names = [...chat.names, ...chat.searches, readHeader(window)].map(clean).filter((known) => known !== "");
  if (chat.isSelf || isNumber(name, chat.phone)) return true;
  return name !== "" && names.some((known) => known === name || known.startsWith(name + " "));
}
function sendFile(window, chat, path) {
  const composer = requireComposer(window);
  ax.act(composer, "AXPress");
  ax.set(composer, "AXFocused", true);
  until(2, () => ax.isOn(composer, "AXFocused"));
  ax.wait(0.3);
  const kept = ax.keepClipboard();
  const changeCount = ax.putFileOnClipboard(path);
  let send;
  let isOurFile = false;
  try {
    if (!isRightChat(window, chat) || !ax.isClipboardOurs(changeCount)) refuse("whatsapp_in_use");
    requireFree();
    ax.paste();
    send = until(8, () => findById(EDITOR_SEND));
    /** WhatsApp takes the file from the clipboard a moment after its editor is open. */
    if (send) ax.wait(1.5);
    isOurFile = ax.isClipboardOurs(changeCount);
  } finally {
    ax.restoreClipboard(kept, changeCount);
  }
  try {
    if (!isOurFile) refuse("whatsapp_in_use");
    if (!send) refuse("whatsapp_file_refused");
    if (!isForChat(window, chat)) refuse("whatsapp_other_recipient");
    pressSend(send);
  } finally {
    isLeft = !mayBeSent && isInUse();
    if (!mayBeSent && !isLeft) closeEditor();
  }
  if (until(8, () => !findById(EDITOR_SEND))) return;
  closeEditor();
  refuse("whatsapp_file_refused");
}

/** Finds the bubble of a message, from the newest one up when it is not in sight. */
function findBubble(window, chat, messageId) {
  const table = until(3, () => find(window, MESSAGES)) || refuse("whatsapp_window_changed");
  const wanted = chat.messages.findIndex(({ id }) => id === messageId);
  if (wanted < 0) refuse("whatsapp_message_not_found");
  const look = () => {
    const seen = readBubbles(window, chat.messages);
    const isPast = seen.anchors.some(({ message }) => message > wanted);
    return { bubble: findShown(seen, chat.messages, wanted), isPast };
  };
  let { bubble } = look();
  if (!bubble) goToEnd(table, "AXScrollDownByPage");
  for (let pages = 0; !bubble && pages < MAX_PAGES; pages += 1) {
    const seen = look();
    bubble = seen.bubble;
    if (bubble || seen.isPast || !ax.act(table, "AXScrollUpByPage")) break;
    ax.wait(0.35);
  }
  if (!bubble) {
    goToEnd(table, "AXScrollDownByPage");
    refuse("whatsapp_message_not_found");
  }
  const label = labelOf(bubble);
  ax.act(bubble, "AXScrollToVisible");
  ax.wait(0.2);
  return labelOf(bubble) === label ? bubble : refuse("whatsapp_other_message");
}
/**
 * The menu brings WhatsApp to the front, and can close when that is undone before something in it
 * is pressed.
 */
function pressInMenu(bubble, id) {
  if (!ax.act(bubble, "AXShowMenu")) refuse("whatsapp_window_changed");
  const item = until(2, () => findById(id));
  const isPressed = Boolean(item) && ax.act(item, "AXPress");
  hideMenu();
  if (!isPressed) refuse("whatsapp_not_offered");
}
function answer(window, chat, { messageId, text, mayBeLeft }) {
  if (mayBeLeft) clearLeftText(window, chat, text);
  requireComposer(window);
  pressInMenu(findBubble(window, chat, messageId), "reply");
  if (!until(3, () => findQuote(window))) refuse("whatsapp_not_offered");
  try {
    writeAndSend(window, chat, { text, isAnswer: true });
  } finally {
    const quote = !mayBeSent && !isLeft && isRightChat(window, chat) && findQuote(window);
    if (quote) ax.act(quote, "AXPress");
  }
}

function sendText(window, chat, { text, mayBeLeft }) {
  if (mayBeLeft) clearLeftText(window, chat, text);
  requireComposer(window);
  requireFree();
  writeAndSend(window, chat, { text, isAnswer: false });
}

function isSameEmoji(one, other) {
  const plain = (emoji) => clean(emoji).replaceAll("\ufe0f", "");
  return plain(one) === plain(other);
}
function withoutTone(emoji) {
  return emoji.replace(/[\u{1f3fb}-\u{1f3ff}]/gu, "");
}
/** Opens the reactions of a message: six quick ones, then the person's own when it is another. */
function openReactions(window, chat, messageId) {
  pressInMenu(findBubble(window, chat, messageId), "react");
  const list = () => findAnywhere((_, id) => id === REACTION);
  if (!until(3, () => list().length >= QUICK_REACTIONS)) refuse("whatsapp_not_offered");
  ax.wait(0.6);
  return list();
}
function pickReaction(emoji) {
  const plus = findById("ReactionsTray_PlusSign") || refuse("whatsapp_not_offered");
  press(plus, "whatsapp_not_offered");
  const isSearch = (element) => ax.text(element, "AXSubrole") === "AXSearchField";
  const search = until(3, () => {
    const isPicker = findById("ReactionsKeyboard_Reaction");
    return isPicker && findAnywhere(isSearch).at(-1);
  });
  if (!search) refuse("whatsapp_not_offered");
  ax.set(search, "AXValue", withoutTone(emoji));
  const isWanted = (element, id) =>
    id === "ReactionsKeyboard_Reaction" &&
    isSameEmoji(withoutTone(labelOf(element)), withoutTone(emoji));
  const wanted = until(3, () => findAnywhere(isWanted)[0]) || refuse("whatsapp_not_offered");
  pressWhenFree(wanted, "whatsapp_not_offered");
  ax.wait(0.4);
  const tones = findAnywhere((_, id) => id === "EmojiSkinTone_Emoji");
  if (tones.length === 0) return;
  const tone = tones.find((element) => isSameEmoji(labelOf(element), emoji));
  pressWhenFree(tone || refuse("whatsapp_not_offered"), "whatsapp_not_offered");
}
function react(window, chat, { messageId, emoji, isOn }) {
  const shown = openReactions(window, chat, messageId);
  const own = shown.find((element) => ax.isOn(element, "AXSelected"));
  const isOwn = own !== undefined && isSameEmoji(labelOf(own), emoji);
  if (isOn === isOwn) return;
  if (!isOn && shown.indexOf(own) >= QUICK_REACTIONS) refuse("whatsapp_not_offered");
  const quick = isOn ? shown.find((element) => isSameEmoji(labelOf(element), emoji)) : own;
  if (quick) pressWhenFree(quick, "whatsapp_not_offered");
  else pickReaction(emoji);
  ax.wait(0.6);
}
/**
 * Marks an unread conversation read from the list, where the first action of its own does that.
 * Unlike opening it, this works while WhatsApp is out of sight, and it stays there.
 */
function markRead({ chat }) {
  requireFree();
  const window = (ax.app() && findWindow()) || refuse("whatsapp_no_window");
  if (chat.hasNamesake) refuse("whatsapp_same_name");
  const { row, pages } = findInList(window, chat);
  const action = ax.actions(row).find((name) => name.startsWith("Name:"));
  const isMarked = action !== undefined && ax.act(row, action);
  ax.wait(0.5);
  pageBack(window, pages);
  if (!isMarked) refuse("whatsapp_not_offered");
}

const TASKS = {
  file: (window, chat, task) => sendFile(window, chat, task.path),
  text: sendText,
  answer,
  react,
};

function perform(task) {
  if (task.kind === "ask") return { isAllowed: ax.isAllowed(task.isAsking) };
  if (!ax.isAllowed(false)) return { reason: "whatsapp_no_access", mayBeSent };
  try {
    if (task.kind === "read") markRead(task);
    else inChat(task, (window) => TASKS[task.kind](window, task.chat, task));
    return { mayBeSent };
  } catch (error) {
    const reason = error instanceof Refusal ? error.message : "whatsapp_window_changed";
    return { reason, mayBeSent, isLeft };
  }
}

function run() {
  ObjC.import("Foundation");
  const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const task = JSON.parse($.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding).js);
  return JSON.stringify(perform(task));
}
`;
