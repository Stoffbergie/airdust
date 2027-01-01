import { createContext, useMemo, useState } from "react";

import type { ChatNotifyView } from "@airdust/contracts";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";

/** What the details point out among the messages beside them. */
interface ChatSpotlight {
  /** Only the messages of this person keep their full strength. */
  readonly personId?: string | undefined;
  /** Marks the messages that come into the inbox with this choice. */
  readonly reach?: ChatNotifyView["reach"] | undefined;
}

/** The part of the details the pointer or focus rests on. */
export type LookedAtDetail = "notify" | { readonly personId: string } | null;

export const ChatSpotlightContext = createContext<ChatSpotlight>({});

/** Keeps what the details point out. Someone who wrote nothing that is shown points out nothing. */
export function useChatSpotlight(
  messages: ReadonlyArray<ChatEntry>,
  reach: ChatNotifyView["reach"] | undefined,
) {
  const [lookedAt, setLookedAt] = useState<LookedAtDetail>(null);
  const personId = typeof lookedAt === "object" ? lookedAt?.personId : undefined;
  const hasWritten =
    personId !== undefined && messages.some((message) => message.authorId === personId);
  const spotlight = useMemo<ChatSpotlight>(
    () => ({
      personId: hasWritten ? personId : undefined,
      reach: lookedAt === "notify" ? reach : undefined,
    }),
    [hasWritten, personId, lookedAt, reach],
  );
  return { spotlight, setLookedAt };
}
