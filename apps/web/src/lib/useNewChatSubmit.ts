import { useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  NewChatChannelOption,
  NewChatPersonOption,
  OpenOrCreateChatResult,
} from "@airdust/contracts";

import { toSentText } from "./draftText.ts";
import type { NewChatChoice, NewChatDestination } from "./newChatInput.ts";
import { foldSearch, matchesChoiceQuery, rankChoiceMatch } from "./newChatSearch.ts";
import { type PinnedPeopleByName, resolveActiveFilter } from "./newChatTail.ts";
import { newDraftId } from "./savedDrafts.ts";
import type { StageChatMessageInput } from "./workspaceChatActions.ts";
import type { ChatChannel, DirectMessageThread } from "./workspaceTypes.ts";

/** Collects all channel and DM IDs currently present in the workspace snapshot. */
export function collectKnownChannelIds(
  channels: ReadonlyArray<ChatChannel>,
  directMessages: ReadonlyArray<DirectMessageThread>,
): ReadonlySet<string> {
  return new Set([...channels.map((channel) => channel.id), ...directMessages.map((dm) => dm.id)]);
}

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

function findPinnedPersonChoice(
  allChoices: ReadonlyArray<NewChatChoice>,
  pinned: NewChatPersonOption,
): NewChatChoice | undefined {
  const accountIds = new Set(pinned.targets.map((t) => t.accountId));
  const sharesAccount = (c: NewChatChoice) =>
    c.kind === "person" && c.person.targets.some((t) => accountIds.has(t.accountId));
  const exact = allChoices.find(
    (c) => sharesAccount(c) && c.kind === "person" && c.person.id === pinned.id,
  );
  if (exact !== undefined) return exact;
  const dmIds = new Set(
    pinned.targets.map((t) => t.dmId).filter((id): id is string => id !== undefined),
  );
  if (dmIds.size > 0) {
    const byDm = allChoices.find(
      (c) =>
        sharesAccount(c) &&
        c.kind === "person" &&
        c.person.targets.some((t) => t.dmId !== undefined && dmIds.has(t.dmId)),
    );
    if (byDm !== undefined) return byDm;
  }
  if (pinned.email !== undefined) {
    const byEmail = allChoices.find(
      (c) => sharesAccount(c) && c.kind === "person" && c.person.email === pinned.email,
    );
    if (byEmail !== undefined) return byEmail;
  }
  const lowerName = pinned.name.toLowerCase();
  return allChoices.find(
    (c) => sharesAccount(c) && c.kind === "person" && c.person.name.toLowerCase() === lowerName,
  );
}

function isLongerNameExtension(candidate: string, baseName: string): boolean {
  const foldedCandidate = foldSearch(candidate.trim());
  const foldedBase = foldSearch(baseName);
  if (foldedCandidate.length <= foldedBase.length || !foldedCandidate.startsWith(foldedBase)) {
    return false;
  }
  return /^\s/.test(foldedCandidate.slice(foldedBase.length));
}

function isExtendingPinnedPerson(
  pinnedPeople: ReadonlyArray<NewChatPersonOption>,
  parsedPicks: ReadonlyArray<NewChatChoice>,
  filter: string,
): boolean {
  const lastPinned = pinnedPeople.at(-1);
  if (lastPinned === undefined) return false;
  if (parsedPicks.length < pinnedPeople.length) {
    return isLongerNameExtension(filter, lastPinned.name);
  }
  const replacement = parsedPicks[pinnedPeople.length - 1];
  return (
    replacement?.kind === "person" &&
    replacement.person.id !== lastPinned.id &&
    isLongerNameExtension(replacement.person.name, lastPinned.name)
  );
}

function resolveMappedPick(
  allChoices: ReadonlyArray<NewChatChoice>,
  pick: NewChatChoice,
  pinnedByName: PinnedPeopleByName | undefined,
  seen: ReadonlySet<string>,
): NewChatChoice {
  if (pick.kind !== "person") return pick;
  const foldedName = foldSearch(pick.person.name);
  const pinnedList = pinnedByName?.get(foldedName);
  if (pinnedList === undefined || pinnedList.length === 0) return pick;
  for (const pinned of pinnedList) {
    const hit = findPinnedPersonChoice(allChoices, pinned);
    if (hit !== undefined && !seen.has(hit.key)) return hit;
  }
  if (!seen.has(pick.key)) return pick;
  return (
    allChoices.find(
      (choice) =>
        choice.kind === "person" &&
        !seen.has(choice.key) &&
        foldSearch(choice.person.name) === foldedName,
    ) ?? pick
  );
}

function appendMappedPicks(args: {
  readonly allChoices: ReadonlyArray<NewChatChoice>;
  readonly picks: ReadonlyArray<NewChatChoice>;
  readonly pinnedByName: PinnedPeopleByName | undefined;
  readonly seen: Set<string>;
  readonly resolved: Array<NewChatChoice>;
}): void {
  const { allChoices, picks, pinnedByName, seen, resolved } = args;
  for (const pick of picks) {
    const mapped = resolveMappedPick(allChoices, pick, pinnedByName, seen);
    if (!seen.has(mapped.key)) {
      seen.add(mapped.key);
      resolved.push(mapped);
    }
  }
}

/**
 * Resolves effective picks, honoring explicitly clicked channel or person selections over text
 * re-parse even when the daemon directory replaces the initial sidebar list.
 */
