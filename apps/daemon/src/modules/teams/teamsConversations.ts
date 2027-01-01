// @effect-diagnostics globalDate:off
import { asRecord, asString } from "../../formats/jsonValue.ts";
import { parseJsonSafe } from "../../store/queryRows.ts";
import { chatBodyToText } from "../chat/messages/chatBody.ts";
import { nameChatWithSelf, UNNAMED_CHAT } from "../chat/store/list/unnamedChat.ts";
import { readTeamsBlocks } from "./messages/teamsParser.ts";

/** Parsed Teams channel, group chat, or direct message. `name` is absent when Teams sends none. */
export interface ParsedTeamsConversation {
  readonly externalId: string;
  readonly kind: "channel" | "dm";
  readonly isGroup: boolean;
  readonly workspaceName: string;
  readonly name?: string | undefined;
  readonly memberNames: ReadonlyArray<string>;
  /** Members Teams gives no name for. Absent when it does not list all members. */
  readonly unnamedMemberIds?: ReadonlyArray<string> | undefined;
  readonly peerMri?: string | undefined;
  readonly topic: string;
  readonly activityKey: string;
  readonly readUpToMs?: number | undefined;
  readonly lookedAtMs?: number | undefined;
  readonly isMuted?: boolean | undefined;
  readonly notifiesAll?: boolean | undefined;
  readonly memberCount: number;
  readonly lastMessageMs: number;
}

interface TeamsIdentity {
  readonly upn: string;
  readonly oid: string;
  readonly displayName: string;
}

const NOISE_THREAD_TYPES = new Set(["streamofnotifications", "notes"]);
const SELF_CHAT_ID = "48:notes";
const IGNORED_ID_PREFIXES = ["48:", "19:meeting_"];
const ONE_TO_ONE_THREAD_RE = /^19:([0-9a-f-]{36})_([0-9a-f-]{36})@unq\.gbl\.spaces$/i;
const MAX_LISTED_NAMES = 3;

/** Names a Teams tenant after the domain the person signs in with. */
export function resolveTeamsTenantName(upn: string): string {
  const domain = upn.split("@")[1]?.split(".")[0];
  if (domain === undefined || domain.length === 0) return "Microsoft Teams";
  return `${domain.slice(0, 1).toUpperCase()}${domain.slice(1)}`;
}

/** Whether an id is of a list that Teams keeps itself or of a chat in a meeting, never shown. */
export function isIgnoredTeamsId(id: string): boolean {
  return id !== SELF_CHAT_ID && IGNORED_ID_PREFIXES.some((prefix) => id.startsWith(prefix));
}

function isIgnoredThread(id: string, threadType: string): boolean {
  if (id === SELF_CHAT_ID) return false;
  return isIgnoredTeamsId(id) || NOISE_THREAD_TYPES.has(threadType);
}

function isChannelThread(id: string, threadType: string): boolean {
  return threadType === "space" || threadType === "topic" || id.includes("@thread.tacv2");
}

function collectTeamNames(rawList: ReadonlyArray<unknown>): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const raw of rawList) {
    const item = asRecord(raw);
    const props = asRecord(item["threadProperties"]);
    if (asString(props["threadType"]).toLowerCase() !== "space") continue;
    const name = asString(props["spaceThreadTopic"]) || asString(props["topic"]);
    if (name.length === 0) continue;
    names.set(asString(item["id"]), name);
    const groupId = asString(props["groupId"]);
    if (groupId.length > 0) names.set(groupId, name);
  }
  return names;
}

function resolveChannelName(threadProps: Record<string, unknown>, threadType: string): string {
  if (threadType === "space") return "General";
  return asString(threadProps["topicThreadTopic"]) || asString(threadProps["topic"]) || "General";
}

function resolveTeamName(
  externalId: string,
  threadProps: Record<string, unknown>,
  teamNames: ReadonlyMap<string, string>,
): string {
  return (
    asString(threadProps["spaceThreadTopic"]) ||
    teamNames.get(externalId) ||
    teamNames.get(asString(threadProps["spaceThreadId"])) ||
    teamNames.get(asString(threadProps["groupId"])) ||
    ""
  );
}

function findPeerMemberMri(
  rawMembers: ReadonlyArray<unknown>,
  peerOid: string,
): string | undefined {
  const suffix = `:${peerOid}`;
  for (const raw of rawMembers) {
    const id = asString(asRecord(raw)["id"]).toLowerCase();
    if (id.endsWith(suffix)) return id;
  }
  return undefined;
}

