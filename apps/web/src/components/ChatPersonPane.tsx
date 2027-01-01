import { type RefObject, useContext } from "react";

import { ChatPersonContext, type PickedPerson } from "../lib/chatPersonContext.ts";
import { useChatPerson } from "../lib/useChatPerson.ts";
import { PersonOverview } from "./chatDetails/PersonOverview.tsx";
import { ChatSidePane } from "./ChatSidePane.tsx";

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
