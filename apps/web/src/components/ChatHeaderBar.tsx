import { BellOff } from "lucide-react";
import type { ReactNode } from "react";

import type { ChatPersonView } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/chatSources";

import type { ChatHeading } from "../lib/chatHeading.ts";
import { ChatFaceAvatar } from "./ui/chat-avatar.tsx";
import { describeActivity, presenceLabel } from "./ui/presence-mark.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const APP_NAME = { ...CHAT_SOURCE_NAMES, teams: "Microsoft Teams" };

/** Picture of the person or group. A channel has none and shows the app it is in. */
function HeadingPicture(props: { readonly heading: ChatHeading }) {
  const { face, source, workspaceName } = props.heading;
  const place = `${APP_NAME[source]}, ${workspaceName}`;
  const presence = face === undefined || face.isGroup ? undefined : presenceLabel(face.presence);
  const label = presence === undefined ? place : `${presence}, ${place}`;
  return (
    <span role="img" aria-label={label} title={place} className="inline-flex shrink-0">
      {face === undefined ? (
        <SourceBrandIcon kind={source} size={18} />
      ) : (
        <ChatFaceAvatar face={face} />
      )}
    </span>
  );
}

function PartnerState(props: {
  readonly heading: ChatHeading;
  readonly partner: ChatPersonView | null;
}) {
  const { heading, partner } = props;
  const { face } = heading;
  if (face === undefined || face.isGroup) return null;
  const awaySince = partner?.presence === face.presence ? partner.awaySince : undefined;
  const words = describeActivity(face.presence, awaySince);
  if (words === undefined) return null;
  return (
    <span
      title={words}
      className="min-w-0 shrink-[20] truncate text-[13.5px] leading-5 text-ink-secondary"
    >
      {words}
    </span>
  );
}

/**
 * Top line of a conversation: who it is with or the app it is in, its name, and what can be done
 * with it.
 */
export function ChatHeaderBar(props: {
  readonly heading: ChatHeading | undefined;
  /** The other person of a one-to-one chat, once they are known. */
  readonly partner: ChatPersonView | null;
  /** While nothing of it comes into the inbox. */
  readonly isMuted: boolean;
  /** Buttons on the right. */
  readonly children: ReactNode;
}) {
  const { heading } = props;
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2.5 border-b border-hairline pr-[18px] pl-6 @max-[440px]:pr-3 @max-[440px]:pl-4">
      {heading !== undefined && (
        <>
          <HeadingPicture heading={heading} />
          <h2 className="min-w-0 truncate text-[16px] leading-[22px] font-[650] tracking-[-0.012em] text-ink">
            {heading.name}
          </h2>
          {heading.isUnsavedPerson === true && (
            <span className="shrink-0 text-[12.5px] text-ink-muted">Not in your contacts</span>
          )}
          <PartnerState heading={heading} partner={props.partner} />
          {props.isMuted && (
            <span role="img" aria-label="Muted" title="Muted" className="shrink-0 text-ink-muted">
              <BellOff size={15} strokeWidth={1.75} />
            </span>
          )}
        </>
      )}
      <div className="ml-auto inline-flex shrink-0 items-center gap-1.5 pl-2">{props.children}</div>
    </header>
  );
}
