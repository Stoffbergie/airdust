import { type RefObject, useMemo } from "react";

import type { MailThreadDetail, MailThreadMessage } from "@airdust/contracts";

import { useConversationScroll } from "../lib/useConversationScroll.ts";
import type { InboxItem } from "../lib/workspaceTypes.ts";
import { MailMessage } from "./MailMessage.tsx";
import { MailStagedReplies, type StagedReplyActions } from "./MailStagedReplies.tsx";
import { OpeningMail } from "./OpeningMail.tsx";

const NO_REPLIES: MailThreadDetail["stagedReplies"] = [];

/** Everyone's mails and the replies on their way, oldest first, opened at the newest. */
export function MailConversation(props: {
  readonly item: InboxItem;
  readonly detail: MailThreadDetail | undefined;
  readonly subject: string;
  readonly subjectRef: RefObject<HTMLHeadingElement | null>;
  readonly opened: MailThreadMessage | undefined;
  /** Changes with every pick from a list, so that picking the same mail shows it again. */
  readonly pick: string;
  readonly replyActions: StagedReplyActions;
  readonly onRetryLoad: (() => void) | undefined;
}) {
  const { item, detail } = props;
  const messages = detail?.messages ?? [];
  const replies = detail?.stagedReplies ?? NO_REPLIES;
  const ownEntries = useMemo(
    () =>
      replies.map(({ id, outboxState, sendsAt }) => ({
        id,
        isLeaving: outboxState === "pending_undo",
        isCountingDown: outboxState === "pending_undo" && sendsAt !== undefined,
      })),
    [replies],
  );
  const { viewportRef, contentRef, onScroll } = useConversationScroll({
    pick: props.pick,
    pickedId: props.opened?.id,
    lastMessageId: messages.at(-1)?.id,
    ownEntries,
  });
  return (
    <div ref={viewportRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
      <div ref={contentRef} className="flex flex-col gap-7 px-6 pt-3 pb-8">
        <h2
          ref={props.subjectRef}
          className="airdust-mail-subject -mb-1 text-[24px] leading-8 font-semibold tracking-[-0.015em] text-balance [overflow-wrap:anywhere] text-ink"
        >
          {props.subject}
        </h2>
        {messages.length === 0 && (
          <OpeningMail item={item} isLoading={detail === undefined} onRetry={props.onRetryLoad} />
        )}
        {messages.map((message) => (
          <MailMessage
            key={message.id}
            inboxId={item.id}
            message={message}
            accountAddress={detail?.accountAddress ?? item.account}
            viewportRef={viewportRef}
          />
        ))}
        <MailStagedReplies
          inboxId={item.id}
          threadSubject={props.subject}
          replies={replies}
          actions={props.replyActions}
          viewportRef={viewportRef}
        />
      </div>
    </div>
  );
}
