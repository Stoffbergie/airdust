/** The part of the window program that finds and opens conversations in the list of WhatsApp. */
export const WINDOW_LIST_SOURCE = String.raw`
const SEARCH_BOX = "TokenizedSearchBar_TextView";
const CLOSE_SEARCH = "TokenizedSearchBar_DeleteButton";
const FOUND_CHAT = "ChatListSearchView_ChatResult";
const OPEN_SECONDS = 5;

function pageBack(window, pages) {
  const list = find(window, LIST);
  for (let page = 0; list && page < pages; page += 1) {
    ax.act(list, "AXScrollUpByPage");
    ax.wait(0.15);
  }
}
/**
 * Finds which rows are of a conversation. Someone who is not saved stands there by their number,
 * which nobody else has. There can be more behind a name, but no other name.
 */
function filterRows(rows, { names, phone = "", isSelf = false, longerNames = [] }) {
  const exact = rows.filter((row) => isNumber(labelOf(row).split(", ")[0], phone));
  if (exact.length > 0) return exact;
  const [name] = names.map(clean);
  const ends = isSelf ? [",", " ("] : [","];
  const isOther = (label) => longerNames.map(clean).some((other) => label.startsWith(other));
  const isNamed = (label) =>
    label === name || (ends.some((end) => label.startsWith(name + end)) && !isOther(label));
  return rows.filter((row) => isNamed(labelOf(row)));
}
function listRows(window, chat) {
  return filterRows(ax.list(find(window, LIST), "AXChildren"), chat);
}
function pressRow(row) {
  ax.act(row, "AXScrollToVisible");
  ax.wait(0.2);
  press(row, "whatsapp_chat_not_found");
}
function readLabels(list) {
  return ax.list(list, "AXChildren").map(labelOf).join("\n");
}
/** Goes to one end of a list, as the person may have left it anywhere. Nothing moves there. */
function goToEnd(list, scroll) {
  for (let pages = 0; pages < MAX_PAGES; pages += 1) {
    const before = readLabels(list);
    ax.act(list, scroll);
    if (!until(0.3, () => readLabels(list) !== before)) return;
  }
}
/** Finds a conversation in the list, wherever that stands, and counts the pages from the top. */
function findInList(window, chat) {
  const list = find(window, LIST);
  if (listRows(window, chat).length === 0) goToEnd(list, "AXScrollUpByPage");
  for (let pages = 0; ; pages += 1) {
    const rows = listRows(window, chat);
    if (rows.length === 1) return { row: rows[0], pages };
    const before = readLabels(list);
    const hasMoved =
      rows.length === 0 &&
      pages < MAX_PAGES &&
      ax.act(list, "AXScrollDownByPage") &&
      until(1, () => readLabels(list) !== before);
    if (hasMoved) continue;
    pageBack(window, pages);
    refuse(rows.length > 1 ? "whatsapp_same_name" : "whatsapp_chat_not_found");
  }
}

function openFromList(window, chat) {
  const { row, pages } = findInList(window, chat);
  pressRow(row);
  return pages + 1;
}

function closeSearch() {
  const close = findById(CLOSE_SEARCH);
  if (close) ax.act(close, "AXPress");
}
/** Writes in the box for a search, which only takes what is pasted. */
function searchFor(window, words) {
  const box = find(window, SEARCH_BOX) || refuse("whatsapp_chat_not_found");
  ax.act(box, "AXPress");
  ax.set(box, "AXFocused", true);
  if (!until(2, () => ax.isOn(box, "AXFocused"))) refuse("whatsapp_chat_not_found");
  const kept = ax.keepClipboard();
  const changeCount = ax.putTextOnClipboard(words);
  try {
    ax.paste();
    if (!until(2, () => valueOf(box) === words)) refuse("whatsapp_chat_not_found");
  } finally {
    ax.restoreClipboard(kept, changeCount);
  }
}
/**
 * Lists the conversations a search came up with. WhatsApp can have a name of its own for someone,
 * so the only one it found by their number counts too, once the messages in it are right.
 */
function listFound(chat, words) {
  const found = findAnywhere((_, id) => id === FOUND_CHAT);
  const named = filterRows(found, chat);
  if (named.length > 0 || words !== chat.phone) return named;
  if (found.length === 1) chat.foundLabel = labelOf(found[0]);
  return found;
}
/** Tells whether it opened. WhatsApp may not hear the first press right after it woke up. */
function pressUntilOpen(window, chat, listChats) {
  return until(OPEN_SECONDS, () => {
    const rows = listChats();
    if (rows.length > 1) refuse("whatsapp_same_name");
    const [row] = rows;
    if (row) ax.act(row, "AXScrollToVisible");
    ax.wait(0.2);
    if (row) ax.act(row, "AXPress");
    return until(1, () => isRightChat(window, chat));
  });
}
/** Searches for a conversation in each way there is, and tells what it was found by. */
function findBySearching(window, chat) {
  for (const words of chat.searches) {
    searchFor(window, words);
    ax.wait(0.5);
    const found = until(4, () => {
      const rows = listFound(chat, words);
      return rows.length > 0 && rows;
    });
    if (found && found.length > 1) refuse("whatsapp_same_name");
    if (found) return words;
    closeSearch();
  }
  return refuse("whatsapp_chat_not_found");
}
/** Opens a conversation from the list, or by searching for its number or name. */
function openOutOfSight(window, chat) {
  const listInSight = () => (chat.hasNamesake ? [] : listRows(window, chat));
  if (listInSight().length === 1 && pressUntilOpen(window, chat, listInSight)) return;
  closeSearch();
  try {
    const words = findBySearching(window, chat);
    pressUntilOpen(window, chat, () => listFound(chat, words));
  } finally {
    closeSearch();
  }
}
`;
