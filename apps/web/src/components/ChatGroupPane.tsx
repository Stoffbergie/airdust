import { AlignLeft, UsersRound } from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";

import type { LookedAtDetail } from "../lib/chatSpotlight.ts";
import { type MentionedGroup, useChatGroup } from "../lib/useChatGroup.ts";
import { ChatMemberFinder } from "./ChatMemberFinder.tsx";
import { ChatSidePane } from "./ChatSidePane.tsx";
import { FieldRow } from "./ui/field-row.tsx";

const ICON = { size: 18, strokeWidth: 1.6 };

/** What a mentioned group is for and everyone in it, beside the conversation. */
export function ChatGroupPane(props: {
  readonly group: MentionedGroup;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly onOpenChat: (chatId: string) => void;
  readonly onLookAt: (detail: LookedAtDetail) => void;
  readonly onClose: () => void;
}) {
  const { onLookAt } = props;
  const paneRef = useRef<HTMLDivElement>(null);
  const known = useChatGroup(props.group, true);
  const whole = useChatGroup({ ...props.group, isForList: true }, true);
  const group = whole ?? known;
  const isPartlyRead = whole === null && group && group.people.length < group.total;
  useEffect(() => () => onLookAt(null), [onLookAt]);
  return (
    <ChatSidePane
      title={group?.name ?? `@${props.group.handle}`}
      closeLabel="Close group"
      focusCount={1}
      messageBoxRef={props.messageBoxRef}
      onClose={props.onClose}
    >
      <div ref={paneRef} className="relative flex-1 overflow-y-auto">
        <div data-pane-content className="flex flex-col gap-3.5 px-6 pt-[18px] pb-6">
          {group?.description !== undefined && (
            <FieldRow icon={<AlignLeft {...ICON} />}>
              <p className="min-w-0 py-2 pl-1 text-[14px] leading-5 [overflow-wrap:anywhere] text-ink">
                {group.description}
              </p>
            </FieldRow>
          )}
          {whole === null && !group && (
            <p className="text-[14px] text-ink-muted">This group could not be read</p>
          )}
          {isPartlyRead && (
            <p className="text-[14px] text-ink-muted">Only some of its people could be read</p>
          )}
          {group?.total === 0 && <p className="text-[14px] text-ink-muted">No members to show</p>}
          {group && group.total > 0 && (
            <FieldRow icon={<UsersRound {...ICON} />}>
              <ChatMemberFinder
                people={group.people}
                isEveryone
                total={group.total}
                paneRef={paneRef}
                onOpenChat={props.onOpenChat}
                onLookedAt={(personId) => onLookAt(personId === undefined ? null : { personId })}
              />
            </FieldRow>
          )}
        </div>
      </div>
    </ChatSidePane>
  );
}
