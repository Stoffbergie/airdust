import { CHAT_TEXT_EDGE } from "../lib/chatColumn.ts";
import { formatReplyCount } from "../lib/chatReplyLabel.ts";
import type { ChatLoading } from "../lib/useChatLoader.ts";
import { ChatDividerLine } from "./ChatDividerLine.tsx";
import { ChatLoadFailure } from "./ChatLoadFailure.tsx";

/** What stands above the replies of a thread: how many there are, and why some are missing. */
export function ChatRepliesStart(props: {
  readonly total: number;
  readonly day: string | undefined;
  readonly missingNote: string | undefined;
  /** True for a note that only shows when loading takes long. */
  readonly isLate: boolean;
  readonly loading: ChatLoading;
}) {
  const { total, missingNote, loading } = props;
  const hasFailed = loading.hasThreadFailed;
  return (
    <>
      {total > 0 && <ChatDividerLine label={formatReplyCount(total)} note={props.day} />}
      {(hasFailed || missingNote !== undefined) && (
        <p
          className={`py-[11px] text-[13px] ${CHAT_TEXT_EDGE} text-ink-muted ${!hasFailed && props.isLate ? "airdust-late" : ""}`}
        >
          {hasFailed ? <ChatLoadFailure what="replies" loading={loading} /> : missingNote}
        </p>
      )}
    </>
  );
}
