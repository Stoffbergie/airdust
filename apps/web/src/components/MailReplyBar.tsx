import { type RefObject, useState } from "react";

import type { MailThreadMessage } from "@airdust/contracts";
import {
  findShownMessage,
  isSameShownMessage,
  rowIdOfShownMessage,
} from "@airdust/shared/mailMessageId";

import { type ReplyMode, useSavedReply } from "../lib/savedDrafts.ts";
import { useMailMessage } from "../lib/useMailMessage.ts";
import type { AttachedFileItem } from "../lib/workspaceTypes.ts";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { ActionButton } from "./ui/action-button.tsx";

/** Who a reply goes to, and the message it answers. */
export interface MailReplyTarget {
  readonly sendId?: string | undefined;
  readonly to?: string | undefined;
  readonly cc?: string | undefined;
  readonly replyToItemId?: string | undefined;
  readonly replyMode?: ReplyMode | undefined;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
}

function ReplyNotice(props: {
  readonly text: string;
  readonly actionLabel: string;
  readonly onAction: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--composer-divider)] bg-[var(--composer-strip)] px-3 py-1.5 text-[12px] text-ink-muted">
      <span>{props.text}</span>
      <ActionButton tone="ghost" size="sm" onClick={props.onAction}>
        {props.actionLabel}
      </ActionButton>
    </div>
  );
}

/**
 * Finds the message a reply was started on, also when Mail fills in its sender or Message-ID while
 * the reply is being written, which changes its id.
 */
function useAnsweredMessage(
  messages: ReadonlyArray<MailThreadMessage>,
  id: string | undefined,
): MailThreadMessage | undefined {
  const found = findShownMessage(messages, id ?? "");
  const [known, setKnown] = useState(found);
  if (found !== undefined && found !== known) setKnown(found);
  if (found !== undefined || known === undefined || !isSameShownMessage(known.id, id ?? "")) {
    return found;
  }
  return messages.find(
    (message) =>
      rowIdOfShownMessage(message.id) === rowIdOfShownMessage(known.id) &&
      message.createdAt === known.createdAt,
  );
}

/** The reply box of a mail thread, tied to the message the reply was started on. */
export function MailReplyBar(props: {
  readonly inboxId: string;
  readonly messages: ReadonlyArray<MailThreadMessage>;
  readonly messageToAnswerId: string | undefined;
  readonly accountAddress: string;
  readonly allowSend: boolean;
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  readonly onEnableSend: () => void;
  readonly onSendReply: (body: string, target: MailReplyTarget) => Promise<boolean>;
}) {
  const draftKey = `mail:${props.inboxId}`;
  const { answeredItemId, update } = useSavedReply(draftKey);
  const newest = props.messages.find((message) => message.id === props.messageToAnswerId);
  const answered = useAnsweredMessage(props.messages, answeredItemId ?? newest?.id);
  const opened = useMailMessage(props.inboxId, answered, true);
  return (
    <LockedComposerBar
      draftKey={draftKey}
      sendWithModifier
      acceptsFiles
      inputRef={props.inputRef}
      placeholder="Write a reply..."
      lockedAccount={props.accountAddress}
      allowSend={props.allowSend}
      showFormatting
      replyTargets={opened.message?.replyTargets}
      answeredItemId={answered?.id}
      sendBlocked={opened.message === undefined}
      notice={
        <>
          {answered === undefined && newest !== undefined && (
            <ReplyNotice
              text="The message you were answering is no longer here."
              actionLabel={`Reply to ${newest.senderName} instead`}
              onAction={() => update({ answeredItemId: newest.id })}
            />
          )}
          {opened.hasFailed && (
            <ReplyNotice
              text="The message you are answering could not be opened."
              actionLabel="Try again"
              onAction={opened.retry}
            />
          )}
        </>
      }
      onEnableSend={props.onEnableSend}
      onSend={(body, recipients, attachments, sendId) =>
        props.onSendReply(body, { ...recipients, attachments, sendId, replyToItemId: answered?.id })
      }
    />
  );
}
