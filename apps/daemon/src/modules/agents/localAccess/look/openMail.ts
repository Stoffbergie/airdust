import { withoutHistory } from "@airdust/shared/mail/mailHistory";
import { findShownMessage } from "@airdust/shared/mail/mailMessageId";

import { withoutPadding } from "../../scoped/scopedPages.ts";
import {
  type Entry,
  type Reader,
  readEntryBody,
  readEntryList,
  readEntryText,
  readEntryTexts,
  withNotes,
} from "./entryLines.ts";
import { type OpenedConversation, writeFiles } from "./openChat.ts";
import { joinParts, quote, writeTime } from "./plainLines.ts";
import { writeTextPart } from "./textPart.ts";

type Mail = Entry & { readonly id: string };

const hasId = (mail: Entry): mail is Mail => typeof mail["id"] === "string";

/** Reads all that a mail says, with the earlier mails it repeats. */
export function readWholeMail(id: string, { scoped }: Reader): string {
  const request = { id, offset: undefined, limit: undefined, isFull: true };
  const [mail] = readEntryList(scoped.read(request) ?? {}, "messages");
  return withoutPadding(readEntryBody(mail ?? {}, "text"));
}

function writeWhole(mail: Mail, subject: string, reader: Reader): string {
  const text = readWholeMail(mail.id, reader);
  const from = `${writeTime(readEntryText(mail, "at"), reader.now)} ${readEntryText(mail, "from")}`;
  const cc = readEntryTexts(mail, "cc").join(", ");
  const line = withNotes(`${from} to ${readEntryTexts(mail, "to").join(", ")}`, [
    cc === "" ? "" : `cc ${cc}`,
    writeFiles(mail, reader),
    mail["notFullyDownloaded"] === true ? "not fully downloaded" : "",
  ]);
  const usualEnd = withoutHistory(text, subject).length;
  const part = writeTextPart(text, reader.scoped.shortenId("mail", mail.id), { usualEnd });
  const links = readEntryTexts(mail, "links").map((link) => `  ${link}`);
  const moreLinks = Number(mail["moreLinks"] ?? 0);
  return joinParts(
    [
      `${line}:`,
      `  ${part}`,
      links.length === 0 ? "" : `Links:\n${links.join("\n")}`,
      moreLinks === 0 ? "" : `[${String(moreLinks)} more links]`,
    ],
    "\n",
  );
}

/** Writes one mail of a conversation, the newest or the one asked for, and a line for each other. */
export function writeMail(mail: Entry, opened: OpenedConversation, reader: Reader): string {
  const { shortId, messageId } = opened;
  const mails = readEntryList(mail, "messages").filter(hasId);
  const shown = findShownMessage(mails, messageId) ?? mails.at(-1);
  if (shown === undefined) return "No more mails here.";
  const others = mails.filter((one) => one !== shown).toReversed();
  const lines = others.map((one) => {
    const id = reader.scoped.shortenId("mail", one.id);
    const time = writeTime(readEntryText(one, "at"), reader.now);
    const from = readEntryText(one, "from").replace(/\s*<[^>]*>$/, "");
    return `${id} ${time} ${from}: ${quote(readEntryBody(one, "text"))}`;
  });
  const goOn = (key: string, one: Mail | undefined, mark: string) => {
    const amount = Number(mail[key] ?? 0);
    if (amount === 0 || one === undefined) return "";
    const next = `${shortId}@${reader.scoped.shortenId("mail", one.id)}${mark}`;
    return `[${String(amount)} ${mark === "" ? "earlier" : "later"}: open "${next}"]`;
  };
  return joinParts(
    [
      writeWhole(shown, readEntryText(mail, "title"), reader),
      goOn("laterMessagesLeftOut", mails.at(-1), "+"),
      lines.length === 0 ? "" : `Others in this conversation:\n${lines.join("\n")}`,
      goOn("earlierMessagesLeftOut", mails[0], ""),
    ],
    "\n",
  );
}
