import { useContext } from "react";

import type { FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { KeptTone } from "../../writing/KeptTone.tsx";
import type { SharedKind } from "../details/DetailsPages.tsx";
import { SharedSections } from "../details/SharedSections.tsx";
import { pickSentBy, type SharedInChat } from "../details/useSharedInChat.ts";
import { ChatPersonContext, type PickedPerson } from "./chatPersonContext.ts";
import { findWayToChat } from "./findWayToChat.ts";
import { PersonOverview } from "./PersonOverview.tsx";
import { useChatPerson } from "./useChatPerson.ts";

const THEIR_TITLES = { links: "Their links", photos: "Their photos", files: "Their files" };
const YOUR_TITLES = { links: "Your links", photos: "Your photos", files: "Your files" };

/** Someone in a group or a channel: who they are, how to reach them, and what they sent there. */
export function PersonDetails(props: {
  readonly picked: PickedPerson;
  /** What everyone sent in the conversation. */
  readonly shared: SharedInChat;
  readonly onShowAll: (kind: SharedKind) => void;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}) {
  const { picked, shared } = props;
  const { personId, fallback } = picked;
  const context = useContext(ChatPersonContext);
  const { channelId, revision } = context;
  const person = useChatPerson({ channelId, personId, isOpen: true, revision });
  const isSelf = (person?.isSelf ?? fallback.isSelf) === true;
  return (
    <>
      <PersonOverview
        fallback={fallback}
        person={person}
        onMessage={person === null ? undefined : findWayToChat(person, context)}
      />
      {person?.dmId !== undefined && <KeptTone receivers={[person.dmId]} revision={revision} />}
      <SharedSections
        titles={isSelf ? YOUR_TITLES : THEIR_TITLES}
        shared={pickSentBy(shared, personId)}
        onShowAll={props.onShowAll}
        onShowMessage={props.onShowMessage}
      />
    </>
  );
}
