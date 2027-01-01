import type { ReactNode } from "react";

import type { ChatPersonView } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/chatSources";

import type { ChatFace, ChatHeading } from "../lib/chatHeading.ts";
import { resolvePersonIdentity } from "../lib/chatPersonIdentity.ts";
import { ChatFaceAvatar } from "./ui/chat-avatar.tsx";
import { HeaderWords } from "./ui/header-words.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { Icon } from "./ui/icon.tsx";
import { describePresence, describeReach } from "./ui/presence-mark.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const APP_NAME = { ...CHAT_SOURCE_NAMES, teams: "Microsoft Teams" };

const HEADING_NAME =
  "min-w-0 truncate text-[16px] leading-[22px] font-[650] tracking-[-0.012em] text-ink";

/** What is known of the other person says more than the list, and was asked for at least as late. */
function findShownState(face: ChatFace, partner: ChatPersonView | null) {
  return partner === null || partner.presence === "unknown" ? face : partner;
}

/** Picture of the person or group. A channel has none and shows the app it is in. */
function HeadingPicture(props: { readonly heading: ChatHeading }) {
  const { face, source, workspaceName } = props.heading;
  const place = `${APP_NAME[source]}, ${workspaceName}`;
  return (
    <span role="img" aria-label={place} title={place} className="inline-flex shrink-0">
      {face === undefined ? (
        <SourceBrandIcon kind={source} size={18} />
      ) : (
        <ChatFaceAvatar face={face} />
      )}
    </span>
  );
}

/** Picture and name of the other person, which both open their details. */
function PersonHeading(props: {
  readonly heading: ChatHeading;
  readonly face: ChatFace;
  readonly partner: ChatPersonView | null;
  readonly onShowPerson: () => void;
}) {
  const { heading, face, onShowPerson } = props;
  const place = `${APP_NAME[heading.source]}, ${heading.workspaceName}`;
  const state = describePresence(findShownState(face, props.partner));
  return (
    <>
      <IconTooltip label={state ?? place} note={state === undefined ? undefined : place}>
        <button
          type="button"
          aria-label={[`About ${heading.name}`, state, place].filter(Boolean).join(", ")}
          onClick={onShowPerson}
          className="-m-1 inline-flex shrink-0 cursor-pointer rounded-full p-1"
        >
          <span aria-hidden="true" className="pointer-events-none inline-flex">
            <ChatFaceAvatar face={face} />
          </span>
        </button>
      </IconTooltip>
      <h2 className={`${HEADING_NAME} flex`}>
        <button type="button" onClick={onShowPerson} className="min-w-0 cursor-pointer truncate">
          {heading.name}
        </button>
      </h2>
    </>
  );
}

/** Shows the other person as they are known, also when the chat is not in the list. */
function addPartner(heading: ChatHeading, partner: ChatPersonView | null): ChatHeading {
  if (partner === null) return heading;
  const look = resolvePersonIdentity(partner, { name: heading.name });
  const face = heading.face ?? { ...look, isGroup: false, presence: "unknown" };
  return { ...heading, face: { ...face, presence: findShownState(face, partner).presence } };
}

function PartnerState(props: {
  readonly heading: ChatHeading;
  readonly partner: ChatPersonView | null;
}) {
  const { heading, partner } = props;
  const { face } = heading;
  if (face === undefined || face.isGroup) return null;
  const words = describeReach(findShownState(face, partner));
  return (
    <>
      {words !== undefined && (
        <span
          title={words}
          className="max-w-max min-w-0 flex-[1000_1_0] truncate text-[13.5px] leading-5 text-ink-secondary"
        >
          {words}
        </span>
      )}
      {partner?.statusText !== undefined && (
        <span
          title={partner.statusText}
          className="max-w-max min-w-0 flex-1 truncate text-[13.5px] leading-5 text-ink-muted"
        >
          {partner.statusText}
        </span>
      )}
    </>
  );
}

/**
 * Top line of a conversation: who it is with or the app it is in, its name, and what can be done
 * with it.
 */
export function ChatHeaderBar(props: {
  readonly heading: ChatHeading | undefined;
  /** The id of the conversation. */
  readonly page: string;
  /** The other person of a one-to-one chat, once they are known. */
  readonly partner: ChatPersonView | null;
  /** While nothing of it comes into the inbox. */
  readonly isMuted: boolean;
  /** Shows the details of the other person of a one-to-one chat. */
  readonly onShowPerson: () => void;
  /** Buttons on the right. */
  readonly children: ReactNode;
}) {
  const heading = props.heading && addPartner(props.heading, props.partner);
  const face = heading?.face;
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2.5 border-b border-hairline pr-[18px] pl-6 @max-[440px]:pr-3 @max-[440px]:pl-4">
      {heading !== undefined && (
        <>
          {face === undefined || face.isGroup ? (
            <>
              <HeadingPicture heading={heading} />
              <h2 className={HEADING_NAME}>{heading.name}</h2>
            </>
          ) : (
            <PersonHeading
              heading={heading}
              face={face}
              partner={props.partner}
              onShowPerson={props.onShowPerson}
            />
          )}
          {heading.isUnsavedPerson === true && (
            <span className="shrink-0 text-[12.5px] text-ink-muted">Not in your contacts</span>
          )}
          <PartnerState heading={heading} partner={props.partner} />
          {props.isMuted && (
            <span role="img" aria-label="Muted" title="Muted" className="shrink-0 text-ink-muted">
              <Icon name="bell-off" size="small" />
            </span>
          )}
        </>
      )}
      <HeaderWords page={props.page} />
      <div className="ml-auto inline-flex shrink-0 items-center gap-1.5 pl-2">{props.children}</div>
    </header>
  );
}
