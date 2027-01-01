import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { useSingleKeyShortcuts } from "../../../window/useSingleKeyShortcuts.ts";
import type {
  ContactSuggestionView,
  InboxItem,
  MailThreadDetail,
} from "../../../workspace/workspaceTypes.ts";
import { copyForAgent } from "../../agents/agentCopy.ts";
import { useMarkedItem } from "../../inbox/inboxMarks.ts";
import type { DraftText } from "../../writing/drafts/draftText.ts";
import type { ChosenFolder } from "../folders/moveFolders.ts";
import { MailReplyBar, type MailReplyTarget } from "../reply/MailReplyBar.tsx";
import type { StagedReplyActions } from "../reply/MailStagedReplies.tsx";
import { MailActionHeader } from "./MailActionHeader.tsx";
import { MailConversation } from "./MailConversation.tsx";
import type { MailFiling } from "./MailMoreMenu.tsx";
import { useFollowedMessage } from "./openedMessage.ts";

interface FilingActions {
  readonly onSetUnread: (id: string, unread: boolean) => Promise<boolean>;
  readonly onMoveToFolder: (id: string, folder: ChosenFolder) => void;
  readonly onDelete: (id: string) => void;
}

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
  readonly filing: FilingActions;
  readonly onToggleFlag: (id: string) => void;
  readonly onForward: (id: string, itemId?: string) => void;
  readonly onOpenSnooze: () => void;
  readonly replyActions: StagedReplyActions & {
    readonly contacts: ReadonlyArray<ContactSuggestionView>;
  };
  readonly onSendReply: (text: DraftText, target: MailReplyTarget) => Promise<boolean>;
}

function resolveShownIds(args: {
  readonly item: InboxItem;
  readonly detail: MailThreadDetail | undefined;
  readonly openedId: string | undefined;
  readonly openedMessageId: string | null;
}) {
  const { item, detail, openedId, openedMessageId } = args;
  const isOpenedKnown = openedId !== undefined || [null, item.id].includes(openedMessageId);
  const messageToAnswerId = openedId ?? detail?.messageToAnswerId;
  const shownMessageId = openedId ?? (isOpenedKnown ? detail?.messages.at(-1)?.id : undefined);
  return { isOpenedKnown, messageToAnswerId, shownMessageId };
}

function createFiling({ id, unread }: InboxItem, actions: FilingActions): MailFiling | undefined {
  if (id.startsWith("folder-row-")) return undefined;
  return {
    inboxId: id,
    isUnread: unread,
    onToggleUnread: () => void actions.onSetUnread(id, !unread),
    onMoveToFolder: (folder) => actions.onMoveToFolder(id, folder),
    onDelete: () => actions.onDelete(id),
  };
}

/** An open mail conversation: what can be done with it, its mails, and a reply. */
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
  filing,
  onToggleFlag,
  onForward,
  onOpenSnooze,
  replyActions,
  onSendReply,
}: MailDetailPaneProps) {
  const markedItem = useMarkedItem(item);
  const composerRef = useRef<HTMLDivElement>(null);
  const loadedDetail = detail !== null && detail.inboxId === item.id ? detail : undefined;
  const messages = loadedDetail?.messages ?? [];
  const opened = useFollowedMessage(messages, openedMessageId);
  const { isOpenedKnown, messageToAnswerId, shownMessageId } = resolveShownIds({
    item,
    detail: loadedDetail,
    openedId: opened?.id,
    openedMessageId,
  });
  const copyId = shownMessageId ?? openedMessageId ?? item.id;
  const handleForward = () => onForward(item.id, isOpenedKnown ? messageToAnswerId : undefined);
  const accountAddress = loadedDetail?.accountAddress ?? item.account;
  const subject = loadedDetail?.subject ?? item.title;
  const isFolderRow = item.id.startsWith("folder-row-");

  const replyKey = `${item.id}:${openedMessageId ?? ""}`;
  const [askedReplyKey, setAskedReplyKey] = useState<string>();
  const handleReply = () => {
    flushSync(() => setAskedReplyKey(replyKey));
    composerRef.current?.focus();
  };

  useSingleKeyShortcuts(!shortcutsDisabled, {
    r: handleReply,
    f: handleForward,
    c: () => void copyForAgent(copyId),
  });

  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <MailActionHeader
        item={markedItem}
        subject={subject}
        detail={loadedDetail}
        messageId={shownMessageId}
        copyId={copyId}
        isSettledOrSnoozed={isSettledOrSnoozed}
        onForward={handleForward}
        onArchive={() => onArchive(item.id)}
        filing={createFiling(markedItem, filing)}
        onSettle={() => onSettle(item.id)}
        onRestoreToInbox={onRestoreToInbox && (() => onRestoreToInbox(item.id))}
        onToggleFlag={() => onToggleFlag(item.id)}
        onOpenSnooze={onOpenSnooze}
      />

      <MailConversation
        item={item}
        subject={subject}
        detail={loadedDetail}
        opened={opened}
        pick={`${item.id}:${openedMessageId ?? ""}:${String(pickCount)}`}
        replyActions={replyActions}
        onRetryLoad={onRetryLoad}
      />

      <MailReplyBar
        key={replyKey}
        item={item}
        messages={messages}
        messageToAnswerId={messageToAnswerId}
        isOpenedGone={loadedDetail !== undefined && !isOpenedKnown && !isFolderRow}
        accountAddress={accountAddress}
        {...replyActions}
        inputRef={composerRef}
        onAskForBox={askedReplyKey === replyKey ? undefined : handleReply}
        onSendReply={onSendReply}
      />
    </main>
  );
}
