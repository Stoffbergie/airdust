import { type KeyboardEvent, useMemo } from "react";

import type {
  NewChatChannelOption,
  NewChatDirectoryView,
  NewChatPersonOption,
} from "@airdust/contracts";

import {
  describeNewChatStatus,
  findActiveIndex,
  handleArrowStep,
  resolveFallbackChoice,
  resolveNewChatDestination,
  useNewChatDirectory,
  wantsGhostAccept,
} from "./newChatDirectory.ts";
import { type NewChatChoice, type NewChatDestination, parseNewChatPrompt } from "./newChatInput.ts";
import {
  applyChoiceToggle,
  applyExistingChannel,
  isChannelPinActive,
  listNewChatChoices,
  type PromptFields,
  readPinnedSuffix,
  resolveInlineMessage,
  stripInlineMessageFromPrompt,
  usePromptFields,
} from "./newChatState.ts";
import { type PinnedPeopleByName, prunePinnedByName } from "./newChatTail.ts";
import {
  buildPickedKeys,
  collectKnownChannelIds,
  listVisibleChoices,
  resolveEffectivePicks,
  useNewChatSubmit,
} from "./useNewChatSubmit.ts";
import { useStartWith } from "./useStartWith.ts";
import type { StageChatMessageInput } from "./workspaceChatActions.ts";
import type { ChatChannel, DirectMessageThread, NewChatPersonRef } from "./workspaceTypes.ts";

interface UseNewChatInput {
  readonly startWith: NewChatPersonRef | undefined;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly allowSend: boolean;
  readonly onRefreshSnapshot?: (() => Promise<void>) | undefined;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onOpened: (channelId: string, sentMessage: boolean) => void;
}

function resolveEffectiveInlineMessage(derived: {
  readonly activePinnedChannel: NewChatChannelOption | null;
  readonly effectivePicks: ReadonlyArray<NewChatChoice>;
  readonly destination: NewChatDestination;
  readonly parsed: {
    readonly inlineMessage: string;
    readonly deferredMessage?: string | undefined;
  };
}): string {
  if (derived.parsed.inlineMessage.length > 0) return derived.parsed.inlineMessage;
  const isFallbackChannel =
    derived.activePinnedChannel === null &&
    derived.effectivePicks.length === 0 &&
    derived.destination.kind === "channel";
  return isFallbackChannel ? (derived.parsed.deferredMessage ?? "") : "";
}

interface DerivedNewChatArgs {
  readonly directory: NewChatDirectoryView;
  readonly prompt: string;
  readonly cursorAtEnd: boolean;
  readonly activeKey: string | null;
  readonly chosenAccountId: string | null;
  readonly pinnedExisting: NewChatChannelOption | null;
  readonly pinnedPeople: ReadonlyArray<NewChatPersonOption> | null;
  readonly pinnedByName: PinnedPeopleByName;
}

function useDerivedNewChat(args: DerivedNewChatArgs) {
  const { directory, prompt, cursorAtEnd, activeKey, chosenAccountId } = args;
  const allChoices = useMemo(() => listNewChatChoices(directory), [directory]);
  const rawParsed = useMemo(
    () => parseNewChatPrompt(prompt, allChoices, cursorAtEnd),
    [allChoices, cursorAtEnd, prompt],
  );
  const activePinnedChannel = isChannelPinActive(prompt, args.pinnedExisting, rawParsed, allChoices)
    ? args.pinnedExisting
    : null;
  const { picks, filter } = rawParsed;
  const { pinnedPeople, pinnedByName } = args;
  const effectivePicks = useMemo(
    () =>
      resolveEffectivePicks({
        allChoices,
        parsedPicks: picks,
        filter,
        pinnedExisting: activePinnedChannel,
        pinnedPeople,
        pinnedByName,
      }),
    [allChoices, picks, filter, activePinnedChannel, pinnedPeople, pinnedByName],
  );
  const pickedKeys = useMemo(
    () => buildPickedKeys(effectivePicks, activePinnedChannel),
    [effectivePicks, activePinnedChannel],
  );
  const isPinned = activePinnedChannel !== null;
  const visibleChoices = useMemo(
    () => listVisibleChoices({ allChoices, effectivePicks, pickedKeys, filter, isPinned }),
    [allChoices, effectivePicks, isPinned, filter, pickedKeys],
  );
  const activeIndex = findActiveIndex(visibleChoices, activeKey, filter);
  const highlighted = activeIndex >= 0 ? visibleChoices[activeIndex] : undefined;
  const fallback = resolveFallbackChoice(prompt, visibleChoices, highlighted);
  const destination: NewChatDestination =
    activePinnedChannel !== null
      ? { kind: "channel", channel: activePinnedChannel }
      : resolveNewChatDestination(directory, effectivePicks, fallback, chosenAccountId);
  const inlineMessage = resolveInlineMessage(prompt, activePinnedChannel, rawParsed.inlineMessage);
  return {
    allChoices,
    activePinnedChannel,
    parsed: { ...rawParsed, inlineMessage },
    effectivePicks,
    pickedKeys,
    visibleChoices,
    activeIndex,
    highlighted,
    destination,
  };
}

