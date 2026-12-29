import { useEffect, useEffectEvent } from "react";

import type { NewChatChoice } from "./newChatInput.ts";
import type { PromptFields } from "./newChatState.ts";
import type { NewChatPersonRef } from "./workspaceTypes.ts";

/** Picks who the chat is started with once everyone is loaded, and goes on to the first message. */
export function useStartWith(args: {
  readonly startWith: NewChatPersonRef | undefined;
  readonly isLoaded: boolean;
  readonly allChoices: ReadonlyArray<NewChatChoice>;
  readonly fields: PromptFields;
  readonly toggleChoice: (choice: NewChatChoice) => void;
}): void {
  const { startWith, isLoaded, allChoices, fields, toggleChoice } = args;
  const pick = useEffectEvent(() => {
    if (startWith === undefined || fields.prompt !== "") return;
    const choice = allChoices.find(
      (one) =>
        one.kind === "person" &&
        one.person.targets.some(
          ({ accountId, personId }) =>
            accountId === startWith.accountId && personId === startWith.personId,
        ),
    );
    if (choice === undefined) return;
    toggleChoice(choice);
    fields.setChosenAccountId(startWith.accountId);
    fields.messageRef.current?.focus();
  });
  useEffect(() => {
    if (isLoaded) pick();
  }, [isLoaded]);
}
