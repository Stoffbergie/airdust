import type { RefObject } from "react";

import type { ChatEntry, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { ChatSidePane } from "../conversation/ChatSidePane.tsx";
import { useDetailsPages } from "../details/DetailsPages.tsx";
import { PaneBody } from "../details/PaneBody.tsx";
import type { LookedAtDetail } from "../finder/chatSpotlight.ts";
import type { PickedPerson } from "./chatPersonContext.ts";
import { PersonDetails } from "./PersonDetails.tsx";

/** The details of one person in a group or a channel. */
export function ChatPersonPane(props: {
  readonly picked: PickedPerson;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
  readonly onLookAt: (detail: LookedAtDetail) => void;
  readonly onClose: () => void;
}) {
  const { picked, onShowMessage } = props;
  const { shared, openPage, pages } = useDetailsPages(props);
  return (
    <ChatSidePane
      title="Details"
      closeLabel="Close details"
      focusCount={1}
      messageBoxRef={props.messageBoxRef}
      pages={pages}
      onClose={props.onClose}
    >
      <PaneBody>
        <PersonDetails
          picked={picked}
          shared={shared}
          onShowAll={(kind) => openPage({ kind, sentBy: picked })}
          onShowMessage={onShowMessage}
        />
      </PaneBody>
    </ChatSidePane>
  );
}
