// @effect-diagnostics globalDate:off
import type { MessageToEdit, WrittenText } from "@airdust/contracts";

import { escapeHtml } from "../../outbox/writtenHtml.ts";
import type { ChatMessageRef, OpenedChatMessage } from "../chatDriver.ts";
import { listEditableTexts } from "../chatEditableText.ts";
import { ChatEditRefusal, refuseLossyEdit } from "../chatEditRefusal.ts";
import { asExactString, asRecord, asString } from "../jsonValue.ts";
import {
  fetchTeamsRows,
  requestTeams,
  type TeamsApiDeps,
  type TeamsAuthSession,
} from "./teamsApi.ts";
import { parseTeamsMessageCards } from "./teamsCards.ts";
import { parseTeamsHtml } from "./teamsHtml.ts";
import { splitKeptParts } from "./teamsKeptParts.ts";
import { outlineTeamsHtml } from "./teamsOutline.ts";
import { parseTeamsMessage, readMentionedPeople, readTeamsMessageId } from "./teamsParser.ts";
import { toTeamsContent } from "./teamsWritten.ts";

/** Names a message in a Teams conversation. */
interface TeamsMessageRef extends ChatMessageRef {
  readonly conversationId: string;
}

const MAX_PAGES = 5;
const EDITABLE_TYPES = new Set(["Text", "RichText/Html"]);

/**
 * Says where a message is changed or deleted. Teams sends a reply to the address of its thread, but
 * changes one at the address of the channel.
 */
export function teamsMessageUrl(
  session: TeamsAuthSession,
  { conversationId, externalId }: TeamsMessageRef,
): string {
  return `${session.chatService}/v1/users/ME/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(externalId)}`;
}

async function fetchRawMessage(
  session: TeamsAuthSession,
  { conversationId, externalId, rootExternalId }: TeamsMessageRef,
  deps?: TeamsApiDeps,
): Promise<Record<string, unknown>> {
  const placeId =
    rootExternalId === undefined ? conversationId : `${conversationId};messageid=${rootExternalId}`;
  let url: string | undefined;
  for (let count = 0; count < MAX_PAGES && url !== ""; count += 1) {
    const page = await fetchTeamsRows(session, placeId, deps, url);
    const raw = page.rows.find((row) => readTeamsMessageId(row) === externalId);
    if (raw !== undefined) return raw;
    url = page.olderUrl;
  }
  throw new ChatEditRefusal({ message: "It is too old to change here." });
}

function toEditedMessage(
  raw: Record<string, unknown>,
  { quote, media }: ReturnType<typeof splitKeptParts>,
  written: WrittenText,
) {
  const { content, mentions } = toTeamsContent(written);
  return {
    content: `${quote}${content}${media}`,
    messagetype: "RichText/Html",
    properties: {
      ...asRecord(raw["properties"]),
      mentions: JSON.stringify(mentions),
      edittime: Date.now(),
    },
  };
}

function readHtml(raw: Record<string, unknown>): string {
  const content = asExactString(raw["content"]);
  if (asString(raw["messagetype"]) !== "Text") return content;
  return escapeHtml(content).replaceAll(" ", "&nbsp;").replaceAll("\n", "<br>");
}

function isSameMessage(raw: Record<string, unknown>, other: Record<string, unknown>): boolean {
  const [outline, otherOutline] = [raw, other].map((message) =>
    outlineTeamsHtml(readHtml(message), readMentionedPeople(message)),
  );
  return outline === otherOutline;
}

/** Reads the text of a message to edit, or nothing when it would not come out the same. */
function toMessageToEdit(
  raw: Record<string, unknown>,
  kept: ReturnType<typeof splitKeptParts>,
): MessageToEdit | undefined {
  const people = readMentionedPeople(raw);
  const texts = listEditableTexts(parseTeamsHtml(kept.own, people, { keepsEmptyLines: true }));
  const written = texts.find((text) =>
    isSameMessage(raw, { ...raw, ...toEditedMessage(raw, kept, text) }),
  );
  return written && { written, answeredCount: parseTeamsHtml(kept.quote, people).length };
}

function toRequestBody(
  raw: Record<string, unknown>,
  { conversationId, externalId, rootExternalId }: TeamsMessageRef,
  edited: ReturnType<typeof toEditedMessage>,
) {
  const thread = rootExternalId === undefined ? {} : { replyChainId: rootExternalId };
  return {
    id: externalId,
    type: "Message",
    conversationid: conversationId,
    contenttype: "Text",
    composetime: raw["composetime"],
    originalarrivaltime: raw["originalarrivaltime"],
    version: new Date().toISOString(),
    imdisplayname: raw["imdisplayname"],
    clientmessageid: raw["clientmessageid"],
    amsreferences: raw["amsreferences"],
    ...edited,
    properties: { ...edited.properties, ...thread },
  };
}

/** Reads a message in Teams to edit it, as long as its unchanged text would come out the same. */
export async function openTeamsMessage(
  session: TeamsAuthSession,
  message: TeamsMessageRef,
  beforeAttempt: () => void,
  deps?: TeamsApiDeps,
): Promise<OpenedChatMessage> {
  const raw = await fetchRawMessage(session, message, deps);
  const hasCards = parseTeamsMessageCards(raw, new Map()) !== undefined;
  if (!EDITABLE_TYPES.has(asString(raw["messagetype"])) || hasCards) throw refuseLossyEdit("Teams");
  const kept = splitKeptParts(readHtml(raw));
  const text = toMessageToEdit(raw, kept);
  if (text === undefined) throw refuseLossyEdit("Teams");
  const send = async (written: WrittenText) => {
    const edited = toEditedMessage(raw, kept, written);
    const body = toRequestBody(raw, message, edited);
    const url = teamsMessageUrl(session, message);
    await requestTeams(
      session,
      { operation: "edit", method: "PUT", url, body, beforeAttempt },
      deps,
    );
    return parseTeamsMessage({ ...raw, ...edited }, session.selfMri);
  };
  return { text, send };
}
