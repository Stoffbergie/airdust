import type { ReactNode, RefObject } from "react";

import type { AvatarTint } from "@airdust/contracts";

import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import { CONVERSATION_ENTRY } from "./useConversationScroll.ts";

/**
 * One mail in a conversation: a face, whose it is, who it went to and when, and what it says under
 * that.
 */
export function MailEntry(props: {
  readonly id: string;
  readonly face: {
    readonly initials: string;
    readonly tint: AvatarTint;
    readonly avatarUrl?: string | undefined;
    readonly senderEmail?: string | undefined;
    /** Without a picture that shows initials, as the icon of a company is not a face. */
    readonly isOwn?: boolean | undefined;
  };
  readonly name: string;
  /** Who wrote it for that person, next to the name. */
  readonly writer?: ReactNode;
  readonly when: string;
  /** Who it went to, under the name. */
  readonly recipients?: ReactNode;
  readonly entryRef?: RefObject<HTMLElement | null> | undefined;
  readonly children: ReactNode;
}) {
  const { initials, tint, avatarUrl, senderEmail, isOwn = false } = props.face;
  return (
    <article
      ref={props.entryRef}
      {...{ [CONVERSATION_ENTRY]: props.id }}
      className="border-b border-hairline pb-7 last-of-type:border-0 last-of-type:pb-0"
    >
      <div className="mb-5 flex items-center gap-3">
        <AvatarBadge
          initials={initials}
          tint={tint}
          avatarUrl={avatarUrl}
          senderEmail={isOwn ? undefined : senderEmail}
          size="lg"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-3">
            <span
              title={senderEmail}
              className="truncate text-[14.5px] leading-5 font-semibold text-ink"
            >
              {props.name}
            </span>
            {props.writer}
            <span className="ml-auto shrink-0 text-[12.5px] text-ink-muted tabular-nums">
              {props.when}
            </span>
          </div>
          {props.recipients}
        </div>
      </div>
      {props.children}
    </article>
  );
}
