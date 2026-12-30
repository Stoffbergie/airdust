// @effect-diagnostics globalDate:off
import type { WrittenSpan, WrittenText } from "@airdust/contracts";

import type { ChatConversationRef, ChatMessageRef, OpenedChatMessage } from "../chatDriver.ts";
import { listEditableTexts } from "../chatEditableText.ts";
import { ChatEditRefusal, refuseLossyEdit } from "../chatEditRefusal.ts";
import { asExactString } from "../jsonValue.ts";
import { slackShortcodeToEmoji } from "./slackEmoji.ts";
import { readSlackFiles } from "./slackFiles.ts";
import {
  asRecord,
  asRecords,
  asString,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { parseSlackMessage, toSlackTs } from "./slackMessage.ts";
import { listOwnSlackEmoji, outlineSlackBlocks } from "./slackOutline.ts";
import { type SlackContent, toSlackContent } from "./slackWritten.ts";

/** Names a message in a Slack conversation. */
interface SlackMessageRef extends ChatMessageRef {
  readonly channel: ChatConversationRef;
}

const TYPED_EMOJI_RE = /(?<![\p{L}\p{N}_]):([a-z0-9_+'-]*[a-z+][a-z0-9_+'-]*):(?![\p{L}\p{N}_])/gu;

/** Reads one message, and nothing else of the conversation it is in. */
async function fetchRawMessage(
  session: SlackWorkspaceSession,
  { channel, externalId, rootExternalId = externalId }: SlackMessageRef,
  deps?: SlackApiDeps,
): Promise<Record<string, unknown>> {
  const data = await slackPostForWorkspace({
    method: "conversations.replies",
    session,
    params: {
      channel: channel.externalId,
      ts: rootExternalId,
      oldest: externalId,
      latest: externalId,
      inclusive: "true",
      limit: "2",
    },
    workspaceTeamId: channel.workspaceTeamId,
    deps,
  });
  const raw = asRecords(data["messages"]).find(({ ts }) => ts === externalId);
  if (raw === undefined) {
    throw new ChatEditRefusal({ message: "It is not in Slack any more." });
  }
  return raw;
}

/** Names the own emoji of the workspace, which a text only has as `:name:`. */
function nameOwnEmoji(written: WrittenText, ownEmoji: ReadonlyArray<string>): WrittenText {
  if (ownEmoji.length === 0) return written;
  const names = new RegExp(`(${ownEmoji.map((name) => name.replaceAll("+", "\\+")).join("|")})`);
  const nameIn = (span: WrittenSpan): ReadonlyArray<WrittenSpan> => {
    if (span.href !== undefined || span.mentionId !== undefined) return [span];
    const parts = span.text.split(names).filter((text) => text.length > 0);
    return parts.map((text) =>
      ownEmoji.includes(text) ? { ...span, text, emoji: text.slice(1, -1) } : { ...span, text },
    );
  };
  return written.map((line) => ({ ...line, spans: line.spans.flatMap(nameIn) }));
}

function hasBlocks(raw: Record<string, unknown>): boolean {
  return asRecords(raw["blocks"]).length > 0;
}

function listOwnEmoji(raw: Record<string, unknown>): ReadonlyArray<string> {
  if (hasBlocks(raw)) return listOwnSlackEmoji(raw["blocks"]);
  const typed = [...asString(raw["text"]).matchAll(TYPED_EMOJI_RE)];
  return typed.flatMap(([text, name = ""]) => (slackShortcodeToEmoji(name) === text ? [text] : []));
}

function isSameMessage(raw: Record<string, unknown>, { text, blocks }: SlackContent): boolean {
  if (!hasBlocks(raw)) return asExactString(raw["text"]).trimEnd() === text.trimEnd();
  return blocks !== undefined && outlineSlackBlocks(raw["blocks"]) === outlineSlackBlocks(blocks);
}

/**
 * Reads a message in Slack to edit it, as long as its unchanged text would come out the same. What
 * stands under it, such as link previews and messages passed on, is no part of that and stays.
 */
export async function openSlackMessage(
  session: SlackWorkspaceSession,
  message: SlackMessageRef,
  beforeAttempt: () => void,
  deps?: SlackApiDeps,
): Promise<OpenedChatMessage> {
  const { channel } = message;
  const { workspaceTeamId } = channel;
  const raw = await fetchRawMessage(session, message, deps);
  const body = { keepsEmptyLines: true };
  const { attachments, ...own } = raw;
  const parsed = await parseSlackMessage({ session, raw: own, workspaceTeamId, deps, body });
  const readings = listEditableTexts(parsed?.blocks ?? []);
  const likeliestFirst = hasBlocks(raw) ? readings : readings.toReversed();
  const written = likeliestFirst
    .map((text) => nameOwnEmoji(text, listOwnEmoji(raw)))
    .find((text) => isSameMessage(raw, toSlackContent(text)));
  const hasNoOwnWords = written?.length === 0 && asRecords(attachments).length > 0;
  if (written === undefined || hasNoOwnWords) throw refuseLossyEdit("Slack");
  const fileIds = readSlackFiles(raw).map(({ externalId }) => externalId);
  const send = async (edited: WrittenText) => {
    const { text, blocks } = toSlackContent(edited);
    const answer = await slackPostForWorkspace({
      method: "chat.update",
      session,
      params: {
        channel: channel.externalId,
        ts: message.externalId,
        text,
        ...(blocks !== undefined && { blocks: JSON.stringify(blocks) }),
        ...(fileIds.length > 0 && { file_ids: JSON.stringify(fileIds) }),
      },
      workspaceTeamId,
      deps,
      beforeAttempt,
    });
    const editedNow = { user: session.userId, ts: toSlackTs(Date.now()) };
    const changed = { ...raw, text, blocks, edited: editedNow, ...asRecord(answer["message"]) };
    return parseSlackMessage({ session, raw: changed, workspaceTeamId, deps });
  };
  return { text: { written, answeredCount: 0 }, send };
}