function isBotThreadProperties(threadProps: Record<string, unknown>): boolean {
  if (asString(threadProps["botId"]).length > 0) return true;
  if (asString(threadProps["productThreadType"]).toLowerCase() === "botchat") return true;
  const flag = threadProps["isOneOnOneBotChat"];
  return flag === true || asString(flag).toLowerCase() === "true";
}

function resolvePeerMri(args: {
  readonly externalId: string;
  readonly selfOid: string;
  readonly rawMembers: ReadonlyArray<unknown>;
  readonly lastMsg: Record<string, unknown>;
  readonly threadProps: Record<string, unknown>;
}): string | undefined {
  const { externalId, selfOid, rawMembers, lastMsg, threadProps } = args;
  if (externalId === SELF_CHAT_ID) return `8:orgid:${selfOid.toLowerCase()}`;
  const match = ONE_TO_ONE_THREAD_RE.exec(externalId);
  if (match === null) return undefined;
  const oids = [match[1], match[2]].filter((oid): oid is string => oid !== undefined);
  const peerOid = oids.find((oid) => oid.toLowerCase() !== selfOid.toLowerCase())?.toLowerCase();
  if (peerOid === undefined) return undefined;
  const fromMember = findPeerMemberMri(rawMembers, peerOid);
  if (fromMember !== undefined) return fromMember;
  const botMri = `28:${peerOid}`;
  const lastFrom = asString(lastMsg["from"]).toLowerCase();
  if (lastFrom === botMri || lastFrom.endsWith(`/${botMri}`)) return botMri;
  if (isBotThreadProperties(threadProps)) return botMri;
  return `8:orgid:${peerOid}`;
}

function readChatName(
  externalId: string,
  threadProps: Record<string, unknown>,
  identity: TeamsIdentity,
): string | undefined {
  if (externalId === SELF_CHAT_ID) return nameChatWithSelf(identity.displayName);
  return asString(threadProps["topic"]) || undefined;
}

function readPeerName(
  lastMessage: Record<string, unknown>,
  peerMri: string | undefined,
): ReadonlyArray<string> {
  const name = asString(lastMessage["imdisplayname"]);
  if (peerMri === undefined || name.length === 0) return [];
  return asString(lastMessage["from"]).toLowerCase().endsWith(peerMri) ? [name] : [];
}

function readOtherMembers(
  rawMembers: ReadonlyArray<unknown>,
  { selfOid, memberCount }: { readonly selfOid: string; readonly memberCount: number },
) {
  const names: Array<string> = [];
  const unnamedIds: Array<string> = [];
  for (const raw of rawMembers) {
    const member = asRecord(raw);
    const id = asString(member["id"]).toLowerCase();
    if (id.includes(selfOid.toLowerCase())) continue;
    const name = asString(member["displayName"]) || asString(member["friendlyName"]);
    if (name.length > 0) names.push(name);
    else unnamedIds.push(id);
  }
  const listsEveryone = rawMembers.length > 0 && rawMembers.length >= memberCount;
  return { names, unnamedIds: listsEveryone ? unnamedIds : undefined };
}

function isTeamsConversationMuted(props: Record<string, unknown>): boolean {
  const alerts = props["alerts"];
  if (alerts === false || (typeof alerts === "string" && alerts.toLowerCase() === "false")) {
    return true;
  }
  const muted = props["isMuted"] ?? props["muted"];
  return muted === true || (typeof muted === "string" && muted.toLowerCase() === "true");
}

/** Whether a channel is set to "All new messages", which Teams keeps as JSON in a text. */
function notifiesOfAllPosts(props: Record<string, unknown>): boolean {
  if (isTeamsConversationMuted(props)) return false;
  const settings = parseJsonSafe<unknown>(asString(props["channelNotificationSettings"]), {});
  return asRecord(settings)["allNewPosts"] === "On";
}

function readConversationProperties(properties: unknown) {
  const props = asRecord(properties);
  const horizon = asString(props["consumptionhorizon"]);
  const [readUpToMs, lookedAtMs] = horizon.split(";").map((ms) => Number(ms) || undefined);
  return {
    readUpToMs,
    lookedAtMs,
    isMuted: isTeamsConversationMuted(props),
    notifiesAll: notifiesOfAllPosts(props),
  };
}

/** The text of the last message of each conversation of a person, with the version it was read from. */
const lastPreviews = new Map<string, { readonly version: string; readonly preview: string }>();

