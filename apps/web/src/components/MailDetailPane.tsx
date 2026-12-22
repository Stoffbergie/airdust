import { toast } from "@ui-sdk/react/toast";
import { useRef } from "react";

import { formatReceivedAt } from "../lib/pastTime.ts";
import { useSingleKeyShortcuts } from "../lib/useSingleKeyShortcuts.ts";
import type { InboxItem, MailThreadDetail } from "../lib/workspaceTypes.ts";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { MailActionHeader } from "./MailActionHeader.tsx";
import { MailAttachmentsSection } from "./MailAttachmentsSection.tsx";
import { MailHtmlFrame } from "./MailHtmlFrame.tsx";
import { MailNotDownloadedNote } from "./MailNotDownloadedNote.tsx";
import { MailSenderDetailsPopover } from "./MailSenderDetailsPopover.tsx";
import { MailStagedReplies } from "./MailStagedReplies.tsx";
import { PriorMailMessages } from "./PriorMailMessages.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

interface MailDetailPaneProps {
  readonly item: InboxItem;
  readonly detail: MailThreadDetail | null;
  readonly openedMessageId: string | null;
  readonly onRetryLoad?: (() => void) | undefined;
  readonly allowSend: boolean;
  readonly shortcutsDisabled?: boolean | undefined;
  readonly isSettledOrSnoozed?: boolean | undefined;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox?: ((id: string) => void) | undefined;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onToggleFlag: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onCancelOutbox: (outboxId: string, inboxId: string) => void;
  readonly onEnableSend: () => void;
  readonly onSendReply: (body: string, recipients?: string) => Promise<boolean>;
}

function deriveReplyRecipients(
  latest: MailThreadDetail["messages"][number] | undefined,
  fallbackSender: string,
  selfAccountAddress: string,
): Array<string> {
  if (latest === undefined) return [fallbackSender];
  const selfLower = selfAccountAddress.toLowerCase();
  const clean = (entry: string) => entry.split("<")[0]?.trim() || entry;
  const isSelfEntry = (entry: string) => entry.toLowerCase().includes(selfLower);
  const seen = new Set<string>([latest.senderName]);
  const out = [latest.senderName];
  for (const raw of [...latest.toList, ...latest.ccList]) {
    if (isSelfEntry(raw)) continue;
    const name = clean(raw);
    if (name.length > 0 && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

function MailBodyContent(props: {
  readonly item: InboxItem;
  readonly detailLoaded: boolean;
  readonly latest: MailThreadDetail["messages"][number] | undefined;
  readonly onRetryLoad: (() => void) | undefined;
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
  if (props.latest?.bodyHtml !== undefined) {
    return <MailHtmlFrame html={props.latest.bodyHtml} />;
  }
  const paragraphs = props.latest?.bodyParagraphs ?? [props.item.snippet];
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
      {props.latest?.isPartial === true && <MailNotDownloadedNote />}
    </div>
  );
}

function LatestMailMessage(props: {
  readonly item: InboxItem;
  readonly detailLoaded: boolean;
  readonly accountAddress: string;
  readonly latest: MailThreadDetail["messages"][number] | undefined;
  readonly onRetryLoad: (() => void) | undefined;
}) {
  const { item, detailLoaded, accountAddress, latest } = props;
  const senderName = latest?.senderName ?? item.sender;
  const senderEmail = latest?.senderEmail ?? item.senderEmail;
  const dateLabel = formatReceivedAt(latest?.createdAt ?? item.arrivedAt);
  const toList = latest?.toList ?? [accountAddress];

  return (
    <>
      <div className="mt-6 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <AvatarBadge
            initials={latest?.initials ?? item.initials ?? "AK"}
            tint={latest?.tint ?? item.tint ?? "a"}
            avatarUrl={latest?.avatarUrl ?? item.avatarUrl}
            senderEmail={senderEmail}
            size="lg"
          />
          <div className="min-w-0">
            <MailSenderDetailsPopover
              fromName={senderName}
              fromEmail={senderEmail}
              toList={toList}
              ccList={latest?.ccList}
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
                ccList={latest?.ccList}
                dateLabel={dateLabel}
                accountLabel={accountAddress}
                trigger={
                  <span className="truncate text-[12.5px] text-ink-muted">
                    {latest?.recipientsSummary ?? `to ${item.account}`}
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
        latest={latest}
        onRetryLoad={props.onRetryLoad}
      />
      {latest !== undefined && (
        <MailAttachmentsSection itemId={latest.id} attachments={latest.attachments} />
      )}
    </>
  );
}

/** Lazy `.emlx`-backed email detail canvas with zero-flash loading, domain icons, and inline reply. */
export function MailDetailPane({
  item,
  detail,
  openedMessageId,
  onRetryLoad,
  allowSend,
  shortcutsDisabled = false,
  isSettledOrSnoozed = false,
  onSettle,
  onRestoreToInbox,
  onArchive,
  onDelete,
  onToggleFlag,
  onOpenSnooze,
  onCancelOutbox,
  onEnableSend,
  onSendReply,
}: MailDetailPaneProps) {
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const detailLoaded = detail !== null && detail.inboxId === item.id;
  const messages = detailLoaded ? detail.messages : [];
  const latest = messages[messages.length - 1];
  const accountAddress = detailLoaded ? detail.accountAddress : item.account;
  const replyRecipients = deriveReplyRecipients(latest, item.sender, accountAddress);
  const isFolderRow = item.id.startsWith("folder-row-");

  const handleCopyRef = async () => {
    const ref = detailLoaded ? detail.handle : `airdust:mail/${item.id}`;
    try {
      await navigator.clipboard.writeText(ref);
      toast(`Copied ${ref}`);
    } catch {
      toast(`Handle: ${ref}`);
    }
  };

  useSingleKeyShortcuts(!shortcutsDisabled, {
    f: () => composerRef.current?.focus(),
    c: () => void handleCopyRef(),
  });

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <MailActionHeader
        item={item}
        isFolderRow={isFolderRow}
        isSettledOrSnoozed={isSettledOrSnoozed}
        onForward={() => composerRef.current?.focus()}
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
            messages={messages}
            openedMessageId={openedMessageId}
          />
          <LatestMailMessage
            item={item}
            detailLoaded={detailLoaded}
            accountAddress={accountAddress}
            latest={latest}
            onRetryLoad={onRetryLoad}
          />
          <MailStagedReplies
            inboxId={item.id}
            replies={detailLoaded ? detail.stagedReplies : []}
            onCancelOutbox={onCancelOutbox}
            onEnableSend={onEnableSend}
          />
        </div>
      </div>

      <LockedComposerBar
        key={item.id}
        inputRef={composerRef}
        placeholder="Write a reply..."
        lockedAccount={accountAddress}
        allowSend={allowSend}
        showFormatting
        replyRecipients={replyRecipients}
        onEnableSend={onEnableSend}
        onSend={onSendReply}
      />
    </main>
  );
}
