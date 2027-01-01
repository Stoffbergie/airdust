import { type RefObject, useRef } from "react";

import type { MailThreadMessage } from "@airdust/contracts";

import { formatReceivedAt } from "../../../ui/behaviour/pastTime.ts";
import { useNearView } from "../../../ui/behaviour/useNearView.ts";
import { MailAttachmentsSection } from "./MailAttachmentsSection.tsx";
import { MailEntry } from "./MailEntry.tsx";
import { MailHtmlFrame } from "./MailHtmlFrame.tsx";
import { MailLoadFailure } from "./MailLoadFailure.tsx";
import { MailMessageDetails } from "./MailMessageDetails.tsx";
import { MailNotDownloadedNote } from "./MailNotDownloadedNote.tsx";
import { MailOwnParagraphs } from "./MailOwnParagraphs.tsx";
import { MailParagraphs } from "./MailParagraphs.tsx";
import { useMailMessage } from "./useMailMessage.ts";

function MessageText(props: {
  readonly message: MailThreadMessage;
  readonly foldsHistory: boolean;
}) {
  const { message, foldsHistory } = props;
  if (message.bodyHtml !== undefined) {
    return (
      <>
        <MailHtmlFrame html={message.bodyHtml} foldsHistory={foldsHistory} />
        {message.isPartial && (
          <div className="mt-2.5">
            <MailNotDownloadedNote />
          </div>
        )}
      </>
    );
  }
  const isWaiting = message.isDeferred === true;
  const isPreview = isWaiting || message.isPartial;
  const Paragraphs = foldsHistory && !isPreview ? MailOwnParagraphs : MailParagraphs;
  return (
    <div className="space-y-2.5 text-[15px] leading-6 tracking-[-0.003em] text-pretty text-ink">
      <Paragraphs
        messageId={message.id}
        paragraphs={isWaiting ? [message.snippet] : message.bodyParagraphs}
        isPreview={isPreview}
      />
      {message.isPartial && <MailNotDownloadedNote />}
    </div>
  );
}

/** A mail of a conversation. Its text is read once it comes near, with its first line until then. */
export function MailMessage(props: {
  readonly inboxId: string;
  readonly message: MailThreadMessage;
  readonly accountId: string;
  readonly accountAddress: string;
  /** Whether there are earlier mails above it, which it can repeat. */
  readonly isFollowUp: boolean;
  readonly viewportRef: RefObject<HTMLElement | null>;
}) {
  const entryRef = useRef<HTMLElement>(null);
  const { isNear, wasNear } = useNearView(entryRef, props.viewportRef);
  const {
    message: loaded,
    hasFailed,
    retry,
  } = useMailMessage(props.inboxId, props.message, isNear);
  const message = loaded ?? props.message;
  return (
    <MailEntry
      id={message.id}
      entryRef={entryRef}
      face={message}
      name={message.isOwn ? "You" : message.senderName || message.senderEmail}
      when={formatReceivedAt(message.createdAt)}
      recipients={
        <MailMessageDetails
          message={message}
          accountId={props.accountId}
          accountAddress={props.accountAddress}
          isReady={wasNear}
        />
      }
    >
      {hasFailed ? (
        <MailLoadFailure onRetry={retry} />
      ) : (
        <MessageText
          message={message}
          foldsHistory={props.isFollowUp && message.isForward !== true}
        />
      )}
      <MailAttachmentsSection itemId={message.id} attachments={message.attachments} />
    </MailEntry>
  );
}
