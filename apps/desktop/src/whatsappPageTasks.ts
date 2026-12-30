// @effect-diagnostics globalTimers:off nodeBuiltinImport:off
import * as NodePath from "node:path";

import type { PageChat, PageTask, WindowAnswer } from "@airdust/shared/whatsappPage";

import { lookUntil, PageRefusal, refusePage, WhatsAppPageHands } from "./whatsappPageHands.ts";

const CHAT_LOOK_MS = 6000;
const ROW_LOOK_MS = 4000;
const OLDER_PAGES = 12;
const OLDER_LOOK_MS = 2500;
const PREVIEW_LOOK_MS = 20_000;
const MEDIA_LOOK_MS = 10_000;
const MEDIA_ITEM = "ic-filter-filled";
const DOCUMENT_ITEM = "ic-description-filled";

const SEARCH = `document.querySelector("[data-testid=chat-list-search-container] input")`;
const BOX = `document.querySelector("#main footer [contenteditable=true]")`;
const QUOTE = `document.querySelector("#main footer [data-testid=quoted-message]")`;
const FOOTER_BUTTONS = `[...document.querySelectorAll("#main footer button")]`;
const MENU_ITEMS = `[...document.querySelectorAll("[role=menuitem], [role=application] li")]`;
const FLOATING = `[...document.querySelectorAll("[role=dialog] button, [role=dialog] [role=button]")]
  .filter((button) => !button.closest("#main [data-id]"))`;
const EMOJI_SEARCH = `document.querySelector("[data-testid=reaction_emoji_picker] input")`;
const OPEN_ROW = `document.querySelector("#pane-side [aria-selected=true]")`;
/** Signs that only turn the direction of a text, or ask for the coloured look of an emoji. */
const UNSEEN = "[\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufe0f]";

/** The first of these elements with this icon, as their words are in the language of the Mac. */
function withIcon(elements: string, icon: string): string {
  return `${elements}.find((element) =>
    [...element.querySelectorAll("svg title")].some((title) => title.textContent.endsWith("${icon}")))`;
}

const SEND = withIcon(FOOTER_BUTTONS, "ic-send-filled");
const SEND_FILE = withIcon(
  `[...document.querySelectorAll("button, [role=button]")]
    .filter((button) => !button.closest("#main footer"))`,
  "ic-send-filled",
);

function messageAt(id: string): string {
  return `document.querySelector('#main [data-id="' + CSS.escape(${JSON.stringify(id)}) + '"]')`;
}

/** Emoji can come with a sign that asks for their coloured look, which makes no difference here. */
function toPlainEmoji(emoji: string): string {
  return JSON.stringify(emoji.replaceAll("\u{fe0f}", ""));
}

function quickReaction(emoji: string): string {
  return `${FLOATING}.find((button) =>
    button.querySelector("img")?.alt.replaceAll("\\ufe0f", "") === ${toPlainEmoji(emoji)})`;
}

function ownReaction(emoji: string): string {
  return `[...document.querySelectorAll("[data-testid=reactions-details-cell-me]")].find((entry) =>
    [...entry.querySelectorAll("img")].some(({ alt }) =>
      alt.replaceAll("\\ufe0f", "") === ${toPlainEmoji(emoji)}))`;
}

function emojiInPicker(emoji: string): string {
  return `[...document.querySelectorAll("[role=gridcell] [data-emoji]")].find(({ dataset }) =>
    dataset.emoji.replaceAll("\\ufe0f", "") === ${toPlainEmoji(emoji)})`;
}

/** Goes down the picker until the emoji shows, as only the ones in sight are on the page. */
function scrollPickerTo(emoji: string): string {
  return `(async () => {
    let grid = document.querySelector("[role=gridcell] [data-emoji]");
    while (grid && grid.scrollHeight <= grid.clientHeight + 1) grid = grid.parentElement;
    for (let top = -1; grid && !(${emojiInPicker(emoji)}) && top !== grid.scrollTop; ) {
      top = grid.scrollTop;
      grid.scrollTop += grid.clientHeight * 0.8;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    (${emojiInPicker(emoji)})?.scrollIntoView({ block: "center" });
  })()`;
}

