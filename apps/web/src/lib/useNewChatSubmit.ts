import { useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NewChatChannelOption, OpenOrCreateChatResult } from "@airdust/contracts";

import { toSentText } from "./draftText.ts";
import { matchesChoiceQuery, type NewChatChoice, type NewChatDestination } from "./newChatInput.ts";
import { newDraftId } from "./savedDrafts.ts";
import type { StageChatMessageInput } from "./workspaceChatActions.ts";

/** Computes the next set of picked choices when toggling a person or channel row. */
export function nextPickedChoices(
  picks: ReadonlyArray<NewChatChoice>,
  pickedKeys: ReadonlySet<string>,
  choice: NewChatChoice,
): ReadonlyArray<NewChatChoice> {
  if (pickedKeys.has(choice.key)) return picks.filter((item) => item.key !== choice.key);
  if (choice.kind === "channel" || picks[0]?.kind === "channel") return [choice];
  return [...picks, choice];
}

/**
 * Resolves effective picks, honoring explicitly clicked channel or person selections over text
 * re-parse.
 */
export function resolveEffectivePicks(
  allChoices: ReadonlyArray<NewChatChoice>,
  parsedPicks: ReadonlyArray<NewChatChoice>,
  pinnedExisting: NewChatChannelOption | null,
  pinnedPersonKeys: ReadonlyArray<string> | null,
): ReadonlyArray<NewChatChoice> {
  if (pinnedExisting !== null) {
    const channelChoice = allChoices.find(
      (choice) => choice.kind === "channel" && choice.channel.id === pinnedExisting.id,
    );
    return channelChoice !== undefined ? [channelChoice] : [];
  }
  if (pinnedPersonKeys !== null) {
    return pinnedPersonKeys
      .map((key) => allChoices.find((choice) => choice.key === key))
      .filter((choice): choice is NewChatChoice => choice !== undefined);
  }
  return parsedPicks;
}

/** Orders visible choices for the New chat listbox, placing active picks at the top. */
export function listVisibleChoices(args: {
  readonly allChoices: ReadonlyArray<NewChatChoice>;
  readonly effectivePicks: ReadonlyArray<NewChatChoice>;
  readonly pickedKeys: ReadonlySet<string>;
  readonly filter: string;
  readonly isPinned: boolean;
}): ReadonlyArray<NewChatChoice> {
  const { allChoices, effectivePicks, pickedKeys, filter, isPinned } = args;
  if (filter.length > 0 && !isPinned) {
    return allChoices.filter(
      (choice) => !pickedKeys.has(choice.key) && matchesChoiceQuery(choice, filter),
    );
  }
  if (effectivePicks.length === 0) return allChoices;
  return [...effectivePicks, ...allChoices.filter((choice) => !pickedKeys.has(choice.key))];
}

/** Tells whether opening this destination will create a new remote conversation. */
export function needsCreateConversation(destination: NewChatDestination): boolean {
  if (destination.kind !== "people") return false;
  if (destination.people.length === 1) return destination.selectedAccount.dmId === undefined;
  return destination.sameConversation?.isGroup !== true;
}

function buildOpenPayload(destination: NewChatDestination): Record<string, unknown> | undefined {
  if (destination.kind === "channel") return { channelId: destination.channel.id };
  if (destination.kind !== "people") return undefined;
  if (destination.people.length === 1 && destination.selectedAccount.dmId !== undefined) {
    return { channelId: destination.selectedAccount.dmId };
  }
  const accountId = destination.selectedAccount.accountId;
  const personIds = destination.people
    .map((person) => person.targets.find((t) => t.accountId === accountId)?.personId)
    .filter((id): id is string => id !== undefined);
  return { accountId, personIds };
}

function destinationSendKey(destination: NewChatDestination): string {
  if (destination.kind === "channel") return `c:${destination.channel.id}`;
  if (destination.kind !== "people") return "";
  const ids = destination.people
    .map((person) => person.id)
    .toSorted()
    .join(",");
  return `p:${destination.selectedAccount.accountId}:${ids}`;
}

/** Handles opening or creating the chosen chat and sending any optional first message. */
export function useNewChatSubmit(args: {
  readonly destination: NewChatDestination;
  readonly messageText: string;
  readonly allowSend: boolean;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onOpened: (channelId: string, sentMessage: boolean) => void;
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const sendIdRef = useRef<{ readonly key: string; readonly id: string } | null>(null);
  const submit = async () => {
    if (submittingRef.current) return;
    if (!args.allowSend && needsCreateConversation(args.destination)) return;
    const payload = buildOpenPayload(args.destination);
    if (payload === undefined) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setError(null);
    try {
      const opened = await callDaemonRpc<OpenOrCreateChatResult>("chat.openOrCreate", payload);
      const trimmed = args.messageText.trim();
      if (trimmed.length > 0) {
        const draftKey = `${destinationSendKey(args.destination)}\0${trimmed}`;
        if (sendIdRef.current?.key !== draftKey) {
          sendIdRef.current = { key: draftKey, id: newDraftId("reply") };
        }
        const isSent = await args.onSendChatMessage({
          sendId: sendIdRef.current.id,
          channelId: opened.channelId,
          ...toSentText({ text: trimmed }, "plain"),
        });
        if (!isSent) {
          submittingRef.current = false;
          setIsSubmitting(false);
          return;
        }
      }
      args.onOpened(opened.channelId, trimmed.length > 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open that chat.");
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };
  return { isSubmitting, error, setError, submit };
}
