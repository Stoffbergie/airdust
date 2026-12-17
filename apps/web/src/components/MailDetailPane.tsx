import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { toast } from "@ui-sdk/react/toast";
import { ChevronRight } from "lucide-react";
import { useRef } from "react";

import type { MailThreadMessage } from "@airdust/contracts";

import type { InboxItem, MailThreadDetail } from "../lib/workspaceTypes.ts";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { MailActionHeader } from "./MailActionHeader.tsx";
import { MailAttachmentsSection } from "./MailAttachmentsSection.tsx";
import { MailHtmlFrame } from "./MailHtmlFrame.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

interface MailDetailPaneProps {
  readonly item: InboxItem;
  readonly detail: MailThreadDetail | null;
  readonly allowSend: boolean;
  readonly isSettledOrSnoozed?: boolean | undefined;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox?: ((id: string) => void) | undefined;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onToggleFlag: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onSendReply: (body: string, recipients?: string) => Promise<boolean>;
}

function PriorMessageRow({ message }: { readonly message: MailThreadMessage }) {
  return (
    <Collapsible className="-mx-2 mt-3 border-b border-hairline px-2">
      <CollapsibleTrigger className="group flex w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left text-[13px] text-ink-secondary hover:text-ink">
        <span className="inline-flex min-w-0 items-center gap-2">
          <ChevronRight
            size={14}
            aria-hidden="true"
            className="shrink-0 transition-transform duration-150 group-data-[open]:rotate-90"
          />
          <AvatarBadge
            initials={message.initials}
            tint={message.tint}
            avatarUrl={message.avatarUrl}
            size="sm"
          />
          <span className="shrink-0 font-medium text-ink-secondary">
            {message.isSelf ? "You" : message.senderName}
          </span>
          <span className="truncate text-ink-muted">{message.snippet}</span>
        </span>
        <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{message.time}</span>
      </CollapsibleTrigger>
      <CollapsiblePanel className="space-y-2 border-t border-hairline bg-surface-subtle px-4 py-3 text-[13.5px] leading-6 text-ink-secondary">
        {message.bodyHtml !== undefined ? (
          <MailHtmlFrame html={message.bodyHtml} />
        ) : (
          message.bodyParagraphs.map((para, idx) => (
            <p
              key={`${message.id}-p-${String(idx)}`}
              className="[overflow-wrap:anywhere] break-words"
            >
              {para}
            </p>
          ))
        )}
        <MailAttachmentsSection itemId={message.id} attachments={message.attachments} />
      </CollapsiblePanel>
    </Collapsible>
  );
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

function StagedRepliesSection({
  replies,
}: {
  readonly replies: MailThreadDetail["stagedReplies"];
}) {
  return (
    <>
      {replies.map((reply) => (
        <div key={reply.id} className="mt-6 border-t border-hairline pt-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <AvatarBadge initials="YO" tint="e" size="sm" />
              <span className="text-[13.5px] font-semibold text-ink">{reply.author}</span>
              <span className="text-[12px] text-ink-muted">
                {reply.recipients !== undefined
                  ? `to ${reply.recipients} · via ${reply.account}`
                  : `via ${reply.account}`}
              </span>
            </div>
            <span className="rounded-[5px] bg-surface-selected px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
              {reply.time}
            </span>
          </div>
          <p className="mt-2.5 text-[14.5px] leading-[1.6] text-ink">{reply.body}</p>
        </div>
      ))}
    </>
  );
}

function LatestMailMessage(props: {
  readonly item: InboxItem;
  readonly latest: MailThreadDetail["messages"][number] | undefined;
}) {
  const { item, latest } = props;
  const senderName = latest?.senderName ?? item.sender;
  const paragraphs = latest?.bodyParagraphs ?? [item.snippet];
  return (
    <>
      <div className="mt-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <AvatarBadge
            initials={latest?.initials ?? item.initials ?? "AK"}
            tint={latest?.tint ?? item.tint ?? "a"}
            avatarUrl={latest?.avatarUrl ?? item.avatarUrl}
            size="lg"
          />
          <div>
            <div className="text-[14.5px] font-semibold text-ink">{senderName}</div>
            <div className="text-[12.5px] text-ink-muted">
              {latest?.recipientsSummary ?? `to ${item.account}`}
            </div>
          </div>
        </div>
        <span className="text-[12.5px] text-ink-muted tabular-nums">
          {item.group}, {latest?.time ?? item.time}
        </span>
      </div>

      {latest?.bodyHtml !== undefined ? (
        <MailHtmlFrame html={latest.bodyHtml} />
      ) : (
        <div className="mt-6 max-w-[66ch] space-y-3.5 text-[15px] leading-[1.6] tracking-[-0.006em] text-ink">
          {paragraphs.map((paragraph, idx) => (
            <p
              key={`${item.id}-body-${String(idx)}`}
              className="[overflow-wrap:anywhere] break-words whitespace-pre-wrap"
            >
              {paragraph}
            </p>
          ))}
        </div>
      )}
      {latest !== undefined && (
        <MailAttachmentsSection itemId={latest.id} attachments={latest.attachments} />
      )}
    </>
  );
}

/** Lazy `.emlx`-backed email detail canvas with sanitized HTML rendering and inline reply. */
export function MailDetailPane({
  item,
  detail,
  allowSend,
  isSettledOrSnoozed,
  onSettle,
  onRestoreToInbox,
  onArchive,
  onDelete,
  onToggleFlag,
  onOpenSnooze,
  onSendReply,
}: MailDetailPaneProps) {
  const composerRef = useRef<HTMLInputElement>(null);
  const messages = detail?.messages ?? [];
  const priorMessages = messages.slice(0, -1);
  const latest = messages[messages.length - 1];
  const accountAddress = detail?.accountAddress ?? item.account;
  const replyRecipients = deriveReplyRecipients(latest, item.sender, accountAddress);

  const handleCopyRef = async () => {
    const ref = detail?.handle ?? `airdust:mail/${item.id}`;
    try {
      await navigator.clipboard.writeText(ref);
      toast(`Copied ${ref}`);
    } catch {
      toast(`Handle: ${ref}`);
    }
  };

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <MailActionHeader
        item={item}
        isFolderRow={item.id.startsWith("folder-row-")}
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
            {detail?.subject ?? item.title}
          </h2>
          {priorMessages.map((msg) => (
            <PriorMessageRow key={msg.id} message={msg} />
          ))}
          <LatestMailMessage item={item} latest={latest} />
          <StagedRepliesSection replies={detail?.stagedReplies ?? []} />
        </div>
      </div>

      <LockedComposerBar
        key={item.id}
        inputRef={composerRef}
        placeholder="Write a reply..."
        lockedAccount={accountAddress}
        allowSend={allowSend}
        replyRecipients={replyRecipients}
        onSend={onSendReply}
      />
    </main>
  );
}
