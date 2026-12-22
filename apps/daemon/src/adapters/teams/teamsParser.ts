// @effect-diagnostics globalDate:off
import type { AvatarTint } from "@airdust/contracts";

import { asRecord, asString } from "../jsonValue.ts";

/** Parsed Teams chat message safe for local storage and FTS5 indexing. */
export interface ParsedTeamsMessage {
  readonly externalId: string;
  readonly parentExternalId?: string | undefined;
  readonly senderSubjectId: string;
  readonly senderName: string;
  readonly senderEmail: string;
  readonly senderInitials: string;
  readonly senderTint: AvatarTint;
  readonly createdAtMs: number;
  readonly bodyText: string;
  readonly isMention: boolean;
}

const TINTS: ReadonlyArray<AvatarTint> = ["a", "b", "c", "d", "e"];
const HTML_ENTITIES: Readonly<Record<string, string>> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

/** Converts Teams message HTML to readable plain text. */
export function stripTeamsHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39);/gi, (m) => HTML_ENTITIES[m.toLowerCase()] ?? m)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Picks a deterministic avatar tint and initials for a sender display name. */
export function buildSenderVisual(name: string): {
  readonly initials: string;
  readonly tint: AvatarTint;
} {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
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

function resolveTeamsParentId(
  raw: Record<string, unknown>,
  externalId: string,
): string | undefined {
  const rootId = asString(raw["rootMessageId"]);
  return rootId.length > 0 && rootId !== externalId ? rootId : undefined;
}

/** Parses one Teams message payload, filtering out system/control events. */
export function parseTeamsMessage(
  raw: Record<string, unknown>,
  selfMri: string,
): ParsedTeamsMessage | undefined {
  if (!SUPPORTED_TEAMS_MESSAGE_TYPES.has(asString(raw["messagetype"]))) return undefined;
  const externalId = asString(raw["id"] ?? raw["sequenceId"]);
  const bodyText = stripTeamsHtml(asString(raw["content"]));
  if (externalId.length === 0 || bodyText.length === 0) return undefined;
  const senderName = asString(raw["imdisplayname"]) || "Teams user";
  const visual = buildSenderVisual(senderName);
  const createdAtMs =
    Date.parse(asString(raw["originalarrivaltime"] ?? raw["composetime"])) || Date.now();
  const mentionsRaw = asString(asRecord(raw["properties"])["mentions"]);
  return {
    externalId,
    parentExternalId: resolveTeamsParentId(raw, externalId),
    senderSubjectId: asString(raw["from"]) || senderName.toLowerCase(),
    senderName,
    senderEmail: "",
    senderInitials: visual.initials,
    senderTint: visual.tint,
    createdAtMs,
    bodyText,
    isMention: selfMri.length > 0 && mentionsRaw.toLowerCase().includes(selfMri.toLowerCase()),
  };
}
