import type { ReactNode, RefObject } from "react";

import type { MailThreadMessage } from "@airdust/contracts";
import { isSameShownMessage } from "@airdust/shared/mail/mailMessageId";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import type {
  AttachedFileItem,
  ContactSuggestionView,
  InboxItem,
} from "../../../workspace/workspaceTypes.ts";
import { useIsSending } from "../../writing/drafts/draftActivity.ts";
import type { DraftText } from "../../writing/drafts/draftText.ts";
import { isStarted, type ReplyMode, useSavedReply } from "../../writing/drafts/savedDrafts.ts";
import { LockedComposerBar } from "../../writing/editor/LockedComposerBar.tsx";
import { useFollowedMessage } from "../message/openedMessage.ts";
import { useMailMessage } from "../message/useMailMessage.ts";
import { MailSendOnlyNote } from "./MailSendOnlyNote.tsx";
import { chooseSignature, isSignatureKnown, useMailSignature } from "./mailSignature.ts";
import { MailSignature } from "./MailSignature.tsx";
import { useIsReplyUnread } from "./useIsReplyUnread.ts";

/** Who a reply goes to, and the message it answers. */
export interface MailReplyTarget {
  readonly sendId?: string | undefined;
  readonly to?: string | undefined;
  readonly cc?: string | undefined;
  readonly bcc?: string | undefined;
  readonly subject?: string | undefined;
  readonly replyToItemId?: string | undefined;
  readonly replyMode?: ReplyMode | undefined;
  readonly withSignature?: boolean | undefined;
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
 * The reply box of a mail thread, tied to the message the reply was started on. When the message
 * opened from search has left the thread it answers nobody until asked to.
 */
export function MailReplyBar(props: {
  readonly item: Pick<InboxItem, "id" | "accountId" | "senderEmail">;
  /** Names the box, when it is not the one of the thread. */
  readonly draftKey?: string | undefined;
  readonly column?: string | undefined;
  /** Shown on top of the box. */
  readonly heading?: ReactNode;
  readonly messages: ReadonlyArray<MailThreadMessage>;
  readonly messageToAnswerId: string | undefined;
  readonly isOpenedGone: boolean;
  readonly accountAddress: string;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly allowSend: boolean;
  readonly inputRef?: RefObject<HTMLDivElement | null> | undefined;
  readonly onEnableSend: () => void;
  /** Asks for the box under a mail that a machine sent. Left out where it always shows. */
  readonly onAskForBox?: (() => void) | undefined;
  readonly onSendReply: (text: DraftText, target: MailReplyTarget) => Promise<boolean>;
  readonly onSendStarted?: ((sending: Promise<boolean>) => void) | undefined;
}) {
  const draftKey = props.draftKey ?? `mail:${props.item.id}`;
  const { update, ...reply } = useSavedReply(draftKey);
  const { answeredItemId, withSignature } = reply;
  const isSending = useIsSending(draftKey);
  const signature = useMailSignature(props.item.accountId);
  const newest = props.messages.find((message) => message.id === props.messageToAnswerId);
  const unstartedId = props.isOpenedGone ? undefined : newest?.id;
  const answered = useFollowedMessage(props.messages, answeredItemId ?? unstartedId);
  const opened = useMailMessage(props.item.id, answered, true);
  const { senderEmail } = answered ?? props.item;
  const isUnread = useIsReplyUnread(reply, opened.message, senderEmail);
  if (isUnread && !opened.hasFailed && props.onAskForBox !== undefined) {
    return <MailSendOnlyNote onReply={props.onAskForBox} />;
  }
  return (
    <LockedComposerBar
      draftKey={draftKey}
      column={props.column}
      inputRef={props.inputRef}
      label="Write a reply"
      accountId={props.item.accountId}
      lockedAccount={props.accountAddress}
      contacts={props.contacts}
      allowSend={props.allowSend}
      replyTargets={opened.message?.replyTargets}
      answeredItemId={answered?.id}
      canFollowNewest={
        answered !== undefined && newest !== undefined && isSameShownMessage(answered.id, newest.id)
      }
      sendBlocked={opened.message === undefined || !isSignatureKnown(signature, withSignature)}
      notice={
        <>
          {props.heading}
          {answered === undefined && newest !== undefined && (
            <ReplyNotice
              text="The message you were answering is no longer here."
              actionLabel={`Reply to ${newest.senderName} instead`}
              onAction={() =>
                update({ answeredItemId: newest.id, replyMode: "single", people: undefined })
              }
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
      signature={
        isStarted(reply) && (
          <fieldset disabled={isSending} className="max-h-[160px] min-w-0 overflow-y-auto">
            <MailSignature
              signature={signature}
              withSignature={withSignature}
              onChange={(next) => update({ withSignature: next })}
            />
          </fieldset>
        )
      }
      onEnableSend={props.onEnableSend}
      onSendStarted={props.onSendStarted}
      onSend={(text, options) =>
        props.onSendReply(text, {
          ...options?.recipients,
          attachments: options?.attachments,
          sendId: options?.sendId,
          replyToItemId: answered?.id,
          withSignature: chooseSignature(signature, withSignature),
        })
      }
    />
  );
}
