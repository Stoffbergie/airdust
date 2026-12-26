import { type KeyboardEvent, useMemo, useRef, useState } from "react";

import type { NewChatChannelOption, NewChatDirectoryView } from "@airdust/contracts";

import { useNewChatDirectory } from "./newChatDirectory.ts";
import {
  formatPickedNames,
  listNewChatChoices,
  type NewChatChoice,
  type NewChatDestination,
  parseNewChatPrompt,
  resolveNewChatDestination,
} from "./newChatInput.ts";
import {
  listVisibleChoices,
  needsCreateConversation,
  nextPickedChoices,
  resolveEffectivePicks,
  useNewChatSubmit,
} from "./useNewChatSubmit.ts";
import type { StageChatMessageInput } from "./workspaceChatActions.ts";
import type { ChatChannel, DirectMessageThread } from "./workspaceTypes.ts";

interface UseNewChatInput {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly allowSend: boolean;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onOpened: (channelId: string, sentMessage: boolean) => void;
}

function findActiveIndex(choices: ReadonlyArray<NewChatChoice>, activeKey: string | null): number {
  if (choices.length === 0) return -1;
  const found = choices.findIndex((choice) => choice.key === activeKey);
  return found >= 0 ? found : 0;
}

function useDerivedNewChat(args: {
  readonly directory: NewChatDirectoryView;
  readonly prompt: string;
  readonly cursorAtEnd: boolean;
  readonly activeKey: string | null;
  readonly chosenAccountId: string | null;
  readonly pinnedExisting: NewChatChannelOption | null;
  readonly pinnedPersonKeys: ReadonlyArray<string> | null;
}) {
  const { directory, prompt, cursorAtEnd, activeKey, chosenAccountId } = args;
  const { pinnedExisting, pinnedPersonKeys } = args;
  const allChoices = useMemo(() => listNewChatChoices(directory), [directory]);
  const parsed = useMemo(
    () => parseNewChatPrompt(prompt, allChoices, cursorAtEnd),
    [allChoices, cursorAtEnd, prompt],
  );
  const effectivePicks = useMemo(
    () => resolveEffectivePicks(allChoices, parsed.picks, pinnedExisting, pinnedPersonKeys),
    [allChoices, parsed.picks, pinnedExisting, pinnedPersonKeys],
  );
  const isPinned = pinnedExisting !== null || pinnedPersonKeys !== null;
  const pickedKeys = useMemo(
    () =>
      pinnedExisting !== null
        ? new Set([`c:${pinnedExisting.id}`])
        : new Set(effectivePicks.map((item) => item.key)),
    [effectivePicks, pinnedExisting],
  );
  const visibleChoices = useMemo(
    () =>
      listVisibleChoices({
        allChoices,
        effectivePicks,
        pickedKeys,
        filter: parsed.filter,
        isPinned,
      }),
    [allChoices, effectivePicks, isPinned, parsed.filter, pickedKeys],
  );
  const activeIndex = findActiveIndex(visibleChoices, activeKey);
  const highlighted = activeIndex >= 0 ? visibleChoices[activeIndex] : undefined;
  const resolved = useMemo(
    () => resolveNewChatDestination(directory, effectivePicks, highlighted, chosenAccountId),
    [chosenAccountId, directory, effectivePicks, highlighted],
  );
  const destination: NewChatDestination =
    pinnedExisting !== null ? { kind: "channel", channel: pinnedExisting } : resolved;
  return {
    allChoices,
    parsed,
    effectivePicks,
    pickedKeys,
    visibleChoices,
    activeIndex,
    highlighted,
    destination,
  };
}

function handleArrowStep(
  event: KeyboardEvent<HTMLInputElement>,
  choices: ReadonlyArray<NewChatChoice>,
  activeIndex: number,
  setActiveKey: (key: string | null) => void,
): boolean {
  if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || choices.length === 0) return false;
  event.preventDefault();
  const delta = event.key === "ArrowDown" ? 1 : -1;
  const next = (activeIndex + delta + choices.length) % choices.length;
  setActiveKey(choices[next]?.key ?? null);
  return true;
}

