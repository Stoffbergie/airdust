// @effect-diagnostics globalDate:off
import type { AvatarTint, ChatBodyBlock, ChatReactionView } from "@airdust/contracts";

import { parseJsonSafe } from "../../store/queryRows.ts";
import { chatBodyToText } from "../chatBody.ts";
import { type ParsedChatFile, type ParsedChatMessage, UNNAMED_PERSON } from "../chatMessage.ts";
import { asRecord, asString } from "../jsonValue.ts";
import { countTeamsImages, parseTeamsHtml } from "./teamsHtml.ts";
import { teamsReactionKeyToEmoji } from "./teamsReactions.ts";

const TINTS: ReadonlyArray<AvatarTint> = ["a", "b", "c", "d", "e"];

/** Picks a deterministic avatar tint and initials for a sender display name. */
export function buildSenderVisual(name: string): {
  readonly initials: string;
  readonly tint: AvatarTint;
} {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w, index) => w.length > 0 && (index === 0 || !w.startsWith("(")));
  const first = words[0]?.[0] ?? "?";
  const second = words.length > 1 ? (words[1]?.[0] ?? "") : (words[0]?.[1] ?? "");
  const initials = `${first}${second}`.toUpperCase() || "??";
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return { initials, tint: TINTS[hash % TINTS.length] ?? "a" };
}

const SUPPORTED_TEAMS_MESSAGE_TYPES = new Set([
  "Text",
  "RichText/Html",
  "RichText/Media_Card",
  "RichText/Media_GenericFile",
]);

const GROUP_MENTION_TYPES = new Set(["channel", "team", "everyone"]);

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

function readFiles(raw: Record<string, unknown>): ReadonlyArray<ParsedChatFile> {
  const properties = asRecord(raw["properties"]);
  const imageCount = isPlainText(raw) ? 0 : countTeamsImages(asString(raw["content"]));
  const images = Array.from({ length: imageCount }, (_, index) => ({
    externalId: `image-${String(index)}`,
    name: "Image",
    mimeType: "image/*",
    sizeBytes: 0,
  }));
  const files = asRecords(properties["files"]).map((file, index) => ({
    externalId: asString(file["id"]) || String(index),
    name: asString(file["fileName"]) || asString(file["title"]) || "File",
    mimeType: "application/octet-stream",
    sizeBytes: Number(file["size"] ?? 0) || 0,
  }));
  return [...images, ...files];
}

function readReactions(
  properties: Record<string, unknown>,
  selfMri: string,
): ReadonlyArray<ChatReactionView> {
  return asRecords(properties["emotions"])
    .map((emotion) => {
      const key = asString(emotion["key"]);
      const mris = asRecords(emotion["users"]).map((user) => asString(user["mri"]).toLowerCase());
      return {
        emoji: teamsReactionKeyToEmoji(key),
        key,
        count: mris.length,
        meReacted: mris.includes(selfMri.toLowerCase()),
      };
    })
    .filter((reaction) => reaction.key.length > 0 && reaction.count > 0);
}

function isMentioned(properties: Record<string, unknown>, selfMri: string): boolean {
  return asRecords(properties["mentions"]).some((mention) => {
    const mentionType = asString(mention["mentionType"]);
    const mri = asString(mention["mri"]).toLowerCase();
    return mri === selfMri.toLowerCase() || GROUP_MENTION_TYPES.has(mentionType);
  });
}

function readMentionedPeople(raw: Record<string, unknown>): ReadonlyMap<string, string> {
  const mentions = asRecords(asRecord(raw["properties"])["mentions"])
    .map((mention) => [String(mention["itemid"]), asString(mention["mri"])] as const)
    .filter(([, mri]) => mri.startsWith("8:"));
  return new Map(mentions);
}

/** Reads what a Teams message says, which is HTML unless it was sent as plain text. */
export function readTeamsBlocks(raw: Record<string, unknown>): ReadonlyArray<ChatBodyBlock> {
  const content = asString(raw["content"]);
  if (!isPlainText(raw)) return parseTeamsHtml(content, readMentionedPeople(raw));
  return content.length > 0 ? [{ kind: "text", spans: [{ text: content }] }] : [];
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

/** Parses one Teams message payload, filtering out system/control events. */
export function parseTeamsMessage(
  raw: Record<string, unknown>,
  selfMri: string,
): ParsedChatMessage | undefined {
  if (!SUPPORTED_TEAMS_MESSAGE_TYPES.has(asString(raw["messagetype"]))) return undefined;
  if (isDeletedTeamsMessage(raw)) return undefined;
  const externalId = readTeamsMessageId(raw);
  const properties = asRecord(raw["properties"]);
  const blocks = readTeamsBlocks(raw);
  const files = readFiles(raw);
  if (externalId.length === 0 || (blocks.length === 0 && files.length === 0)) return undefined;
  const senderName = asString(raw["imdisplayname"]) || UNNAMED_PERSON;
  const visual = buildSenderVisual(senderName);
  return {
    externalId,
    clientMessageId: asString(raw["clientmessageid"]) || undefined,
    parentExternalId: resolveTeamsParentId(raw, externalId),
    senderSubjectId: asString(raw["from"]) || senderName.toLowerCase(),
    senderName,
    senderInitials: visual.initials,
    senderTint: visual.tint,
    createdAtMs: readTeamsMessageMs(raw),
    editedAtMs: Number(properties["edittime"] ?? 0) || undefined,
    bodyText: chatBodyToText(blocks),
    blocks,
    isMention: isMentioned(properties, selfMri),
    replyCount: 0,
    reactions: readReactions(properties, selfMri),
    files,
  };
}
