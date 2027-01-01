import { type RefObject, useContext } from "react";

import { ChatSidePane } from "../conversation/ChatSidePane.tsx";
import { ChatPersonContext, type PickedPerson } from "./chatPersonContext.ts";
import { PersonOverview } from "./PersonOverview.tsx";
import { useChatPerson } from "./useChatPerson.ts";

/** The details of one person in a group or a channel. */
export function ChatPersonPane(props: {
  readonly picked: PickedPerson;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly onClose: () => void;
}) {
  const { personId, fallback } = props.picked;
  const { channelId, revision } = useContext(ChatPersonContext);
  const person = useChatPerson({ channelId, personId, isOpen: true, revision });
  return (
    <ChatSidePane
      title="Details"
      closeLabel="Close details"
      focusCount={1}
      messageBoxRef={props.messageBoxRef}
      onClose={props.onClose}
    >
      <div className="flex flex-1 flex-col gap-7 overflow-y-auto px-6 pt-[22px] pb-6">
        <PersonOverview fallback={fallback} person={person} />
      </div>
    </ChatSidePane>
  );
}