/** Does one thing in a chat on the page, and says how far it came. */
class PageTaskRun {
  private readonly page: WhatsAppPageHands;
  private readonly chat: PageChat;
  mayBeSent = false;

  constructor(page: WhatsAppPageHands, chat: PageChat) {
    this.page = page;
    this.chat = chat;
  }

  private isOpen(): Promise<boolean> {
    const known = JSON.stringify(this.chat.messages.map(({ id }) => id));
    return this.page.read<boolean>(`(() => {
      const known = new Set(${known});
      return [...document.querySelectorAll("#main [data-id]")].some(({ dataset }) => known.has(dataset.id));
    })()`);
  }

  /** Opens the row that has the messages of the chat, as several chats can have the same name. */
  private async openBySearch(words: string): Promise<boolean> {
    const digits = JSON.stringify(this.chat.phone);
    const names = JSON.stringify(this.chat.names);
    const rows = `[...document.querySelectorAll("#pane-side [role=row]")].filter((row) => {
      const clean = (name) =>
        name.normalize("NFC").replace(/${UNSEEN}/g, "").replace(/\\s+/g, " ").trim();
      const title = clean(row.querySelector("[data-testid=cell-frame-title] [title]")?.title ?? "");
      const isPhone = ${digits} !== "" && title.replace(/\\D/g, "") === ${digits};
      return isPhone || ${names}.some((name) => clean(name) === title);
    })`;
    await this.page.write(SEARCH, words);
    const count = await lookUntil(
      async () => (await this.page.read<number>(`${rows}.length`)) || undefined,
      ROW_LOOK_MS,
    );
    for (let index = 0; index < (count ?? 0); index += 1) {
      const row = `${rows}[${String(index)}]`;
      await this.page.read(`${row}?.scrollIntoView({ block: "center" })`);
      await this.page.press(row, "whatsapp_chat_not_found");
      const isRight = await lookUntil(async () => (await this.isOpen()) || undefined, CHAT_LOOK_MS);
      if (isRight === true) return true;
    }
    return false;
  }

  /** Refuses when the phone of another account was linked, which may share a group with this one. */
  async requireOwnNumber(): Promise<void> {
    const linked = await this.page.read<string | null>(`localStorage.getItem("last-wid-md")`);
    const number = linked?.match(/\d+/)?.[0];
    if (number === undefined) refusePage("whatsapp_unreadable");
    if (number !== this.chat.ownPhone) refusePage("whatsapp_page_other_number");
  }

  async open(): Promise<void> {
    if (await this.isOpen()) return;
    const ways = [this.chat.phone, ...this.chat.names].filter((words) => words !== "");
    for (const words of ways) if (await this.openBySearch(words)) return;
    refusePage("whatsapp_chat_not_found");
  }

  /** Finds a message, further up when needed, for which the phone may have to send older ones. */
  private async findMessage(id: string): Promise<string> {
    const message = messageAt(id);
    for (let pages = 0; pages < OLDER_PAGES && !(await this.page.has(message)); pages += 1) {
      const oldest = `document.querySelector("#main [data-id]")?.dataset.id`;
      const before = await this.page.read<string | undefined>(oldest);
      await this.page.read(`(() => {
        const older = [...document.querySelectorAll("#main [data-testid=conversation-panel-messages] button")]
          .find((button) => /older messages/i.test(button.innerText));
        older?.click();
        document.querySelector("#main [data-id]")?.scrollIntoView({ block: "end" });
      })()`);
      await lookUntil(
        async () => (await this.page.read<string | undefined>(oldest)) !== before || undefined,
        OLDER_LOOK_MS,
      );
    }
    if (!(await this.page.has(message))) refusePage("whatsapp_message_not_found");
    await this.page.read(`${message}.scrollIntoView({ block: "center" })`);
    return message;
  }

  private async pointAtMessage(id: string): Promise<string> {
    const message = await this.findMessage(id);
    const bubble = `(${message}?.querySelector("[data-testid=msg-container]") ?? ${message})`;
    await this.page.pointAt(bubble, "whatsapp_message_not_found");
    return message;
  }

