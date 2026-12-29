/** The part of the window program that finds and opens a conversation in the list of WhatsApp. */
export const WINDOW_LIST_SOURCE = String.raw`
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
`;
