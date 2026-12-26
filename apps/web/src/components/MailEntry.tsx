import type { ReactNode, RefObject } from "react";

import type { AvatarTint } from "@airdust/contracts";

import { CONVERSATION_ENTRY } from "../lib/useConversationScroll.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

/** One mail in a conversation: a face, whose it is and when, and what it says under that. */
export function MailEntry(props: {
  readonly id: string;
  readonly face: {
    readonly initials: string;
    readonly tint: AvatarTint;
    readonly avatarUrl?: string | undefined;
    readonly senderEmail?: string | undefined;
  };
  readonly name: string;
  readonly when: string;
  readonly entryRef?: RefObject<HTMLElement | null> | undefined;
  readonly children: ReactNode;
}) {
  return (
    <article
      ref={props.entryRef}
      {...{ [CONVERSATION_ENTRY]: props.id }}
      className="grid grid-cols-[36px_minmax(0,1fr)] gap-x-3"
    >
      <AvatarBadge {...props.face} size="lg" />
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[14.5px] leading-5 font-semibold text-ink">
            {props.name}
          </span>
          <span className="shrink-0 text-[12.5px] text-ink-muted tabular-nums">{props.when}</span>
        </div>
        {props.children}
      </div>
    </article>
  );
}
