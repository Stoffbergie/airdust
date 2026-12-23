import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef } from "react";

import type { MailThreadMessage } from "@airdust/contracts";
import { rowIdOfShownMessage } from "@airdust/shared/mailMessageId";

import { MailAttachmentsSection } from "./MailAttachmentsSection.tsx";
import { MailHtmlFrame } from "./MailHtmlFrame.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

function PriorMessageRow(props: {
  readonly message: MailThreadMessage;
  readonly isOpened: boolean;
}) {
  const { message, isOpened } = props;
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isOpened) rowRef.current?.scrollIntoView({ block: "start" });
  }, [isOpened]);
  return (
    <Collapsible
      ref={rowRef}
      defaultOpen={isOpened}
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

/** Whether a search result meant this message. */
function isMessageOpened(message: MailThreadMessage, openedMessageId: string | null): boolean {
  return rowIdOfShownMessage(message.id) === openedMessageId;
}

/** Earlier messages of a mail thread, folded except for the one opened from a search result. */
export function PriorMailMessages(props: {
  readonly messages: ReadonlyArray<MailThreadMessage>;
  readonly openedMessageId: string | null;
}) {
  return props.messages.map((message) => {
    const isOpened = isMessageOpened(message, props.openedMessageId);
    return (
      <PriorMessageRow
        key={`${message.id}:${String(isOpened)}`}
        message={message}
        isOpened={isOpened}
      />
    );
  });
}