function wantsGhostAccept(
  event: KeyboardEvent<HTMLInputElement>,
  ghost: string,
  cursorAtEnd: boolean,
): boolean {
  const isAcceptKey = (event.key === "Tab" && !event.shiftKey) || event.key === "ArrowRight";
  return isAcceptKey && ghost.length > 0 && cursorAtEnd;
}

function usePromptFields() {
  const [prompt, setPrompt] = useState("");
  const [isPromptTouched, setIsPromptTouched] = useState(false);
  const [cursorAtEnd, setCursorAtEnd] = useState(true);
  const [ownMessage, setOwnMessage] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [chosenAccountId, setChosenAccountId] = useState<string | null>(null);
  const [pinnedExisting, setPinnedExisting] = useState<NewChatChannelOption | null>(null);
  const [pinnedPersonKeys, setPinnedPersonKeys] = useState<ReadonlyArray<string> | null>(null);
  const promptRef = useRef<HTMLInputElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  return {
    prompt,
    setPrompt,
    isPromptTouched,
    setIsPromptTouched,
    cursorAtEnd,
    setCursorAtEnd,
    ownMessage,
    setOwnMessage,
    activeKey,
    setActiveKey,
    chosenAccountId,
    setChosenAccountId,
    pinnedExisting,
    setPinnedExisting,
    pinnedPersonKeys,
    setPinnedPersonKeys,
    promptRef,
    mirrorRef,
    messageRef,
  };
}

