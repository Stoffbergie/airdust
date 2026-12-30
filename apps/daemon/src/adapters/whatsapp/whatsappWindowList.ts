/** The part of the window program that finds and opens conversations in the list of WhatsApp. */
export const WINDOW_LIST_SOURCE = String.raw`
const SEARCH_BOX = "TokenizedSearchBar_TextView";
const CLOSE_SEARCH = "TokenizedSearchBar_DeleteButton";
const FOUND_CHAT = "ChatListSearchView_ChatResult";

function pageBack(window, pages) {
  const list = find(window, LIST);
  for (let page = 0; list && page < pages; page += 1) {
    ax.act(list, "AXScrollUpByPage");
    ax.wait(0.15);
  }
}
/** Finds which rows are of a conversation. There can be more behind the name, but no other name. */
function filterRows(rows, { names, isSelf = false, longerNames = [] }) {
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
/** The person may have left the list further down. Going up does nothing at the top. */
function goToTop(list) {
  for (let pages = 0; pages < MAX_PAGES; pages += 1) {
    const before = readLabels(list);
    ax.act(list, "AXScrollUpByPage");
    if (!until(0.3, () => readLabels(list) !== before)) return;
  }
}
/** Finds a conversation in the list, wherever that stands, and counts the pages from the top. */
function findInList(window, chat) {
  const list = find(window, LIST);
  if (listRows(window, chat).length === 0) goToTop(list);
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
  until(2, () => ax.isOn(box, "AXFocused"));
  const kept = ax.keepClipboard();
  const changeCount = ax.putTextOnClipboard(words);
  try {
    ax.paste();
    if (!until(2, () => valueOf(box) === words)) refuse("whatsapp_chat_not_found");
  } finally {
    ax.restoreClipboard(kept, changeCount);
  }
}
/** Opens a conversation from the list, or by searching for its number or name. */
function openOutOfSight(window, chat) {
  const inSight = chat.hasNamesake ? [] : listRows(window, chat);
  if (inSight.length === 1) return pressRow(inSight[0]);
  try {
    searchFor(window, chat.phone || clean(chat.names[0]));
    const listFound = () => filterRows(findAnywhere((_, id) => id === FOUND_CHAT), chat);
    const found = until(4, () => listFound().length > 0 && listFound());
    if (!found) refuse("whatsapp_chat_not_found");
    if (found.length > 1) refuse("whatsapp_same_name");
    press(found[0], "whatsapp_chat_not_found");
    ax.wait(0.5);
  } finally {
    closeSearch();
  }
}
`;
