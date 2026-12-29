// @effect-diagnostics globalTimers:off nodeBuiltinImport:off
import * as NodePath from "node:path";

import { lookUntil, PageRefusal, refusePage, WhatsAppPageHands } from "./whatsappPageHands.ts";

const CHAT_LOOK_MS = 6000;
const ROW_LOOK_MS = 4000;
const OLDER_PAGES = 12;
const OLDER_LOOK_MS = 2500;
const PREVIEW_LOOK_MS = 20_000;

const SEARCH = `document.querySelector("[data-testid=chat-list-search-container] input")`;
const BOX = `document.querySelector("#main footer [contenteditable=true]")`;
const QUOTE = `document.querySelector("#main footer [data-testid=quoted-message]")`;
const SEND = `document.querySelector("#main footer [data-testid=compose-btn-send], #main footer [aria-label=Send]")`;
const MENU_ITEMS = `[...document.querySelectorAll("[role=menuitem], [role=application] li")]`;
const FLOATING = `[...document.querySelectorAll("[role=dialog] button, [role=dialog] [role=button]")]
  .filter((button) => !button.closest("#main [data-id]"))`;
const EMOJI_SEARCH = `document.querySelector("[aria-label='Search reaction']")`;

/** A chat as the daemon describes it, with its newest messages first. */
interface PageChat {
  readonly names: ReadonlyArray<string>;
  readonly phone: string;
  readonly messages: ReadonlyArray<{ readonly id: string }>;
}

/** Something to do in a chat, as the daemon asks for it. */
export type PageTask = { readonly chat: PageChat } & (
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "answer"; readonly messageId: string; readonly text: string }
  | {
      readonly kind: "react";
      readonly messageId: string;
      readonly emoji: string;
      readonly isOn: boolean;
    }
  | { readonly kind: "read" }
);

/** How it went. Without a reason everything was done. */
export interface PageAnswer {
  readonly reason?: string;
  readonly mayBeSent: boolean;
}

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
      const title = row.querySelector("[data-testid=cell-frame-title]")?.innerText.trim() ?? "";
      const isPhone = ${digits} !== "" && title.replace(/\\D/g, "") === ${digits};
      return isPhone || ${names}.includes(title.replace(/\\s*\\((You|Jy)\\)$/, ""));
    })`;
    await this.page.write(SEARCH, words);
    const count = await lookUntil(
      async () => (await this.page.read<number>(`${rows}.length`)) || undefined,
      ROW_LOOK_MS,
    );
    for (let index = 0; index < (count ?? 0); index += 1) {
      await this.page.press(`${rows}[${String(index)}]`, "whatsapp_chat_not_found");
      const isRight = await lookUntil(async () => (await this.isOpen()) || undefined, CHAT_LOOK_MS);
      if (isRight === true) return true;
    }
    return false;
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

  async react(id: string, emoji: string, isOn: boolean): Promise<void> {
    const message = await this.pointAtMessage(id);
    const open = `${message}?.querySelector("[data-testid=reaction-entry-point]")`;
    await this.page.press(open, "whatsapp_not_offered");
    await this.page.waitFor(
      `${FLOATING}.some((button) => button.ariaPressed)`,
      "whatsapp_not_offered",
    );
    const own = `${FLOATING}.find((button) => button.ariaPressed === "true")`;
    if (!isOn) {
      if (await this.page.has(own)) await this.page.press(own, "whatsapp_not_offered");
      return;
    }
    const quick = quickReaction(emoji);
    if (await this.page.has(`${quick}?.ariaPressed === "true"`)) return;
    if (await this.page.has(quick)) await this.page.press(quick, "whatsapp_not_offered");
    else await this.pickReaction(emoji);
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

  /** Takes back what was prepared, unless it may be on its way. */
  private async clearBox(): Promise<void> {
    await this.page.read(`${BOX}?.focus()`);
    this.page.contents.selectAll();
    this.page.contents.delete();
  }

  async answer(id: string, text: string): Promise<void> {
    await this.requireEmptyBox();
    const message = await this.pointAtMessage(id);
    const options = `${message}?.querySelector("[data-testid=icon-down-context]")`;
    await this.page.press(options, "whatsapp_not_offered");
    const reply = `${MENU_ITEMS}.find((item) => item.innerText.trim() === "Reply")`;
    await this.page.press(reply, "whatsapp_not_offered");
    await this.page.waitFor(QUOTE, "whatsapp_not_offered");
    await this.page.write(BOX, text);
    const letters = (words: string) => words.replaceAll(/[^\p{L}\p{N}]+/gu, "");
    const written = await this.page.read<string>(`${BOX}.innerText`);
    const isReady = letters(written) === letters(text) && (await this.page.has(QUOTE));
    if (!isReady) {
      await this.clearBox();
      refusePage("whatsapp_not_typed");
    }
    await this.page.pointAt(SEND, "whatsapp_not_typed");
    this.mayBeSent = true;
    await this.page.press(SEND, "whatsapp_not_typed");
    await this.page.waitFor(`${BOX}?.innerText.trim() === ""`, "whatsapp_not_taken");
  }

  /** Gives the page a file for the picker it asks for, so that no picker ever shows. */
  private async chooseFile(path: string): Promise<void> {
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
      const item = `${MENU_ITEMS}.find((entry) => entry.innerText.trim() === "Document")`;
      await this.page.press(item, "whatsapp_file_refused");
      const backendNodeId = await promise;
      clearTimeout(timer);
      if (backendNodeId === undefined) refusePage("whatsapp_file_refused");
      await protocol.sendCommand("DOM.setFileInputFiles", { files: [path], backendNodeId });
    } finally {
      protocol.removeAllListeners("message");
      protocol.detach();
    }
  }

  async sendFile(path: string): Promise<void> {
    await this.requireEmptyBox();
    await this.page.press(
      `document.querySelector("#main footer [aria-label=Attach]")`,
      "whatsapp_file_refused",
    );
    await this.chooseFile(path);
    const name = JSON.stringify(NodePath.basename(path));
    await this.page.waitFor(
      `document.body.innerText.includes(${name})`,
      "whatsapp_file_refused",
      PREVIEW_LOOK_MS,
    );
    const send = `[...document.querySelectorAll("[aria-label^=Send]")]
      .findLast((button) => !button.closest("#main footer"))`;
    await this.page.pointAt(send, "whatsapp_file_refused", PREVIEW_LOOK_MS);
    this.mayBeSent = true;
    await this.page.press(send, "whatsapp_file_refused");
    await this.page.waitFor(`!(${send})`, "whatsapp_file_refused", PREVIEW_LOOK_MS);
  }
}

async function run(steps: PageTaskRun, task: PageTask): Promise<void> {
  await steps.open();
  if (task.kind === "react") await steps.react(task.messageId, task.emoji, task.isOn);
  if (task.kind === "answer") await steps.answer(task.messageId, task.text);
  if (task.kind === "file") await steps.sendFile(task.path);
}

/** Does something in a chat on the page of WhatsApp Web, and leaves no chat open there. */
export async function doOnWhatsAppPage(
  contents: Electron.WebContents,
  task: PageTask,
): Promise<PageAnswer> {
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
    await page.closeUntil(async () => !(await page.has(`document.querySelector("#main")`)));
    await page.write(SEARCH, "").catch(() => undefined);
    contents.delete();
  }
}