  async react(id: string, emoji: string): Promise<void> {
    const message = await this.pointAtMessage(id);
    const open = `${message}?.querySelector("[data-testid=reaction-entry-point]")`;
    await this.page.press(open, "whatsapp_not_offered");
    await this.page.waitFor(
      `${FLOATING}.some((button) => button.ariaPressed)`,
      "whatsapp_not_offered",
    );
    const quick = quickReaction(emoji);
    if (await this.page.has(`${quick}?.ariaPressed === "true"`)) return;
    if (await this.page.has(quick)) await this.page.press(quick, "whatsapp_not_offered");
    else await this.pickReaction(emoji);
  }

  /** Takes back the own reaction in the list of them all, which has every emoji and knows whose. */
  async takeBackReaction(id: string, emoji: string): Promise<void> {
    const message = await this.findMessage(id);
    const reactions = `${message}?.querySelector("[data-testid=reaction-bubble]")`;
    if (!(await this.page.has(reactions))) return;
    await this.page.press(reactions, "whatsapp_not_offered");
    await this.page.press(ownReaction(emoji), "whatsapp_not_offered");
  }

  private async pickReaction(emoji: string): Promise<void> {
    await this.page.press(`${FLOATING}.at(-1)`, "whatsapp_not_offered");
    await this.page.waitFor(EMOJI_SEARCH, "whatsapp_not_offered");
    await this.page.waitFor(
      `document.querySelector("[role=gridcell] [data-emoji]")`,
      "whatsapp_not_offered",
    );
    await this.page.read(scrollPickerTo(emoji));
    await this.page.press(emojiInPicker(emoji), "whatsapp_not_offered");
  }

  private async requireEmptyBox(): Promise<void> {
    await this.page.waitFor(BOX, "whatsapp_read_only");
    if (await this.page.has(`${BOX}.innerText.trim() !== ""`)) refusePage("whatsapp_draft");
  }

  /** Takes back what was prepared, as WhatsApp keeps it and the next message would find it there. */
  private async clearBox(): Promise<void> {
    if (!(await this.page.has(BOX))) return;
    await this.page.read(`${BOX}.focus()`);
    this.page.contents.selectAll();
    this.page.contents.delete();
  }

  async write(text: string, answersId: string | undefined): Promise<void> {
    await this.requireEmptyBox();
    if (answersId !== undefined) await this.quote(answersId);
    await this.typeAndSend(text, answersId !== undefined);
  }

  private async quote(id: string): Promise<void> {
    const message = await this.pointAtMessage(id);
    const options = `${message}?.querySelector("[data-testid=icon-down-context]")`;
    await this.page.press(options, "whatsapp_not_offered");
    await this.page.press(withIcon(MENU_ITEMS, "ic-reply"), "whatsapp_not_offered");
    await this.page.waitFor(QUOTE, "whatsapp_not_offered");
  }

  /** Types a text and finds the button that sends it. Gives nothing when not all of it is there. */
  private async type(text: string, isAnswer: boolean) {
    await this.page.write(BOX, text);
    const letters = (words: string) => words.replaceAll(/[^\p{L}\p{N}]+/gu, "");
    const written = await this.page.read<string>(`${BOX}.innerText`);
    const isWritten =
      letters(written) === letters(text) && (await this.page.has(QUOTE)) === isAnswer;
    return isWritten ? this.page.reach(SEND) : undefined;
  }

  private async typeAndSend(text: string, isAnswer: boolean): Promise<void> {
    const send = await this.type(text, isAnswer).catch(() => undefined);
    if (send === undefined) {
      await this.clearBox();
      return refusePage("whatsapp_not_typed");
    }
    this.mayBeSent = true;
    this.page.click(send);
    const isTaken = await lookUntil(() => this.page.has(`${BOX}?.innerText.trim() === ""`));
    if (isTaken !== true) {
      await this.clearBox();
      refusePage("whatsapp_not_taken");
    }
  }

  /** Looks at the chat only now that it is certainly the right one, until it counts as read. */
  async read(): Promise<void> {
    const isRead = `${OPEN_ROW} && !${OPEN_ROW}.querySelector("[data-testid=icon-unread-count]")`;
    await this.page.whileLookedAt(() => this.page.waitFor(isRead, "whatsapp_not_offered"));
  }

