import { toast } from "@ui-sdk/react/toast";
import { useCallback, useEffect, useRef } from "react";

import { useOpenedMessage } from "../lib/openedMessage.ts";
import { formatReceivedAt } from "../lib/pastTime.ts";
import { useMailMessage } from "../lib/useMailMessage.ts";
import { useSingleKeyShortcuts } from "../lib/useSingleKeyShortcuts.ts";
import type { InboxItem, MailThreadDetail } from "../lib/workspaceTypes.ts";
import { MailActionHeader } from "./MailActionHeader.tsx";
import { MailAttachmentsSection } from "./MailAttachmentsSection.tsx";
import { MailHtmlFrame } from "./MailHtmlFrame.tsx";
import { MailNotDownloadedNote } from "./MailNotDownloadedNote.tsx";
import { MailReplyBar, type MailReplyTarget } from "./MailReplyBar.tsx";
import { MailSenderDetailsPopover } from "./MailSenderDetailsPopover.tsx";
import { MailStagedReplies, type StagedReplyActions } from "./MailStagedReplies.tsx";
import { PriorMailMessages } from "./PriorMailMessages.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

interface MailDetailPaneProps {
  readonly item: InboxItem;
  readonly detail: MailThreadDetail | null;
  readonly openedMessageId: string | null;
  readonly pickCount: number;
  readonly onRetryLoad?: (() => void) | undefined;
  readonly shortcutsDisabled?: boolean | undefined;
  readonly isSettledOrSnoozed?: boolean | undefined;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox?: ((id: string) => void) | undefined;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onToggleFlag: (id: string) => void;
  readonly onForward: (id: string, itemId?: string) => void;
  readonly onOpenSnooze: () => void;
  readonly replyActions: StagedReplyActions;
  readonly onSendReply: (body: string, target: MailReplyTarget) => Promise<boolean>;
}

function MailBodyContent(props: {
  readonly item: InboxItem;
  readonly detailLoaded: boolean;
  readonly message: MailThreadDetail["messages"][number] | undefined;
  readonly onRetryLoad: (() => void) | undefined;
  readonly onFrameSettled: () => void;
}) {
  if (!props.detailLoaded && props.onRetryLoad !== undefined) {
    return (
      <p className="mt-6 text-[13.5px] text-ink-muted">
        This message could not be opened.{" "}
        <button
          type="button"
          onClick={props.onRetryLoad}
          className="cursor-pointer font-semibold text-ink hover:underline"
        >
          Try again
        </button>
      </p>
    );
  }
  if (!props.detailLoaded) {
    return (
      <div className="mt-6 max-w-[62ch] space-y-3" aria-busy="true" aria-label="Loading message">
        <div className="h-3.5 w-3/4 rounded bg-surface-selected opacity-70" />
        <div className="h-3.5 w-full rounded bg-surface-selected opacity-60" />
        <div className="h-3.5 w-5/6 rounded bg-surface-selected opacity-50" />
        <div className="h-3.5 w-2/3 rounded bg-surface-selected opacity-40" />
      </div>
    );
  }
  if (props.message?.bodyHtml !== undefined) {
    return <MailHtmlFrame html={props.message.bodyHtml} onSettled={props.onFrameSettled} />;
  }
  const paragraphs = props.message?.bodyParagraphs ?? [props.item.snippet];
  return (
    <div className="mt-6 max-w-[66ch] space-y-3.5 text-[15px] leading-[1.6] tracking-[-0.006em] text-ink">
      {paragraphs.map((paragraph, idx) => (
        <p
          key={`${props.item.id}-body-${String(idx)}`}
          className="[overflow-wrap:anywhere] break-words whitespace-pre-wrap"
        >
          {paragraph}
        </p>
      ))}
      {props.message?.isPartial === true && <MailNotDownloadedNote />}
    </div>
  );
}

interface FullMailMessageProps {
  readonly item: InboxItem;
  readonly detailLoaded: boolean;
  readonly accountAddress: string;
  readonly message: MailThreadDetail["messages"][number] | undefined;
  readonly scrollToOpened?: ((row: HTMLElement | null) => void) | undefined;
  readonly onRetryLoad: (() => void) | undefined;
}

function FullMailMessage(props: FullMailMessageProps) {
  const { item, detailLoaded, accountAddress, message, scrollToOpened } = props;
  const headerRef = useRef<HTMLDivElement>(null);
  const showOpened = useCallback(() => scrollToOpened?.(headerRef.current), [scrollToOpened]);
  const hasFrame = message?.bodyHtml !== undefined;
  useEffect(() => {
    if (!hasFrame) showOpened();
  }, [hasFrame, showOpened]);
  const senderName = message?.senderName ?? item.sender;
  const senderEmail = message?.senderEmail ?? item.senderEmail;
  const dateLabel = formatReceivedAt(message?.createdAt ?? item.arrivedAt);
  const toList = message?.toList ?? [accountAddress];

  return (
    <>
      <div
        ref={headerRef}
        className="flex items-center justify-between gap-3 pt-6 [h2+&]:scroll-mt-96"
      >
        <div className="flex min-w-0 items-center gap-3">
          <AvatarBadge
            initials={message?.initials ?? item.initials ?? "AK"}
            tint={message?.tint ?? item.tint ?? "a"}
            avatarUrl={message?.avatarUrl ?? item.avatarUrl}
            senderEmail={senderEmail}
            size="lg"
          />
          <div className="min-w-0">
            <MailSenderDetailsPopover
              fromName={senderName}
              fromEmail={senderEmail}
              toList={toList}
              ccList={message?.ccList}
              dateLabel={dateLabel}
              accountLabel={accountAddress}
              trigger={
                <span className="truncate text-[14.5px] font-semibold text-ink">{senderName}</span>
              }
            />
            <div>
              <MailSenderDetailsPopover
                fromName={senderName}
                fromEmail={senderEmail}
                toList={toList}
                ccList={message?.ccList}
                dateLabel={dateLabel}
                accountLabel={accountAddress}
                trigger={
                  <span className="truncate text-[12.5px] text-ink-muted">
                    {message?.recipientsSummary ?? `to ${item.account}`}
                  </span>
                }
              />
            </div>
          </div>
        </div>
        <span className="shrink-0 text-[12.5px] text-ink-muted tabular-nums">{dateLabel}</span>
      </div>
      <MailBodyContent
        item={item}
        detailLoaded={detailLoaded}
        message={message}
        onRetryLoad={props.onRetryLoad}
        onFrameSettled={showOpened}
      />
      {message !== undefined && (
        <MailAttachmentsSection itemId={message.id} attachments={message.attachments} />
      )}
    </>
  );
}

