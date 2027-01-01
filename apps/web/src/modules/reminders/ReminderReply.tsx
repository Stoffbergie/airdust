import type { ReminderOriginView } from "@airdust/contracts";

import { readFirstName } from "../people/firstName.ts";
import { toSentText } from "../writing/drafts/draftText.ts";
import { LockedComposerBar } from "../writing/editor/LockedComposerBar.tsx";
import { ReminderMailReply } from "./ReminderMailReply.tsx";
import type { ReminderReplyActions } from "./reminderTools.ts";

const COLUMN = "px-6 pt-2 pb-5";

interface ReminderReplyProps {
  readonly origin: ReminderOriginView;
  readonly draftKey: string;
  readonly revision: number;
  readonly actions: ReminderReplyActions;
  readonly onSent: (sending: Promise<boolean>) => void;
}

function ReplyHeading({ name, place }: { readonly name: string; readonly place: string }) {
  return (
    <p className="flex items-baseline gap-2 px-4 pt-2.5 text-[13px] leading-[18px]">
      <b className="max-w-[60%] shrink-0 truncate font-semibold text-ink">Tell {name}</b>
      <span className="truncate text-ink-muted">{place}</span>
    </p>
  );
}

/** Tells who asked for something that it is done, in the place where they asked. */
export function ReminderReply(props: ReminderReplyProps) {
  const { origin, draftKey, actions, onSent } = props;
  const { channelId, isDirectMessage, placeName, senderName, targetId } = origin;
  const name = readFirstName(senderName);
  const heading = <ReplyHeading name={name} place={placeName === senderName ? "" : placeName} />;
  if (origin.source === "mail") {
    return <ReminderMailReply {...props} column={COLUMN} heading={heading} />;
  }
  if (channelId === undefined) return null;
  const parentId = origin.threadParentId ?? (isDirectMessage ? undefined : targetId);
  return (
    <LockedComposerBar
      isChat
      column={COLUMN}
      draftKey={draftKey}
      channelId={channelId}
      isInThread={parentId !== undefined}
      label={`Tell ${name}`}
      accountId={origin.accountId}
      notice={heading}
      allowSend={actions.allowSend}
      onEnableSend={actions.onEnableSend}
      onSendStarted={onSent}
      onSend={(text, options) => {
        const message = {
          sendId: options?.sendId,
          channelId,
          parentId,
          ...toSentText(text, "plain"),
          attachments: options?.attachments,
          keepSeparate: options?.keepSeparate,
        };
        return actions.onSendChat(message, draftKey);
      }}
    />
  );
}