export function resolveEffectivePicks(args: {
  readonly allChoices: ReadonlyArray<NewChatChoice>;
  readonly parsedPicks: ReadonlyArray<NewChatChoice>;
  readonly filter: string;
  readonly pinnedExisting: NewChatChannelOption | null;
  readonly pinnedPeople: ReadonlyArray<NewChatPersonOption> | null;
  readonly pinnedByName?: PinnedPeopleByName | undefined;
}): ReadonlyArray<NewChatChoice> {
  const { allChoices, parsedPicks, filter, pinnedExisting, pinnedPeople, pinnedByName } = args;
  if (pinnedExisting !== null) {
    const channelChoice = allChoices.find(
      (choice) => choice.kind === "channel" && choice.channel.id === pinnedExisting.id,
    );
    return channelChoice !== undefined ? [channelChoice] : [];
  }
  const seen = new Set<string>();
  const resolved: Array<NewChatChoice> = [];
  if (pinnedPeople !== null) {
    const keptPinned = isExtendingPinnedPerson(pinnedPeople, parsedPicks, filter)
      ? pinnedPeople.slice(0, -1)
      : pinnedPeople;
    for (const pinned of keptPinned) {
      const hit = findPinnedPersonChoice(allChoices, pinned);
      if (hit !== undefined && !seen.has(hit.key)) {
        seen.add(hit.key);
        resolved.push(hit);
      }
    }
    appendMappedPicks({
      allChoices,
      picks: parsedPicks.slice(keptPinned.length),
      pinnedByName,
      seen,
      resolved,
    });
    return resolved;
  }
  if (pinnedByName === undefined || pinnedByName.size === 0) return parsedPicks;
  appendMappedPicks({ allChoices, picks: parsedPicks, pinnedByName, seen, resolved });
  return resolved;
}

/** Builds the set of picked choice keys from active picks or a pinned channel. */
export function buildPickedKeys(
  effectivePicks: ReadonlyArray<NewChatChoice>,
  activePinnedChannel: NewChatChannelOption | null,
): ReadonlySet<string> {
  return activePinnedChannel !== null
    ? new Set([`c:${activePinnedChannel.id}`])
    : new Set(effectivePicks.map((item) => item.key));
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
    const hasPickedPeople = effectivePicks.some((choice) => choice.kind === "person");
    const activeFilter = resolveActiveFilter(filter, hasPickedPeople, allChoices);
    const matched = allChoices.filter(
      (choice) =>
        !pickedKeys.has(choice.key) &&
        !(hasPickedPeople && choice.kind === "channel") &&
        matchesChoiceQuery(choice, activeFilter),
    );
    return matched.toSorted(
      (a, b) => rankChoiceMatch(a, activeFilter) - rankChoiceMatch(b, activeFilter),
    );
  }
  const defaultList = allChoices.filter(
    (choice) => choice.kind === "person" || !choice.channel.isGroup || pickedKeys.has(choice.key),
  );
  if (effectivePicks.length === 0) return defaultList;
  return [...effectivePicks, ...defaultList.filter((choice) => !pickedKeys.has(choice.key))];
}

/** Tells whether opening this destination will create a new remote conversation. */
export function needsCreateConversation(destination: NewChatDestination): boolean {
  if (destination.kind !== "people") return false;
  if (destination.people.length === 1) return destination.selectedAccount.dmId === undefined;
  return destination.sameConversation?.isGroup !== true;
}

function buildOpenPayload(
  destination: NewChatDestination,
  shouldVerifyLiveGroup: boolean,
): Record<string, unknown> | undefined {
  if (destination.kind === "channel") return { channelId: destination.channel.id };
  if (destination.kind !== "people") return undefined;
  if (destination.people.length === 1 && destination.selectedAccount.dmId !== undefined) {
    return { channelId: destination.selectedAccount.dmId };
  }
  const same = destination.sameConversation;
  if (same?.isGroup === true && (!shouldVerifyLiveGroup || same.source === "slack")) {
    return { channelId: same.id };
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

async function refreshIfNeeded(
  opened: OpenOrCreateChatResult,
  knownChannelIds: ReadonlySet<string>,
  onRefreshSnapshot: (() => Promise<void>) | undefined,
): Promise<void> {
  if (onRefreshSnapshot === undefined) return;
  if (opened.created || !knownChannelIds.has(opened.channelId)) {
    await onRefreshSnapshot().catch(() => undefined);
  }
}

/** Handles opening or creating the chosen chat and sending any optional first message. */
export function useNewChatSubmit(args: {
  readonly destination: NewChatDestination;
  readonly messageText: string;
  readonly allowSend: boolean;
  readonly isBlocked: boolean;
  readonly knownChannelIds: ReadonlySet<string>;
  readonly onRefreshSnapshot?: (() => Promise<void>) | undefined;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onOpened: (channelId: string, sentMessage: boolean) => void;
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const sendIdRef = useRef<{ readonly key: string; readonly id: string } | null>(null);
  const submit = async () => {
    if (submittingRef.current || args.isBlocked) return;
    if (!args.allowSend && needsCreateConversation(args.destination)) return;
    const trimmed = args.messageText.trim();
    const payload = buildOpenPayload(args.destination, trimmed.length > 0);
    if (payload === undefined) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setError(null);
    try {
      const opened = await callDaemonRpc<OpenOrCreateChatResult>("chat.openOrCreate", payload);
      await refreshIfNeeded(opened, args.knownChannelIds, args.onRefreshSnapshot);
      if (trimmed.length > 0) {
        const draftKey = `${destinationSendKey(args.destination)}\0${trimmed}`;
        if (sendIdRef.current?.key !== draftKey) {
          sendIdRef.current = { key: draftKey, id: newDraftId("reply") };
        }
        const isSent = await args.onSendChatMessage({
          sendId: sendIdRef.current.id,
          channelId: opened.channelId,
          ...toSentText({ text: trimmed }, "plain"),
          keepSeparate: true,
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
