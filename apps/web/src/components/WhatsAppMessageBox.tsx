// @effect-diagnostics globalDate:off
import { type RefObject, useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { CHAT_COLUMN } from "../lib/chatColumn.ts";
import { chatDraftKey } from "../lib/chatDelivery.ts";
import {
  hasWords,
  isSameDraftText,
  readDraftText,
  toDraftText,
  toSentText,
} from "../lib/draftText.ts";
import { readReply, type SavedReply, useSavedReply } from "../lib/savedDrafts.ts";
import { toastRpcError } from "../lib/workspaceActionHelpers.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { MessageComposer } from "./MessageComposer.tsx";
import { ActionButton } from "./ui/action-button.tsx";

/** WhatsApp opens a chat by a phone number, which a group and some people do not have. */
const HAS_PHONE_RE = /(?:^|:dm:)\d+@s\.whatsapp\.net$/;

const SIGNS_RE = /[*_~`>\s]/g;

function readWords(blocks: ChatEntry["blocks"]): string {
  const words = blocks.flatMap(({ spans }) => spans.map(({ text }) => text)).join("");
  return words.replace(SIGNS_RE, "");
}

/**
 * Whether this is the text that was taken to WhatsApp. Its signs became looks there, and it starts
 * with the message it answers when it was sent as a reply.
 */
function isContinued(
  { isSelf, createdAt, blocks }: ChatEntry,
  continued: SavedReply["continued"],
): boolean {
  if (!isSelf || continued === undefined || createdAt < continued.atMs) return false;
  const taken = continued.text.replace(SIGNS_RE, "");
  const isReply = blocks[0]?.kind === "quote" && readWords(blocks.slice(1)) === taken;
  return isReply || readWords(blocks) === taken;
}

/**
 * Where a message for a WhatsApp chat is written. WhatsApp opens with the text, and it is sent
 * there. The text stays here until it arrives in the chat, or for good when it was changed since.
 * WhatsApp notes times in whole seconds.
 */
export function WhatsAppMessageBox(props: {
  readonly channelId: string;
  /** What WhatsApp calls the person, which can tell their number when the chat does not. */
  readonly personId: string | undefined;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly accountId: string;
  readonly label: string;
  readonly boxRef: RefObject<HTMLDivElement | null>;
}) {
  const { channelId, personId = channelId, messages } = props;
  const draftKey = chatDraftKey(channelId);
  const saved = useSavedReply(draftKey);
  const [isOpening, setIsOpening] = useState(false);
  const isSent = messages.some((msg) => isContinued(msg, saved.continued));
  useEffect(() => {
    if (isSent) saved.update({ ...toDraftText([]), continued: undefined });
  });
  const written = readDraftText(saved, "plain");
  const canContinue = hasWords(written) && !isOpening;

  const continueInWhatsApp = async () => {
    if (!canContinue) return;
    setIsOpening(true);
    const atMs = saved.continued?.atMs ?? Math.floor(Date.now() / 1000) * 1000;
    try {
      const { text } = await callDaemonRpc<{ readonly text: string }>("chat.continueInWhatsApp", {
        channelId,
        ...toSentText(saved, "plain"),
      });
      if (isSameDraftText(readReply(draftKey), saved)) saved.update({ continued: { text, atMs } });
    } catch (err) {
      toastRpcError(err, "WhatsApp could not be opened.");
    }
    setIsOpening(false);
  };

  return (
    <div className={`airdust-message-box pt-2 pb-5 ${CHAT_COLUMN}`}>
      <MessageComposer
        boxRef={props.boxRef}
        messageKey={`${draftKey}:${String(isSent)}`}
        label={props.label}
        placeholder="Write a reply"
        written={written}
        onChange={(next) => saved.update({ ...toDraftText(next), continued: undefined })}
        accountId={props.accountId}
        sendKey="enter"
        allowSend
        canSend={canContinue}
        onSend={() => void continueInWhatsApp()}
        actions={
          <span className="ml-auto inline-flex items-center gap-3">
            {!HAS_PHONE_RE.test(personId) && (
              <span className="text-[13px] text-ink-muted">Pick the chat there</span>
            )}
            <ActionButton disabled={!canContinue} onClick={() => void continueInWhatsApp()}>
              Continue in WhatsApp
            </ActionButton>
          </span>
        }
      />
    </div>
  );
}
