import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { MailThreadMessage } from "@airdust/contracts";

import { useMailMessage } from "../lib/useMailMessage.ts";
import { MailAttachmentsSection } from "./MailAttachmentsSection.tsx";
import { MailHtmlFrame } from "./MailHtmlFrame.tsx";
import { MailNotDownloadedNote } from "./MailNotDownloadedNote.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

function PriorMessageBody({ message }: { readonly message: MailThreadMessage }) {
  return (
    <>
      {message.bodyHtml !== undefined ? (
        <MailHtmlFrame html={message.bodyHtml} />
      ) : (
        message.bodyParagraphs.map((para, idx) => (
          <p
            key={`${message.id}-p-${String(idx)}`}
            className="[overflow-wrap:anywhere] break-words whitespace-pre-wrap"
          >
            {para}
          </p>
        ))
      )}
      {message.isPartial && <MailNotDownloadedNote />}
      <MailAttachmentsSection itemId={message.id} attachments={message.attachments} />
    </>
  );
}

function PriorMessageRow(props: {
  readonly inboxId: string;
  readonly message: MailThreadMessage;
  readonly defaultOpen: boolean;
  readonly isOpened: boolean;
  readonly scrollToOpened: (row: HTMLElement | null) => void;
}) {
  const { inboxId, message, defaultOpen, isOpened, scrollToOpened } = props;
  const rowRef = useRef<HTMLDivElement>(null);
  const [chosenOpen, setChosenOpen] = useState<boolean>();
  if (defaultOpen && chosenOpen === undefined) setChosenOpen(true);
  const isOpen = chosenOpen ?? defaultOpen;
  const opened = useMailMessage(inboxId, message, isOpen);
  const isLoaded = opened.message !== undefined || opened.hasFailed;
  useEffect(() => {
    if (isOpened && isLoaded) scrollToOpened(rowRef.current);
  }, [isOpened, isLoaded, scrollToOpened]);
  return (
    <Collapsible
      ref={rowRef}
      open={isOpen}
      onOpenChange={setChosenOpen}
      className="-mx-2 mt-3 border-b border-hairline px-2"
    >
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
            senderEmail={message.senderEmail}
            size="sm"
          />
          <span className="shrink-0 font-medium text-ink-secondary">
            {message.senderName || message.senderEmail}
          </span>
          <span className="truncate text-ink-muted">{message.snippet}</span>
        </span>
        <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{message.time}</span>
      </CollapsibleTrigger>
      <CollapsiblePanel className="space-y-2 border-t border-hairline bg-surface-subtle px-4 py-3 text-[13.5px] leading-6 text-ink-secondary">
        {opened.message !== undefined && <PriorMessageBody message={opened.message} />}
        {opened.hasFailed && (
          <p className="text-ink-muted">
            This message could not be opened.{" "}
            <button
              type="button"
              onClick={opened.retry}
              className="cursor-pointer font-semibold text-ink hover:underline"
            >
              Try again
            </button>
          </p>
        )}
      </CollapsiblePanel>
    </Collapsible>
  );
}

/**
 * The earlier messages of a conversation, each folded to a line until it is opened. The one opened
 * from a search result starts open at every pick, and so does the one to answer, so my own later
 * answer never hides what I came to read.
 */
export function PriorMailMessages(props: {
  readonly inboxId: string;
  readonly messages: ReadonlyArray<MailThreadMessage>;
  readonly openedMessageId: string | undefined;
  readonly pickCount: number;
  readonly messageToAnswerId: string | undefined;
  readonly scrollToOpened: (row: HTMLElement | null) => void;
}) {
  return props.messages.map((message) => {
    const isOpened = message.id === props.openedMessageId;
    const pick = isOpened ? String(props.pickCount) : "";
    return (
      <PriorMessageRow
        key={`${message.id}:${pick}`}
        inboxId={props.inboxId}
        message={message}
        defaultOpen={isOpened || message.id === props.messageToAnswerId}
        isOpened={isOpened}
        scrollToOpened={props.scrollToOpened}
      />
    );
  });
}