/** Reading a message is slow, and most conversations end with the same one as the last time. */
function readLastPreview(chatKey: string, lastMsg: Record<string, unknown>): string {
  const id = asString(lastMsg["id"]);
  const editVersion = asString(lastMsg["version"]);
  const version = `${id}:${editVersion}`;
  const known = lastPreviews.get(chatKey);
  const isIdentified = id.length > 0 && editVersion.length > 0;
  if (isIdentified && known?.version === version) return known.preview;
  const preview = chatBodyToText(readTeamsBlocks(lastMsg)).slice(0, 140);
  lastPreviews.set(chatKey, { version, preview });
  return preview;
}

function parseSingleTeamsConversation(
  raw: unknown,
  identity: TeamsIdentity,
  teamNames: ReadonlyMap<string, string>,
): ParsedTeamsConversation | undefined {
  const item = asRecord(raw);
  const externalId = asString(item["id"]);
  const threadProps = asRecord(item["threadProperties"]);
  const threadType = asString(threadProps["threadType"]).toLowerCase();
  if (externalId.length === 0 || isIgnoredThread(externalId, threadType)) return undefined;
  const lastMsg = asRecord(item["lastMessage"]);
  const lastPreview = readLastPreview(`${identity.oid} ${externalId}`, lastMsg);
  const lastMessageMs =
    Date.parse(asString(lastMsg["originalarrivaltime"] ?? lastMsg["composetime"])) || 0;
  const tenantName = resolveTeamsTenantName(identity.upn);
  const members = Array.isArray(item["members"]) ? item["members"] : [];
  const memberCount = Number(threadProps["memberCount"]) || members.length;
  const shared = {
    externalId,
    lastMessageMs,
    activityKey: `${asString(lastMsg["id"])}:${asString(lastMsg["version"])}`,
    ...readConversationProperties(item["properties"]),
  };
  if (isChannelThread(externalId, threadType)) {
    const teamName = resolveTeamName(externalId, threadProps, teamNames);
    return {
      ...shared,
      kind: "channel",
      topic: "",
      isGroup: true,
      workspaceName: teamName.length > 0 ? `${tenantName} · ${teamName}` : tenantName,
      name: resolveChannelName(threadProps, threadType),
      memberNames: [],
      memberCount,
    };
  }
  const peerMri = resolvePeerMri({
    externalId,
    selfOid: identity.oid,
    rawMembers: members,
    lastMsg,
    threadProps,
  });
  const others = readOtherMembers(members, { selfOid: identity.oid, memberCount });
  return {
    ...shared,
    kind: "dm",
    topic: lastPreview,
    isGroup: peerMri === undefined,
    workspaceName: tenantName,
    name: readChatName(externalId, threadProps, identity),
    memberNames: others.names.length > 0 ? others.names : readPeerName(lastMsg, peerMri),
    unnamedMemberIds: others.unnamedIds,
    peerMri,
    memberCount: peerMri === undefined ? memberCount : 2,
  };
}

/** Parses raw Teams Chat Service conversation items into Airdust channels and DMs, newest first. */
export function parseTeamsConversations(
  rawList: ReadonlyArray<unknown>,
  identity: TeamsIdentity,
): ReadonlyArray<ParsedTeamsConversation> {
  const teamNames = collectTeamNames(rawList);
  const results: Array<ParsedTeamsConversation> = [];
  for (const raw of rawList) {
    const parsed = parseSingleTeamsConversation(raw, identity, teamNames);
    if (parsed !== undefined) results.push(parsed);
  }
  return results.sort((a, b) => b.lastMessageMs - a.lastMessageMs);
}

function joinNames(names: ReadonlyArray<string>): string {
  const listed = names.slice(0, MAX_LISTED_NAMES).join(", ");
  const hidden = names.length - MAX_LISTED_NAMES;
  return hidden > 0 ? `${listed} +${String(hidden)}` : listed;
}

/**
 * Names a conversation after its topic or the other people in it, never after the signed-in user.
 * `otherSenderNames` holds the people Teams gives no name for, as seen writing in the
 * conversation.
 */
export function resolveTeamsConversationName(
  conv: ParsedTeamsConversation,
  otherSenderNames: ReadonlyArray<string>,
): string {
  if (conv.name !== undefined) return conv.name;
  const names = [...new Set([...conv.memberNames, ...otherSenderNames])];
  const [firstName] = names;
  if (firstName === undefined) return conv.isGroup ? UNNAMED_CHAT.group : UNNAMED_CHAT.direct;
  return conv.isGroup ? joinNames(names) : firstName;
}
