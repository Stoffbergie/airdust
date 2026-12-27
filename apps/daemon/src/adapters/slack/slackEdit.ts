// @effect-diagnostics globalDate:off
import type { WrittenSpan, WrittenText } from "@airdust/contracts";

import type { ChatConversationRef, ChatMessageRef, OpenedChatMessage } from "../chatDriver.ts";
import { toEditableText } from "../chatEditableText.ts";
import { ChatEditRefusal, refuseLossyEdit } from "../chatEditRefusal.ts";
import {
  asRecord,
  asString,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { parseSlackMessage, toSlackTs } from "./slackMessage.ts";
import { listOwnSlackEmoji, outlineSlackBlocks } from "./slackOutline.ts";
import { type SlackContent, toSlackContent } from "./slackWritten.ts";

function readRecords(value: unknown): ReadonlyArray<Record<string, unknown>> {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

/** Reads one message, and nothing else of the conversation it is in. */
async function fetchRawMessage(
  session: SlackWorkspaceSession,
  channel: ChatConversationRef,
  { externalId, rootExternalId = externalId }: ChatMessageRef,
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
  const raw = readRecords(data["messages"]).find(({ ts }) => ts === externalId);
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

function isSameMessage(raw: Record<string, unknown>, { text, blocks }: SlackContent): boolean {
  const hasBlocks = readRecords(raw["blocks"]).length > 0;
  if (!hasBlocks || blocks === undefined) return asString(raw["text"]) === text.trim();
  return outlineSlackBlocks(raw["blocks"]) === outlineSlackBlocks(blocks);
}

/**
 * Reads a message in Slack to edit it, as long as its unchanged text would come out the same. Link
 * previews stay as well.
 */
export async function openSlackMessage(
  session: SlackWorkspaceSession,
  channel: ChatConversationRef,
  message: ChatMessageRef,
  deps?: SlackApiDeps,
): Promise<OpenedChatMessage> {
  const { workspaceTeamId } = channel;
  const raw = await fetchRawMessage(session, channel, message, deps);
  const parsed = await parseSlackMessage({ session, raw, workspaceTeamId, deps });
  const written = nameOwnEmoji(
    toEditableText(parsed?.blocks ?? []),
    listOwnSlackEmoji(raw["blocks"]),
  );
  if (!isSameMessage(raw, toSlackContent(written))) throw refuseLossyEdit("Slack");
  const fileIds = readRecords(raw["files"]).map(({ id }) => asString(id));
  const send = async (edited: WrittenText) => {
    const { text, blocks } = toSlackContent(edited);
    await slackPostForWorkspace({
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
    });
    const editedNow = { user: session.userId, ts: toSlackTs(Date.now()) };
    const changed = { ...raw, text, blocks, edited: editedNow };
    return parseSlackMessage({ session, raw: changed, workspaceTeamId, deps });
  };
  return { text: { written, answered: [] }, send };
}
