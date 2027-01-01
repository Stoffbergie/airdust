import { useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { OpenOrCreateChatResult } from "@airdust/contracts";

import { describeFailure, type FailureNotice } from "../../../window/notices.ts";
import { sendTextTo, type StageChatMessageInput } from "../../../workspace/workspaceChatActions.ts";
import { chatDraftKey } from "../../chat/messages/chatDelivery.ts";
import { sendDraft } from "../drafts/draftActivity.ts";
import { removeSavedEmail, type SavedEmail } from "../drafts/savedDrafts.ts";
import { sendWrittenText } from "../editor/sendReply.ts";
import type { Everyone } from "../recipients/directory.ts";
import {
  type ChatWay,
  findChatWay,
  findGroupOf,
  type Recipient,
} from "../recipients/recipients.ts";

/** Who a chat message goes to, and in which account. */
export interface ChatPlace {
  readonly everyone: Everyone;
  readonly people: ReadonlyArray<Recipient>;
  readonly way: ChatWay;
}

/** Finds the chat these people have already in the account of the way. */
function findChatId({ everyone, people, way }: ChatPlace): string | undefined {
  const [first, ...others] = people;
  if (others.length === 0) return first && findChatWay(first, way.key)?.chatId;
  const group = findGroupOf(everyone.recipients, people, way.key);
  return group && findChatWay(group, way.key)?.chatId;
}

/** Whether these people have no chat yet. */
function beginsChat(place: ChatPlace): boolean {
  return findChatId(place) === undefined;
}

/** Whether a chat with these people still has to be made where others can see it. */
export function needsNewChat(place: ChatPlace): boolean {
  return place.way.source !== "whatsapp" && beginsChat(place);
}

/**
 * Names the chat for the daemon. It looks for a Teams group itself, as people may have left the one
 * that is known here.
 */
function toOpenRequest(place: ChatPlace): Record<string, unknown> {
  const { people, way } = place;
  const chatId = findChatId(place);
  const isTeamsGroup = people.length > 1 && way.source === "teams";
  if (chatId !== undefined && !isTeamsGroup) return { channelId: chatId };
  const personIds = people.flatMap((person) => findChatWay(person, way.key)?.personId ?? []);
  return { accountId: way.key, personIds };
}

/** Sends a new message in a chat, which is made first when there is none, and opens that chat. */
export function useSendChat(options: {
  /** Whether the app has the chat already, without which it cannot be opened. */
  readonly isKnownChat: (chatId: string) => boolean;
  readonly onRefreshSnapshot: () => Promise<void>;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onSent: (chatId: string) => void;
}) {
  const [error, setError] = useState<FailureNotice>();
  const isShownRef = useRef(true);
  useEffect(() => {
    isShownRef.current = true;
    return () => {
      isShownRef.current = false;
    };
  }, []);
  const send = (draft: SavedEmail, place: ChatPlace) => {
    setError(undefined);
    void sendDraft(draft.id, async () => {
      try {
        const request = toOpenRequest(place);
        const { channelId } = await callDaemonRpc<OpenOrCreateChatResult>(
          "chat.openOrCreate",
          request,
        );
        if (!options.isKnownChat(channelId)) {
          await options.onRefreshSnapshot().catch(() => undefined);
        }
        const { body: text, written, attachments } = draft;
        const message = { id: undefined, text, written, attachments, keepSeparate: true };
        const onSend = sendTextTo({ channelId }, options.onSendChatMessage);
        void sendWrittenText(chatDraftKey(channelId), message, onSend);
        removeSavedEmail(draft.id);
        if (isShownRef.current) options.onSent(channelId);
      } catch (err) {
        setError(describeFailure(err, "Could not open that chat."));
      }
    });
  };
  return { error, clearError: () => setError(undefined), send };
}
