import { type RefObject, useEffect, useRef } from "react";

import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import type { ChatEntry, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { ChatSidePane } from "../conversation/ChatSidePane.tsx";
import { useDetailsPages } from "../details/DetailsPages.tsx";
import { PaneBody } from "../details/PaneBody.tsx";
import { ChatMemberFinder } from "../finder/ChatMemberFinder.tsx";
import type { LookedAtDetail } from "../finder/chatSpotlight.ts";
import { type MentionedGroup, useChatGroup } from "./useChatGroup.ts";

/** What a mentioned group is for and everyone in it, beside the conversation. */
export function ChatGroupPane(props: {
  readonly group: MentionedGroup;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
  readonly onLookAt: (detail: LookedAtDetail) => void;
  readonly onClose: () => void;
}) {
  const { onLookAt } = props;
  const paneRef = useRef<HTMLDivElement>(null);
  const known = useChatGroup(props.group, true);
  const whole = useChatGroup({ ...props.group, isForList: true }, true);
  const group = whole ?? known;
  const isPartlyRead = whole === null && group && group.people.length < group.total;
  const { openPerson, pages } = useDetailsPages(props);
  useEffect(() => () => onLookAt(null), [onLookAt]);
  return (
    <ChatSidePane
      title={group?.name ?? `@${props.group.handle}`}
      closeLabel="Close group"
      focusCount={1}
      messageBoxRef={props.messageBoxRef}
      pages={pages}
      onClose={props.onClose}
    >
      <PaneBody paneRef={paneRef}>
        {group?.description !== undefined && (
          <FieldRow icon={<Icon name="text-lines" size="large" />}>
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
          <ChatMemberFinder
            people={group.people}
            isEveryone
            clearsOnEscape
            total={group.total}
            paneRef={paneRef}
            onOpenPerson={openPerson}
            onLookedAt={(personId) => onLookAt(personId === undefined ? null : { personId })}
          />
        )}
      </PaneBody>
    </ChatSidePane>
  );
}