  /** Gives the page a file for the picker it asks for, so that no picker ever shows. */
  private async chooseFile(path: string, menuItem: string): Promise<void> {
    await this.page.press(withIcon(FOOTER_BUTTONS, "ic-add"), "whatsapp_file_refused");
    const { debugger: protocol } = this.page.contents;
    protocol.attach("1.3");
    try {
      await protocol.sendCommand("Page.enable");
      await protocol.sendCommand("Page.setInterceptFileChooserDialog", { enabled: true });
      const { promise, resolve } = Promise.withResolvers<number | undefined>();
      protocol.on("message", (_event, method: string, asked: { backendNodeId?: number }) => {
        if (method === "Page.fileChooserOpened") resolve(asked.backendNodeId);
      });
      const timer = setTimeout(() => resolve(undefined), ROW_LOOK_MS);
      await this.page.press(withIcon(MENU_ITEMS, menuItem), "whatsapp_file_refused");
      const backendNodeId = await promise;
      clearTimeout(timer);
      if (backendNodeId === undefined) refusePage("whatsapp_file_refused");
      await protocol.sendCommand("DOM.setFileInputFiles", { files: [path], backendNodeId });
    } finally {
      protocol.removeAllListeners("message");
      protocol.detach();
    }
  }

  /** Prepares a photo or video, unless WhatsApp cannot show this one and says so. */
  private async prepareMedia(path: string): Promise<boolean> {
    await this.chooseFile(path, MEDIA_ITEM);
    const isReady = await lookUntil(() => this.page.has(SEND_FILE), MEDIA_LOOK_MS);
    if (isReady === true) return true;
    const isPreviewOpen = `document.querySelector("[role=dialog]") || ${SEND_FILE}`;
    await this.page.closeUntil(() => this.page.has(`!(${isPreviewOpen})`));
    if (await this.page.has(isPreviewOpen)) refusePage("whatsapp_file_refused");
    return false;
  }

  private async prepareDocument(path: string): Promise<void> {
    await this.chooseFile(path, DOCUMENT_ITEM);
    const name = JSON.stringify(NodePath.basename(path));
    await this.page.waitFor(
      `document.body.innerText.includes(${name})`,
      "whatsapp_file_refused",
      PREVIEW_LOOK_MS,
    );
  }

  async sendFile(path: string, isMedia: boolean): Promise<void> {
    await this.requireEmptyBox();
    if (!isMedia || !(await this.prepareMedia(path))) await this.prepareDocument(path);
    const send = await this.page.pointAt(SEND_FILE, "whatsapp_file_refused", PREVIEW_LOOK_MS);
    this.mayBeSent = true;
    this.page.click(send);
    await this.page.waitFor(`!(${SEND_FILE})`, "whatsapp_file_refused", PREVIEW_LOOK_MS);
  }
}

async function run(steps: PageTaskRun, task: PageTask): Promise<void> {
  await steps.requireOwnNumber();
  await steps.open();
  if (task.kind === "read") await steps.read();
  if (task.kind === "react" && task.isOn) await steps.react(task.messageId, task.emoji);
  if (task.kind === "react" && !task.isOn) await steps.takeBackReaction(task.messageId, task.emoji);
  if (task.kind === "answer") await steps.write(task.text, task.messageId);
  if (task.kind === "file") await steps.sendFile(task.path, task.isMedia);
}

/** Leaves no chat open, so that nothing that arrives there counts as read. */
async function tidyUp(page: WhatsAppPageHands): Promise<void> {
  await page.closeUntil(async () => !(await page.has(`document.querySelector("#main")`)));
  await page.write(SEARCH, "");
  page.contents.delete();
}

/** Does something in a chat on the page of WhatsApp Web, and leaves no chat open there. */
export async function doOnWhatsAppPage(
  contents: Electron.WebContents,
  task: PageTask,
): Promise<WindowAnswer> {
  const page = new WhatsAppPageHands(contents);
  const steps = new PageTaskRun(page, task.chat);
  const hasNoDialog = async () => !(await page.has(`document.querySelector("[role=dialog]")`));
  try {
    await page.closeUntil(hasNoDialog);
    await run(steps, task);
    return { mayBeSent: steps.mayBeSent };
  } catch (error) {
    const reason = error instanceof PageRefusal ? error.message : "whatsapp_window_changed";
    return { reason, mayBeSent: steps.mayBeSent };
  } finally {
    await tidyUp(page).catch(() => undefined);
  }
}
