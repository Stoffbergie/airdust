/** The part of the window program that finds and opens conversations in the list of WhatsApp. */
export const WINDOW_LIST_SOURCE = String.raw`
function pageBack(window, pages) {
  const list = find(window, LIST);
  for (let page = 0; list && page < pages; page += 1) {
    ax.act(list, "AXScrollUpByPage");
    ax.wait(0.15);
  }
}
/** Lists the rows of a conversation, which can have more behind the name. That is no other name. */
function listRows(window, { names, isSelf = false, longerNames = [] }) {
  const [name] = names.map(clean);
  const ends = isSelf ? [",", " ("] : [","];
  const isOther = (label) => longerNames.map(clean).some((other) => label.startsWith(other));
  const isNamed = (label) =>
    label === name || (ends.some((end) => label.startsWith(name + end)) && !isOther(label));
  return ax.list(find(window, LIST), "AXChildren").filter((row) => isNamed(labelOf(row)));
}
function pressRow(row) {
  ax.act(row, "AXScrollToVisible");
  ax.wait(0.2);
  press(row, "whatsapp_chat_not_found");
}
/** Finds a conversation in the list, further down when needed, and counts the pages. */
function findInList(window, chat, maxPages) {
  const list = find(window, LIST);
  const listLabels = () => ax.list(list, "AXChildren").map(labelOf).join("\n");
  for (let pages = 0; ; pages += 1) {
    const rows = listRows(window, chat);
    if (rows.length === 1) return { row: rows[0], pages };
    const before = listLabels();
    const hasMoved =
      rows.length === 0 &&
      pages < maxPages &&
      ax.act(list, "AXScrollDownByPage") &&
      until(1, () => listLabels() !== before);
    if (hasMoved) continue;
    pageBack(window, pages);
    refuse(rows.length > 1 ? "whatsapp_same_name" : "whatsapp_chat_not_found");
  }
}

function openFromList(window, chat) {
  const { row, pages } = findInList(window, chat, MAX_PAGES);
  pressRow(row);
  return pages + 1;
}
`;