/** Shows a message in full, also once it is not the newest and its body is left out. */
function LoadedMailMessage(props: FullMailMessageProps) {
  const { message: loaded, hasFailed, retry } = useMailMessage(props.item.id, props.message, true);
  const isBodyMissing = props.message !== undefined && loaded === undefined;
  return (
    <FullMailMessage
      {...props}
      message={loaded ?? props.message}
      detailLoaded={props.detailLoaded && !isBodyMissing}
      onRetryLoad={hasFailed ? retry : props.onRetryLoad}
    />
  );
}

async function copyRef(ref: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(ref);
    toast(`Copied ${ref}`);
  } catch {
    toast(`Handle: ${ref}`);
  }
}

/** Lazy `.emlx`-backed email detail canvas with zero-flash loading, domain icons, and inline reply. */
export function MailDetailPane({
  item,
  detail,
  openedMessageId,
  pickCount,
  onRetryLoad,
  shortcutsDisabled = false,
  isSettledOrSnoozed = false,
  onSettle,
  onRestoreToInbox,
  onArchive,
  onDelete,
  onToggleFlag,
  onForward,
  onOpenSnooze,
  replyActions,
  onSendReply,
}: MailDetailPaneProps) {
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const detailLoaded = detail !== null && detail.inboxId === item.id;
  const messages = detailLoaded ? detail.messages : [];
  const { opened, folded, firstInFull, newerInFull, scrollToOpened } = useOpenedMessage(
    messages,
    openedMessageId,
    pickCount,
  );
  const messageToAnswerId = opened?.id ?? (detailLoaded ? detail.messageToAnswerId : undefined);
  const isOpenedKnown = opened !== undefined || [null, item.id].includes(openedMessageId);
  const handleForward = () => onForward(item.id, isOpenedKnown ? messageToAnswerId : undefined);
  const accountAddress = detailLoaded ? detail.accountAddress : item.account;
  const isFolderRow = item.id.startsWith("folder-row-");
  const fullMessageProps = { item, detailLoaded, accountAddress, onRetryLoad };

  const handleCopyRef = () => copyRef(detailLoaded ? detail.handle : `airdust:mail/${item.id}`);

  useSingleKeyShortcuts(!shortcutsDisabled, {
    r: () => composerRef.current?.focus(),
    f: handleForward,
    c: () => void handleCopyRef(),
  });

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <MailActionHeader
        item={item}
        isFolderRow={isFolderRow}
        isSettledOrSnoozed={isSettledOrSnoozed}
        onForward={handleForward}
        onMoveToFolder={() => onArchive(item.id)}
        onDelete={() => onDelete(item.id)}
        onCopyRef={() => void handleCopyRef()}
        onSettle={() => onSettle(item.id)}
        onRestoreToInbox={
          onRestoreToInbox !== undefined ? () => onRestoreToInbox(item.id) : undefined
        }
        onToggleFlag={() => onToggleFlag(item.id)}
        onOpenSnooze={onOpenSnooze}
      />

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[760px] px-10 pt-7 pb-8">
          <h2 className="text-[26px] leading-8 font-[650] tracking-[-0.025em] text-ink">
            {detailLoaded ? detail.subject : item.title}
          </h2>
          <PriorMailMessages
            inboxId={item.id}
            messages={folded}
            openedMessageId={opened?.id}
            pickCount={pickCount}
            messageToAnswerId={detail?.messageToAnswerId}
            scrollToOpened={scrollToOpened}
          />
          <LoadedMailMessage
            {...fullMessageProps}
            message={firstInFull}
            scrollToOpened={
              opened !== undefined && firstInFull === opened ? scrollToOpened : undefined
            }
          />
          {newerInFull.map((message) => (
            <LoadedMailMessage key={message.id} {...fullMessageProps} message={message} />
          ))}
          <MailStagedReplies
            inboxId={item.id}
            replies={detailLoaded ? detail.stagedReplies : []}
            {...replyActions}
          />
        </div>
      </div>

      <MailReplyBar
        key={`${item.id}:${openedMessageId ?? ""}`}
        inboxId={item.id}
        messages={messages}
        messageToAnswerId={messageToAnswerId}
        isOpenedGone={detailLoaded && !isOpenedKnown && !isFolderRow}
        accountAddress={accountAddress}
        allowSend={replyActions.allowSend}
        inputRef={composerRef}
        onEnableSend={replyActions.onEnableSend}
        onSendReply={onSendReply}
      />
    </main>
  );
}
