import { useState } from "react";

import type { ChatReactionView } from "@airdust/contracts";

type Reactions = ReadonlyArray<ChatReactionView>;

interface ReactionMoves {
  readonly seen: Reactions;
  /** The emoji the person added or took back since the message is on screen. */
  readonly moved: ReadonlySet<string>;
  /** What the person took back as the only one, while it goes. */
  readonly leaving: Reactions;
}

function listOwn(reactions: Reactions): ReadonlySet<string> {
  return new Set(reactions.filter(({ meReacted }) => meReacted).map(({ emoji }) => emoji));
}

function follow({ seen, moved, leaving }: ReactionMoves, reactions: Reactions): ReactionMoves {
  const [before, now] = [listOwn(seen), listOwn(reactions)];
  const shown = new Set(reactions.map(({ emoji }) => emoji));
  const stayed = seen.filter(({ emoji }) => shown.has(emoji) && moved.has(emoji));
  const gone = seen.filter(({ emoji }) => before.has(emoji) && !shown.has(emoji));
  return {
    seen: reactions,
    moved: new Set([...stayed.map(({ emoji }) => emoji), ...before.symmetricDifference(now)]),
    leaving: [...leaving.filter(({ emoji }) => !shown.has(emoji)), ...gone],
  };
}

/**
 * Follows which reactions the person changed while they are on screen, for these to move. What
 * others do does not count.
 */
export function useReactionMoves(reactions: Reactions) {
  const [moves, setMoves] = useState<ReactionMoves>(() => ({
    seen: reactions,
    moved: new Set(),
    leaving: [],
  }));
  if (moves.seen !== reactions) setMoves(follow(moves, reactions));
  const finishLeaving = (emoji: string) =>
    setMoves((current) => ({
      ...current,
      leaving: current.leaving.filter((reaction) => reaction.emoji !== emoji),
    }));
  return { moved: moves.moved, leaving: moves.leaving, finishLeaving };
}
