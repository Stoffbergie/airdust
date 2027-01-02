import type { ChatButtonView, ChatReactionView, ChatTextSpan } from "@airdust/contracts";

import {
  decodeProtobufText,
  type ProtobufField,
  readNestedMessage,
  readProtobufFields,
} from "../../formats/protobufReader.ts";
import { listReactors } from "../chat/messages/chatMessage.ts";
import { toShownEmoji } from "../emoji/emojiLook.ts";
import type { WhatsAppPeople } from "./whatsappPeople.ts";

/** Field numbers of the details WhatsApp keeps with a message. It publishes no names for them. */
const QUOTED_ID = 5;
const QUOTED_SENDER = 6;
const MENTIONED = 8;
const QUOTED_MESSAGE = 19;
const REACTIONS = 7;
const RECEIPT = 2;
const FIRST_SIGN = 3;
const SEEN_AFTER = 5;
const TEMPLATE = 24;
const TEMPLATE_WORDS = [2, 6];
const TEMPLATE_BUTTON = 8;
const BUTTON_LABEL = 1;
const BUTTON_TARGET = 2;
const BUTTON_KINDS = new Map<number, ChatButtonView["kind"]>([
  [1, "reply"],
  [2, "link"],
  [3, "call"],
]);

/** Where the words of a quoted message are, and what it is called when it has none. */
const QUOTED_KINDS = [
  { path: [1], words: [], name: "" },
  { path: [6], words: [1], name: "" },
  { path: [3], words: [3], name: "Photo" },
  { path: [9], words: [7], name: "Video" },
  { path: [7], words: [8], name: "File" },
  { path: [8], words: [0], name: "Voice message" },
  { path: [26], words: [0], name: "Sticker" },
  { path: [4], words: [1], name: "Contact" },
  { path: [5], words: [3], name: "Location" },
  { path: [25], words: [0], name: "Message with buttons" },
  { path: [36], words: [0], name: "Message with a list" },
  { path: [42], words: [0], name: "Message with buttons" },
  { path: [45], words: [0], name: "Message with buttons" },
];

/** The message that a message answers. */
export interface WhatsAppQuote {
  readonly externalId: string;
  /** Empty for a message of the person themselves. */
  readonly senderJid: string;
  readonly text: string;
}

/** What a message has besides its text. */
interface WhatsAppDetails {
  readonly quote?: WhatsAppQuote | undefined;
  readonly mentionedJids: ReadonlyArray<string>;
}

function readFields(blob: Uint8Array | null): ReadonlyArray<ProtobufField> {
  const isOlderFormat = blob !== null && decodeProtobufText(blob.subarray(0, 6)) === "bplist";
  return blob === null || isOlderFormat ? [] : readProtobufFields(blob);
}

function readText(fields: ReadonlyArray<ProtobufField>, number: number): string {
  const found = fields.find(({ field }) => field === number);
  return found === undefined ? "" : decodeProtobufText(found.bytes);
}

function describeQuoted(message: Uint8Array): string {
  const kinds = new Set(readProtobufFields(message).map(({ field }) => field));
  const kind = QUOTED_KINDS.find(({ path: [first = 0] }) => kinds.has(first));
  const words = kind && decodeProtobufText(readNestedMessage(message, ...kind.path, ...kind.words));
  return words || kind?.name || "Message";
}

/** Reads which message is answered and who is mentioned. */
export function readWhatsAppDetails(metadata: Uint8Array | null): WhatsAppDetails {
  const fields = readFields(metadata);
  const externalId = readText(fields, QUOTED_ID);
  const quoted = fields.find(({ field }) => field === QUOTED_MESSAGE)?.bytes ?? new Uint8Array();
  return {
    quote:
      externalId === ""
        ? undefined
        : { externalId, senderJid: readText(fields, QUOTED_SENDER), text: describeQuoted(quoted) },
    mentionedJids: fields
      .filter(({ field }) => field === MENTIONED)
      .map(({ bytes }) => decodeProtobufText(bytes)),
  };
}

