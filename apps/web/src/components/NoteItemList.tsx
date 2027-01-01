import { useMemo } from "react";

import type { NoteLinkTarget } from "@airdust/contracts";
import { writeItemLink } from "@airdust/shared/itemLink";

import type { NoteChoice } from "../lib/notes/noteKindChoices.ts";
import { useLinkTargets } from "../lib/notes/useLinkTargets.ts";
import { NoteChoiceList } from "./NoteChoiceList.tsx";

interface NoteItemListProps {
  /** What was typed after the slash. */
  readonly words: string;
  readonly near: Range;
  readonly onPick: (target: NoteLinkTarget) => void;
  readonly onClose: () => void;
}

/** Recent mail, chats and events to link to. Typing looks through all of them. */
export function NoteItemList({ words, near, onPick, onClose }: NoteItemListProps) {
  const { targets, isLoading, hasFailed } = useLinkTargets(words);
  const byLink = useMemo(
    () => new Map(targets.map((target) => [writeItemLink(target), target])),
    [targets],
  );
  const choices = useMemo(
    () =>
      Array.from(byLink, ([id, { name, hint, source }]): NoteChoice => ({
        id,
        label: name.trim() || "(No subject)",
        hint,
        icon: { app: source },
      })),
    [byLink],
  );
  let emptyText = "Nothing found";
  if (isLoading) emptyText = "Searching…";
  else if (hasFailed) emptyText = "Could not search";
  return (
    <NoteChoiceList
      label="Mail, chat or event"
      emptyText={emptyText}
      isWide
      isBusy={isLoading}
      choices={choices}
      near={near}
      onPick={(id) => {
        const target = byLink.get(id);
        if (target !== undefined) onPick(target);
      }}
      onClose={onClose}
    />
  );
}
