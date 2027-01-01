// @effect-diagnostics globalDate:off
import type { ChatBodyBlock, ChatReactionView } from "@airdust/contracts";
import { isEveryoneMention } from "@airdust/shared/chat/everyoneMention";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { asRecord, asString } from "../../../formats/jsonValue.ts";
import { parseJsonSafe } from "../../../store/queryRows.ts";
import { chatBodyToText } from "../../chat/messages/chatBody.ts";
import {
  listReactors,
  type ParsedChatFile,
  type ParsedChatMessage,
  UNNAMED_PERSON,
} from "../../chat/messages/chatMessage.ts";
import { readAnsweredExternalId } from "../../chat/store/messages/quotedThreads.ts";
import type { OwnEmoji } from "../../emoji/store/storedOwnEmoji.ts";
import { SELF_PERSON, toPersonKey } from "../../people/store/personPictures.ts";
import {
  addTeamsVoiceCards,
  readCompanyEmoji,
  readTeamsFiles,
  readTeamsLinks,
  readTeamsMedia,
} from "../files/teamsMedia.ts";
import { parseTeamsMessageCards } from "./teamsCards.ts";
import { readCompanyEmojiKey } from "./teamsElements.ts";
import { parseTeamsHtml, type PicturesInText } from "./teamsHtml.ts";
import { teamsReactionKeyToEmoji } from "./teamsReactions.ts";

const SUPPORTED_TEAMS_MESSAGE_TYPES = new Set([
  "Text",
  "RichText/Html",
  "RichText/Media_Card",
  "RichText/Media_GenericFile",
]);

const SHARED_MENTION_TYPES = new Set(["channel", "team", "everyone"]);

function resolveTeamsParentId(
  raw: Record<string, unknown>,
  externalId: string,
): string | undefined {
  const rootId = asString(raw["rootMessageId"]);
  return rootId.length > 0 && rootId !== externalId ? rootId : undefined;
}

function asRecords(value: unknown): ReadonlyArray<Record<string, unknown>> {
  const list = typeof value === "string" ? parseJsonSafe<unknown>(value, []) : value;
  return Array.isArray(list) ? list.map(asRecord) : [];
}

function isPlainText(raw: Record<string, unknown>): boolean {
  return asString(raw["messagetype"]) === "Text";
}

function readFiles(
  raw: Record<string, unknown>,
  cardFiles: ReadonlyArray<ParsedChatFile>,
): ReadonlyArray<ParsedChatFile> {
  const properties = asRecord(raw["properties"]);
  const media = isPlainText(raw) ? [] : readTeamsMedia(asString(raw["content"]));
  return [...addTeamsVoiceCards(media, properties), ...cardFiles, ...readTeamsFiles(properties)];
}

/** Reads when the person and the others that are kept reacted. */
function readReactionTimes(
  users: ReadonlyArray<Record<string, unknown>>,
  { selfMri, by }: { readonly selfMri: string; readonly by: ReadonlyArray<string> },
): Record<string, number> {
  const kept = new Set([SELF_PERSON, ...by]);
  const times = users.map((user) => {
    const mri = asString(user["mri"]).toLowerCase();
    return [mri === selfMri ? SELF_PERSON : toPersonKey(mri), Number(user["time"])] as const;
  });
  return Object.fromEntries(times.filter(([id, atMs]) => atMs > 0 && kept.has(id)));
}

function readReactions(
  properties: Record<string, unknown>,
  selfMri: string,
): ReadonlyArray<ChatReactionView> {
  return asRecords(properties["emotions"])
    .map((emotion) => {
      const key = asString(emotion["key"]);
      const users = asRecords(emotion["users"]);
      const self = selfMri.toLowerCase();
      const mris = users.map((user) => asString(user["mri"]).toLowerCase());
      const by = listReactors(mris, self);
      return {
        emoji: teamsReactionKeyToEmoji(key),
        key,
        count: mris.length,
        meReacted: mris.includes(self),
        by,
        times: readReactionTimes(users, { selfMri: self, by }),
      };
    })
    .filter((reaction) => reaction.key.length > 0 && reaction.count > 0);
}

/** Lists the emoji of a company in the text and the reactions, or nothing without any. */
function listCompanyEmoji(
  raw: Record<string, unknown>,
  reactions: ReadonlyArray<ChatReactionView>,
): ReadonlyArray<OwnEmoji> | undefined {
  const written = isPlainText(raw) ? [] : readCompanyEmoji(asString(raw["content"]));
  const reacted = reactions.flatMap(({ key = "" }) => {
    const emoji = readCompanyEmojiKey(key);
    return emoji === undefined ? [] : [{ name: emoji.name, pictureUrl: key }];
  });
  const used = [...written, ...reacted];
  return used.length > 0 ? used : undefined;
}

function readMentionType(mention: Record<string, unknown>): string {
  return asString(mention["mentionType"]).toLowerCase();
}

/** Whether a mention points to another channel than the one its message is in. */
function isElsewhere(raw: Record<string, unknown>, mention: Record<string, unknown>): boolean {
  const place = asString(raw["conversationid"]) || asString(raw["conversationLink"]);
  const mri = asString(mention["mri"]);
  const isHere = place.includes(mri) || place.includes(encodeURIComponent(mri));
  return readMentionType(mention) === "channel" && place.length > 0 && !isHere;
}

/** Whether a message names all who are here. One that points to another channel does not. */
function isForEveryone(raw: Record<string, unknown>): boolean {
  return asRecords(asRecord(raw["properties"])["mentions"]).some(
    (mention) => SHARED_MENTION_TYPES.has(readMentionType(mention)) && !isElsewhere(raw, mention),
  );
}