/** Reads the title and words of a message a business sent from a template. */
export function readTemplateText(metadata: Uint8Array | null): string {
  const lines = readFields(metadata)
    .filter(({ field }) => field === TEMPLATE)
    .flatMap(({ bytes }) =>
      TEMPLATE_WORDS.map((field) => decodeProtobufText(readNestedMessage(bytes, 1, field))),
    );
  return lines.filter(Boolean).join("\n");
}

function readButton({ field, bytes }: ProtobufField): ReadonlyArray<ChatButtonView> {
  const kind = BUTTON_KINDS.get(field);
  const details = readProtobufFields(bytes);
  const label = readText(details, BUTTON_LABEL);
  if (kind === undefined || label === "") return [];
  if (kind === "reply") return [{ kind, label }];
  const target = readText(details, BUTTON_TARGET);
  const canOpen = kind === "link" ? /^https?:\/\//i.test(target) : target !== "";
  return canOpen ? [{ kind, label, target }] : [];
}

/** Reads the buttons under a message a business sent from a template. */
export function readTemplateButtons(
  metadata: Uint8Array | null,
): ReadonlyArray<ChatButtonView> | undefined {
  const buttons = readFields(metadata)
    .filter(({ field }) => field === TEMPLATE)
    .flatMap(({ bytes }) => readProtobufFields(readNestedMessage(bytes, 1)))
    .filter(({ field }) => field === TEMPLATE_BUTTON)
    .flatMap(({ bytes }) => readProtobufFields(bytes).flatMap(readButton));
  return buttons.length === 0 ? undefined : buttons;
}

/** Reads the names behind the numbers that stand for people in the text. */
export function nameMentioned(
  jids: ReadonlyArray<string>,
  people: WhatsAppPeople,
): ReadonlyMap<string, ChatTextSpan> {
  return new Map(
    jids.map((jid) => {
      const personId = people.idOf(jid);
      const text = `@${people.nameOf(personId)}`;
      return [`@${jid.replace(/[:@].*$/, "")}`, { text, mention: true, personId }];
    }),
  );
}

/**
 * Reads when a message was seen: seconds after the first sign from the other side. WhatsApp leaves
 * that out for some messages.
 */
export function readSeenAtMs(receiptInfo: Uint8Array | null): number | undefined {
  const fields = readFields(receiptInfo);
  const firstSignS = fields.find(({ field }) => field === FIRST_SIGN)?.value ?? 0;
  const seenAfterS = fields
    .filter(({ field }) => field === RECEIPT)
    .flatMap(({ bytes }) => readProtobufFields(bytes))
    .find(({ field }) => field === SEEN_AFTER)?.value;
  if (firstSignS === 0 || seenAfterS === undefined) return undefined;
  return (firstSignS + seenAfterS) * 1000;
}

/** Reads who reacted, the person's own reaction included, and counts them for each emoji. */
export function readWhatsAppReactions(
  receiptInfo: Uint8Array | null,
  people: WhatsAppPeople,
  selfId: string,
): ReadonlyArray<ChatReactionView> {
  const reactions = readFields(receiptInfo).find(({ field }) => field === REACTIONS);
  const emojiByPerson = new Map<string, string>();
  for (const { field, bytes } of readProtobufFields(reactions?.bytes ?? new Uint8Array())) {
    const details = readProtobufFields(bytes);
    if (field === 1) {
      const sender = readText(details, 2);
      emojiByPerson.set(sender === "" ? selfId : people.idOf(sender), readText(details, 3));
    }
    if (field === 2) emojiByPerson.set(selfId, readText(details, 2));
  }
  const peopleByEmoji = Map.groupBy(emojiByPerson, ([, emoji]) => toShownEmoji(emoji) ?? emoji);
  peopleByEmoji.delete("");
  return [...peopleByEmoji].map(([emoji, entries]) => ({
    emoji,
    count: entries.length,
    meReacted: entries.some(([person]) => person === selfId),
    by: listReactors(
      entries.map(([person]) => person),
      selfId,
    ),
  }));
}
