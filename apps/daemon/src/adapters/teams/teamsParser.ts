// @effect-diagnostics globalDate:off
import type { AvatarTint } from "@airdust/contracts";

/** Parsed Teams channel or direct message container. */
export interface ParsedTeamsConversation {
  readonly externalId: string;
  readonly kind: "channel" | "dm";
  readonly workspaceName: string;
  readonly name: string;
  readonly topic: string;
  readonly unreadCount: number;
  readonly memberCount: number;
  readonly peerName?: string | undefined;
  readonly peerEmail?: string | undefined;
  readonly lastMessageMs: number;
}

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
const SKIP_CONVERSATION_PREFIXES = [
  "48:notifications",
  "48:notes",
  "48:calllogs",
  "48:annotations",
  "48:mentions",
  "19:meeting_",
];

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

const HTML_ENTITIES: Readonly<Record<string, string>> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

function stripTeamsHtml(raw: string): string {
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

function isNoiseConversation(id: string, threadType: string): boolean {
  if (SKIP_CONVERSATION_PREFIXES.some((prefix) => id.startsWith(prefix))) return true;
  return threadType === "space" || threadType === "streamofnotifications" || threadType === "notes";
}

function resolveTeamsWorkspaceName(upn: string): string {
  const domain = upn.split("@")[1]?.split(".")[0];
  if (domain === undefined || domain.length === 0) return "Microsoft Teams";
  return `${domain.slice(0, 1).toUpperCase()}${domain.slice(1)}`;
}

const SUPPORTED_TEAMS_MESSAGE_TYPES = new Set([
  "Text",
  "RichText/Html",
  "RichText/Media_Card",
  "RichText/Media_GenericFile",
]);

function isDmConversation(id: string, threadType: string): boolean {
  if (threadType === "chat" || id.includes("@unq.gbl.spaces")) return true;
  return threadType.length === 0 && !id.includes("@thread.tacv2");
}

function resolveConversationNameAndTopic(
  threadProps: Record<string, unknown>,
  lastMsg: Record<string, unknown>,
  isDm: boolean,
): { readonly name: string; readonly topic: string; readonly memberCount: number } {
  const lastPreview = stripTeamsHtml(asString(lastMsg["content"])).slice(0, 140);
  const rawTopic = asString(threadProps["topic"]) || asString(threadProps["spaceThreadTopic"]);
  const fallback = isDm ? asString(lastMsg["imdisplayname"]) || "Direct message" : "General";
  const defaultMembers = isDm ? 2 : 0;
  return {
    name: rawTopic || fallback,
    topic: isDm ? lastPreview : rawTopic || lastPreview,
    memberCount: Number(threadProps["memberCount"] ?? defaultMembers) || 0,
  };
}

function parseSingleTeamsConversation(
  raw: unknown,
  workspaceName: string,
): ParsedTeamsConversation | undefined {
  const item = asRecord(raw);
  const id = asString(item["id"]);
  if (id.length === 0) return undefined;
  const threadProps = asRecord(item["threadProperties"]);
  const threadType = asString(threadProps["threadType"]).toLowerCase();
  if (isNoiseConversation(id, threadType)) return undefined;
  const lastMsg = asRecord(item["lastMessage"]);
  const lastMessageMs =
    Date.parse(asString(lastMsg["originalarrivaltime"] ?? lastMsg["composetime"])) || Date.now();
  const isDm = isDmConversation(id, threadType);
  const meta = resolveConversationNameAndTopic(threadProps, lastMsg, isDm);
  return {
    externalId: id,
    kind: isDm ? "dm" : "channel",
    workspaceName,
    name: meta.name,
    topic: meta.topic,
    unreadCount: 0,
    memberCount: meta.memberCount,
    peerName: isDm ? meta.name : undefined,
    lastMessageMs,
  };
}

/** Parses raw Teams Chat Service conversation items into Airdust channels and DMs. */
export function parseTeamsConversations(
  rawList: ReadonlyArray<unknown>,
  upn: string,
): ReadonlyArray<ParsedTeamsConversation> {
  const workspaceName = resolveTeamsWorkspaceName(upn);
  const results: Array<ParsedTeamsConversation> = [];
  for (const raw of rawList) {
    const parsed = parseSingleTeamsConversation(raw, workspaceName);
    if (parsed !== undefined) results.push(parsed);
  }
  results.sort((a, b) => b.lastMessageMs - a.lastMessageMs);
  return results;
}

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
