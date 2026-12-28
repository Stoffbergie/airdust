// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";

import type { WrittenSpan, WrittenText } from "@airdust/contracts";
import { markWords } from "@airdust/shared/writtenText";

import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { readWhatsAppSession } from "./whatsappFolder.ts";
import { readPhoneDigits } from "./whatsappIds.ts";

const OPEN_TIMEOUT_MS = 20_000;
const LINE_MARKS = { text: "", item: "- ", quote: "> " } as const;

function toMarkedText(text: string, { italic, bold }: WrittenSpan): string {
  const marked = italic === true ? markWords(text, "_") : text;
  return bold === true ? markWords(marked, "*") : marked;
}

function splitAtLinks(spans: ReadonlyArray<WrittenSpan>): ReadonlyArray<Array<WrittenSpan>> {
  const parts: Array<Array<WrittenSpan>> = [];
  for (const span of spans) {
    const part = parts.at(-1);
    if (part !== undefined && part[0]?.href === span.href) part.push(span);
    else parts.push([span]);
  }
  return parts;
}

/**
 * Writes the address of a link once behind all its words, or alone when those are the address. No
 * sign may stand inside an address, because it would lead somewhere else.
 */
function toMarkedLine(spans: ReadonlyArray<WrittenSpan>): string {
  return splitAtLinks(spans)
    .map((part) => {
      const href = part[0]?.href;
      if (href !== undefined && part.map(({ text }) => text).join("") === href) return href;
      const marked = part.map((span) => toMarkedText(span.text, span)).join("");
      return href === undefined ? marked : `${marked} (${href})`;
    })
    .join("");
}

function toWhatsAppText(written: WrittenText): string {
  return written
    .map(({ kind, spans }) => `${LINE_MARKS[kind]}${toMarkedLine(spans)}`)
    .join("\n")
    .trim();
}

function openLink(link: string): Promise<void> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile("/usr/bin/open", [link], { timeout: OPEN_TIMEOUT_MS }, (error) => {
      if (error === null) resolve();
      else reject(new Error("WhatsApp could not be opened."));
    });
  });
}

/**
 * Opens WhatsApp with a text filled in, by the link WhatsApp offers for that. The person sends it
 * there. A link can only name a person by their number, so for a group they pick the chat first.
 * Returns the text as WhatsApp got it.
 */
export async function continueInWhatsApp(
  store: StoreDb,
  channelId: string,
  written: WrittenText,
): Promise<{ readonly text: string }> {
  const chat = sqlGet<{ readonly accountId: string; readonly personId: string | null }>(
    store.db,
    `SELECT c.account_id AS accountId, e.value_norm AS personId FROM containers c
     LEFT JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.id = ? AND c.source = 'whatsapp'`,
    channelId,
  );
  if (chat === undefined) throw new Error("This chat is not in WhatsApp");
  if (readWhatsAppSession()?.accountId !== chat.accountId) {
    throw new Error("WhatsApp is not signed in with the number this chat is from.");
  }
  const text = toWhatsAppText(written);
  const phone = readPhoneDigits(chat.personId ?? "");
  const query = [
    ...(phone === undefined ? [] : [`phone=${phone}`]),
    `text=${encodeURIComponent(text)}`,
  ];
  await openLink(`whatsapp://send?${query.join("&")}`);
  return { text };
}
