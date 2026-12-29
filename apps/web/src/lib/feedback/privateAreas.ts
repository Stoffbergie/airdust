import type { PictureArea } from "./pictureCanvas.ts";

/** The words of Airdust itself. Anything else that is written on screen is hidden. */
const OWN_WORDS = new Set([
  "Inbox",
  "Chats",
  "Calendar",
  "Notes",
  "Reminders",
  "Agents",
  "Feedback",
  "Settings",
  "Settled",
  "Snoozed",
  "Drafts",
  "Sent",
  "Archive",
  "Trash",
  "Accounts",
  "Today",
  "Yesterday",
  "Tomorrow",
  "Reply",
  "Reply all",
  "Forward",
  "Send",
  "Settle",
  "Snooze",
  "Search",
  "New",
  "Join",
  "Accept",
  "Maybe",
  "Decline",
  "Day",
  "Week",
  "Month",
]);
const PICTURES = "img, video, canvas, iframe, object, embed, input, textarea, select, audio";
const MARGIN = 2;

function describeArea(rect: DOMRect): PictureArea | undefined {
  const isOnScreen =
    rect.width > 0 &&
    rect.height > 0 &&
    rect.right > 0 &&
    rect.bottom > 0 &&
    rect.left < window.innerWidth &&
    rect.top < window.innerHeight;
  if (!isOnScreen) return undefined;
  return {
    x: Math.floor(rect.left - MARGIN),
    y: Math.floor(rect.top - MARGIN),
    width: Math.ceil(rect.width + MARGIN * 2),
    height: Math.ceil(rect.height + MARGIN * 2),
  };
}

function listTextRects(): Array<DOMRect> {
  const rects: Array<DOMRect> = [];
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let text = texts.nextNode(); text !== null; text = texts.nextNode()) {
    const words = text.nodeValue?.trim() ?? "";
    if (words === "" || OWN_WORDS.has(words)) continue;
    range.selectNodeContents(text);
    rects.push(...range.getClientRects());
  }
  return rects;
}

/** Every place in the window where something can be read or seen that is not Airdust itself. */
export function findPrivateAreas(): Array<PictureArea> {
  const pictures = [...document.querySelectorAll(PICTURES)].map((element) =>
    element.getBoundingClientRect(),
  );
  return [...listTextRects(), ...pictures].flatMap((rect) => describeArea(rect) ?? []);
}