function buildPromptKeyHandler(args: {
  readonly fields: PromptFields;
  readonly derived: ReturnType<typeof useDerivedNewChat>;
  readonly messageText: string;
  readonly isSubmitting: boolean;
  readonly toggleChoice: (choice: NewChatChoice) => void;
  readonly submit: () => Promise<void>;
}) {
  const { fields, derived, messageText, isSubmitting, toggleChoice, submit } = args;
  return (event: KeyboardEvent<HTMLInputElement>) => {
    if (isSubmitting || event.nativeEvent.isComposing) return;
    if (handleArrowStep(event, derived.visibleChoices, derived.activeIndex, fields.setActiveKey)) {
      return;
    }
    if (wantsGhostAccept(event, derived.parsed.ghost, fields.cursorAtEnd)) {
      event.preventDefault();
      fields.setPrompt((current) => current + derived.parsed.ghost);
      fields.setCursorAtEnd(true);
      fields.setActiveKey(null);
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (event.repeat) return;
    const { highlighted, pickedKeys } = derived;
    const isDifferentHighlighted = highlighted !== undefined && !pickedKeys.has(highlighted.key);
    const canToggle =
      isDifferentHighlighted &&
      (derived.activePinnedChannel === null || fields.activeKey === highlighted.key);
    if (canToggle) toggleChoice(highlighted);
    else if (messageText.trim().length > 0) void submit();
    else fields.messageRef.current?.focus();
  };
}

function updatePromptInput(
  fields: PromptFields,
  nextValue: string,
  selectionStart: number | null,
  setError: (message: string | null) => void,
): void {
  const keepsChannel =
    fields.pinnedExisting !== null &&
    readPinnedSuffix(nextValue, fields.pinnedExisting.name) !== undefined;
  if (!keepsChannel) fields.setPinnedExisting(null);
  const keepsPeople =
    fields.pinnedPeople !== null &&
    readPinnedSuffix(nextValue, fields.pinnedPrefix, false) !== undefined;
  if (!keepsPeople) fields.setPinnedPeople(null);
  fields.setPinnedByName((prev) => prunePinnedByName(prev, nextValue));
  if (fields.ownMessage === "") fields.setOwnMessage(null);
  fields.setPrompt(nextValue);
  fields.setCursorAtEnd(selectionStart === nextValue.length);
  fields.setActiveKey(null);
  setError(null);
}

function buildNewChatActions(args: {
  readonly fields: PromptFields;
  readonly derived: ReturnType<typeof useDerivedNewChat>;
  readonly messageText: string;
  readonly isSubmitting: boolean;
  readonly setError: (message: string | null) => void;
  readonly submit: () => Promise<void>;
}) {
  const { fields, derived, messageText, isSubmitting, setError, submit } = args;
  const carried = messageText || derived.parsed.deferredMessage || "";
  const keepInline = () => {
    if (carried.length > 0 && fields.ownMessage === null) fields.setOwnMessage(carried);
  };
  const toggleChoice = (choice: NewChatChoice) => {
    if (isSubmitting) return;
    keepInline();
    applyChoiceToggle({ fields, ...derived, ...derived.parsed, choice, setError });
  };
  const useExisting = (channel: NewChatChannelOption) => {
    if (isSubmitting) return;
    keepInline();
    applyExistingChannel(fields, channel, setError);
  };
  return {
    toggleChoice,
    useExisting,
    onPromptKeyDown: buildPromptKeyHandler({
      fields,
      derived,
      messageText,
      isSubmitting,
      toggleChoice,
      submit,
    }),
    onPromptScroll: (scrollLeft: number) => {
      if (fields.mirrorRef.current !== null) fields.mirrorRef.current.scrollLeft = scrollLeft;
    },
    onPromptChange: (nextValue: string, selectionStart: number | null) => {
      if (!isSubmitting) updatePromptInput(fields, nextValue, selectionStart, setError);
    },
    onMessageChange: (next: string) => {
      if (isSubmitting) return;
      fields.setOwnMessage(next);
      stripInlineMessageFromPrompt({
        fields,
        activePinnedChannel: derived.activePinnedChannel,
        effectivePicksCount: derived.effectivePicks.length,
        inlineMessage: resolveEffectiveInlineMessage(derived),
        marks: derived.parsed.marks,
      });
    },
  };
}

/** State, parsing, keyboard navigation, and submission for the New chat dialog. */
export function useNewChat(input: UseNewChatInput) {
  const { directory, isLoaded, loadFailed } = useNewChatDirectory();
  const fields = usePromptFields();
  const derived = useDerivedNewChat({ directory, ...fields });
  const messageText = fields.ownMessage ?? resolveEffectiveInlineMessage(derived);
  const status = describeNewChatStatus({
    destination: derived.destination,
    filter: derived.parsed.filter,
    hasPendingJoin: derived.parsed.hasPendingJoin === true,
    isLoaded,
    loadFailed,
    allowSend: input.allowSend,
  });
  const knownChannelIds = useMemo(
    () => collectKnownChannelIds(input.channels, input.directMessages),
    [input.channels, input.directMessages],
  );
  const submitState = useNewChatSubmit({
    destination: derived.destination,
    messageText,
    allowSend: input.allowSend,
    isBlocked: status.isBlocked,
    knownChannelIds,
    onRefreshSnapshot: input.onRefreshSnapshot,
    onSendChatMessage: input.onSendChatMessage,
    onOpened: input.onOpened,
  });
  const actions = buildNewChatActions({
    fields,
    derived,
    messageText,
    isSubmitting: submitState.isSubmitting,
    setError: submitState.setError,
    submit: submitState.submit,
  });
  useStartWith({ ...input, ...derived, isLoaded, fields, toggleChoice: actions.toggleChoice });
  return {
    ...derived,
    ...actions,
    ...submitState,
    ...status,
    prompt: fields.prompt,
    isPromptTouched: fields.isPromptTouched,
    setIsPromptTouched: fields.setIsPromptTouched,
    setCursorAtEnd: fields.setCursorAtEnd,
    setActiveKey: fields.setActiveKey,
    messageText,
    setChosenAccountId: (accountId: string | null) => {
      if (!submitState.isSubmitting) fields.setChosenAccountId(accountId);
    },
    promptRef: fields.promptRef,
    mirrorRef: fields.mirrorRef,
    messageRef: fields.messageRef,
  };
}
