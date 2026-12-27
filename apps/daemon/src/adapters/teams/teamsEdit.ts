// @effect-diagnostics globalDate:off
import type { MessageToEdit, WrittenText } from "@airdust/contracts";

import { escapeHtml } from "../../outbox/writtenHtml.ts";
import type { ChatMessageRef, OpenedChatMessage } from "../chatDriver.ts";
import { toEditableText } from "../chatEditableText.ts";
import { ChatEditRefusal, refuseLossyEdit } from "../chatEditRefusal.ts";
import { asRecord, asString } from "../jsonValue.ts";
import {
  fetchTeamsRows,
  requestTeams,
  type TeamsApiDeps,
  type TeamsAuthSession,
} from "./teamsApi.ts";
import { parseTeamsMessageCards } from "./teamsCards.ts";
import { splitKeptParts } from "./teamsKeptParts.ts";
import { outlineTeamsHtml } from "./teamsOutline.ts";
import {
  parseTeamsMessage,
  readMentionedPeople,
  readTeamsBlocks,
  readTeamsMessageId,
} from "./teamsParser.ts";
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
  const content = asString(raw["content"]);
  if (asString(raw["messagetype"]) !== "Text") return content;
  return escapeHtml(content).replaceAll("\n", "<br>");
}

function isSameMessage(raw: Record<string, unknown>, other: Record<string, unknown>): boolean {
  const [outline, otherOutline] = [raw, other].map((message) =>
    outlineTeamsHtml(readHtml(message), readMentionedPeople(message)),
  );
  return outline === otherOutline;
}

/** The own text of a message, without the messages it answers when those are kept as they are. */
function toMessageToEdit(raw: Record<string, unknown>, hasQuote: boolean): MessageToEdit {
  const blocks = readTeamsBlocks(raw);
  const ownStart = blocks.findIndex(({ kind }) => kind !== "quote");
  const answeredCount = ownStart === -1 ? blocks.length : ownStart;
  const quoteCount = hasQuote ? answeredCount : 0;
  return {
    written: toEditableText(blocks.slice(quoteCount)),
    answered: blocks.slice(0, quoteCount),
  };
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
  const text = toMessageToEdit(raw, kept.quote.length > 0);
  const unchanged = toEditedMessage(raw, kept, text.written);
  if (!isSameMessage(raw, { ...raw, ...unchanged })) throw refuseLossyEdit("Teams");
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
