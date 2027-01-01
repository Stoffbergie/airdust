import { formatReceivedAt } from "../../../ui/behaviour/pastTime.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { MailEntry } from "./MailEntry.tsx";
import { MailLoadFailure } from "./MailLoadFailure.tsx";

/** Stands in for a conversation without its mails, with what the list knows of the newest. */
export function OpeningMail(props: {
  readonly item: InboxItem;
  readonly isLoading: boolean;
  readonly onRetry: (() => void) | undefined;
}) {
  const { item } = props;
  return (
    <MailEntry
      id={item.id}
      face={{
        initials: item.initials ?? "",
        tint: item.tint ?? "a",
        avatarUrl: item.avatarUrl,
        senderEmail: item.senderEmail,
      }}
      name={item.sender}
      when={formatReceivedAt(item.arrivedAt)}
      recipients={<div className="h-[22px]" />}
    >
      {props.onRetry === undefined ? (
        <p
          aria-busy={props.isLoading}
          aria-label={props.isLoading ? "Loading message" : undefined}
          className="text-[15px] leading-6 tracking-[-0.003em] text-ink"
        >
          {item.snippet}
        </p>
      ) : (
        <MailLoadFailure onRetry={props.onRetry} />
      )}
    </MailEntry>
  );
}