function isMentioned(properties: Record<string, unknown>, selfMri: string): boolean {
  const wanted = selfMri.toLowerCase();
  return asRecords(properties["mentions"]).some(
    (mention) => asString(mention["mri"]).toLowerCase() === wanted,
  );
}

/** Finds who each mention in a message names, or that it is everyone, by the number it has there. */
export function readMentionedPeople(raw: Record<string, unknown>): ReadonlyMap<string, string> {
  const mentions = asRecords(asRecord(raw["properties"])["mentions"]).flatMap((mention) => {
    const mri = asString(mention["mri"]);
    const type = readMentionType(mention);
    const isEveryone = isEveryoneMention(type) && !isElsewhere(raw, mention);
    if (!isEveryone && !mri.startsWith("8:")) return [];
    return [[String(mention["itemid"]), isEveryone ? type : mri] as const];
  });
  return new Map(mentions);
}

/** Reads what a Teams message says: card content when present, otherwise HTML or plain text. */
export function readTeamsBlocks(raw: Record<string, unknown>): ReadonlyArray<ChatBodyBlock> {
  const content = asString(raw["content"]);
  if (isPlainText(raw)) {
    return content.length > 0 ? [{ kind: "text", spans: [{ text: content }] }] : [];
  }
  const people = readMentionedPeople(raw);
  return parseTeamsMessageCards(raw, people)?.blocks ?? parseTeamsHtml(content, people);
}

/** Reports whether a Teams message was deleted by its author. */
export function isDeletedTeamsMessage(raw: Record<string, unknown>): boolean {
  return Number(asRecord(raw["properties"])["deletetime"] ?? 0) > 0;
}

/** Reads the id Teams gives a message inside its conversation. */
export function readTeamsMessageId(raw: Record<string, unknown>): string {
  return asString(raw["id"] ?? raw["sequenceId"]);
}

/** Reads when a Teams message was sent. */
export function readTeamsMessageMs(raw: Record<string, unknown>): number {
  return Date.parse(asString(raw["originalarrivaltime"] ?? raw["composetime"])) || Date.now();
}

function readPicturesInText(html: string): PicturesInText {
  const pictures = new Map<string, Array<string>>();
  for (const { place, externalId } of readTeamsMedia(html)) {
    const address = place.url ?? place.webUrl ?? "";
    pictures.set(address, [...(pictures.get(address) ?? []), externalId]);
  }
  return pictures;
}

function readMessageBodyAndFiles(raw: Record<string, unknown>): {
  readonly blocks: ReadonlyArray<ChatBodyBlock>;
  readonly files: ReadonlyArray<ParsedChatFile>;
} {
  const content = asString(raw["content"]);
  if (isPlainText(raw)) {
    const blocks: ReadonlyArray<ChatBodyBlock> =
      content.length > 0 ? [{ kind: "text", spans: [{ text: content }] }] : [];
    return { blocks, files: readFiles(raw, []) };
  }
  const people = readMentionedPeople(raw);
  const pictures = readPicturesInText(content);
  const cards = parseTeamsMessageCards(raw, people, pictures);
  return {
    blocks: cards?.blocks ?? parseTeamsHtml(content, people, { pictures }),
    files: readFiles(raw, cards?.files ?? []),
  };
}

/** The words of a message for previews. A file that only answers another message has none. */
function readPreviewText(blocks: ParsedChatMessage["blocks"], hasFiles: boolean): string {
  const isOnlyAnswer = blocks.length === 1 && readAnsweredExternalId(blocks) !== undefined;
  return isOnlyAnswer && hasFiles ? "" : chatBodyToText(blocks);
}

/** Parses one Teams message payload, filtering out system/control events. */
export function parseTeamsMessage(
  raw: Record<string, unknown>,
  selfMri: string,
): ParsedChatMessage | undefined {
  if (!SUPPORTED_TEAMS_MESSAGE_TYPES.has(asString(raw["messagetype"]))) return undefined;
  if (isDeletedTeamsMessage(raw)) return undefined;
  const externalId = readTeamsMessageId(raw);
  const properties = asRecord(raw["properties"]);
  const { blocks, files } = readMessageBodyAndFiles(raw);
  if (externalId.length === 0 || (blocks.length === 0 && files.length === 0)) return undefined;
  const senderName = asString(raw["imdisplayname"]) || UNNAMED_PERSON;
  const from = asString(raw["from"]);
  const senderSubjectId = from || senderName.toLowerCase();
  const visual = buildSenderVisual(senderName);
  const reactions = readReactions(properties, selfMri);
  return {
    externalId,
    clientMessageId: asString(raw["clientmessageid"]) || undefined,
    parentExternalId: resolveTeamsParentId(raw, externalId),
    senderSubjectId,
    app: toPersonKey(from).startsWith("28:") ? "app" : undefined,
    senderName,
    senderInitials: visual.initials,
    senderTint: visual.tint,
    createdAtMs: readTeamsMessageMs(raw),
    editedAtMs: Number(properties["edittime"] ?? 0) || undefined,
    bodyText: readPreviewText(blocks, files.length > 0),
    blocks,
    isMention: isMentioned(properties, selfMri),
    isForEveryone: isForEveryone(raw),
    replyCount: 0,
    reactions,
    files,
    links: readTeamsLinks(properties),
    ownEmoji: listCompanyEmoji(raw, reactions),
  };
}