function buildPromptKeyHandler(args: {
  readonly fields: ReturnType<typeof usePromptFields>;
  readonly derived: ReturnType<typeof useDerivedNewChat>;
  readonly messageText: string;
  readonly toggleChoice: (choice: NewChatChoice) => void;
  readonly submit: () => Promise<void>;
}) {
  const { fields, derived, messageText, toggleChoice, submit } = args;
  return (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (handleArrowStep(event, derived.visibleChoices, derived.activeIndex, fields.setActiveKey)) {
      return;
    }
    if (wantsGhostAccept(event, derived.parsed.ghost, fields.cursorAtEnd)) {
      event.preventDefault();
      fields.setPrompt((current) => current + derived.parsed.ghost);
      fields.setCursorAtEnd(true);
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (event.repeat) return;
    const { highlighted, pickedKeys } = derived;
    const canToggle =
      highlighted !== undefined &&
      !pickedKeys.has(highlighted.key) &&
      fields.pinnedExisting === null;
    if (canToggle) toggleChoice(highlighted);
    else if (messageText.trim().length > 0) void submit();
    else fields.messageRef.current?.focus();
  };
}

function applyChoiceToggle(
  fields: ReturnType<typeof usePromptFields>,
  derived: ReturnType<typeof useDerivedNewChat>,
  choice: NewChatChoice,
  setError: (message: string | null) => void,
): void {
  const isUnpickingPinned =
    fields.pinnedExisting !== null &&
    choice.kind === "channel" &&
    choice.channel.id === fields.pinnedExisting.id;
  const nextPicks = isUnpickingPinned
    ? []
    : nextPickedChoices(derived.effectivePicks, derived.pickedKeys, choice);
  const nextChannel =
    nextPicks.length === 1 && nextPicks[0]?.kind === "channel" ? nextPicks[0].channel : null;
  fields.setPinnedExisting(nextChannel);
  fields.setPinnedPersonKeys(
    nextChannel === null && nextPicks.length > 0 ? nextPicks.map((item) => item.key) : null,
  );
  fields.setPrompt(formatPickedNames(nextPicks, derived.allChoices));
  fields.setCursorAtEnd(true);
  fields.setActiveKey(choice.key);
  setError(null);
  fields.promptRef.current?.focus({ preventScroll: true });
}

function buildNewChatActions(args: {
  readonly fields: ReturnType<typeof usePromptFields>;
  readonly derived: ReturnType<typeof useDerivedNewChat>;
  readonly messageText: string;
  readonly setError: (message: string | null) => void;
  readonly submit: () => Promise<void>;
}) {
  const { fields, derived, messageText, setError, submit } = args;
  const toggleChoice = (choice: NewChatChoice) => {
    if (messageText.length > 0 && fields.ownMessage === null) fields.setOwnMessage(messageText);
    applyChoiceToggle(fields, derived, choice, setError);
  };
  const useExisting = (channel: NewChatChannelOption) => {
    if (messageText.length > 0 && fields.ownMessage === null) fields.setOwnMessage(messageText);
    fields.setPinnedExisting(channel);
    fields.setPinnedPersonKeys(null);
    fields.setPrompt(channel.name);
    fields.setCursorAtEnd(true);
    fields.setActiveKey(channel.isGroup ? null : `c:${channel.id}`);
    setError(null);
    fields.promptRef.current?.focus({ preventScroll: true });
  };
  return {
    toggleChoice,
    useExisting,
    onPromptKeyDown: buildPromptKeyHandler({ fields, derived, messageText, toggleChoice, submit }),
    onPromptScroll: (scrollLeft: number) => {
      if (fields.mirrorRef.current !== null) fields.mirrorRef.current.scrollLeft = scrollLeft;
    },
    onPromptChange: (nextValue: string, selectionStart: number | null) => {
      fields.setPinnedExisting(null);
      fields.setPinnedPersonKeys(null);
      if (fields.ownMessage === "") fields.setOwnMessage(null);
      fields.setPrompt(nextValue);
      fields.setCursorAtEnd(selectionStart === nextValue.length);
      fields.setActiveKey(null);
      setError(null);
    },
    onMessageChange: (next: string) => {
      fields.setOwnMessage(next);
      if (derived.effectivePicks.length > 0 && fields.pinnedExisting === null) {
        fields.setPrompt(formatPickedNames(derived.effectivePicks, derived.allChoices));
      }
    },
  };
}

/** State, parsing, keyboard navigation, and submission for the New chat dialog. */
export function useNewChat(input: UseNewChatInput) {
  const directory = useNewChatDirectory(input.directMessages, input.channels);
  const fields = usePromptFields();
  const derived = useDerivedNewChat({
    directory,
    prompt: fields.prompt,
    cursorAtEnd: fields.cursorAtEnd,
    activeKey: fields.activeKey,
    chosenAccountId: fields.chosenAccountId,
    pinnedExisting: fields.pinnedExisting,
    pinnedPersonKeys: fields.pinnedPersonKeys,
  });
  const messageText = fields.ownMessage ?? derived.parsed.inlineMessage;
  const needsCreate = needsCreateConversation(derived.destination);
  const { isSubmitting, error, setError, submit } = useNewChatSubmit({
    destination: derived.destination,
    messageText,
    allowSend: input.allowSend,
    onSendChatMessage: input.onSendChatMessage,
    onOpened: input.onOpened,
  });
  const actions = buildNewChatActions({ fields, derived, messageText, setError, submit });
  const viaOptions =
    derived.destination.kind === "people" && derived.destination.accountOptions.length >= 2
      ? derived.destination.accountOptions
      : [];
  const activeAccountId =
    derived.destination.kind === "people" ? derived.destination.selectedAccount.accountId : null;
  const hasDestination =
    derived.destination.kind === "channel" || derived.destination.kind === "people";
  return {
    ...derived,
    ...actions,
    prompt: fields.prompt,
    isPromptTouched: fields.isPromptTouched,
    setIsPromptTouched: fields.setIsPromptTouched,
    setCursorAtEnd: fields.setCursorAtEnd,
    setActiveKey: fields.setActiveKey,
    messageText,
    needsCreate,
    viaOptions,
    activeAccountId,
    setChosenAccountId: fields.setChosenAccountId,
    canSubmit: hasDestination && (input.allowSend || !needsCreate),
    isSubmitting,
    error,
    promptRef: fields.promptRef,
    mirrorRef: fields.mirrorRef,
    messageRef: fields.messageRef,
    submit,
  };
}
