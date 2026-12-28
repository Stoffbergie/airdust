import { type KeyboardEvent, useEffect, useMemo, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  NewChatChannelOption,
  NewChatDirectoryView,
  NewChatPersonOption,
  NewChatTargetOption,
} from "@airdust/contracts";

import type { NewChatChoice, NewChatDestination } from "./newChatInput.ts";
import { foldSearch } from "./newChatSearch.ts";
import { needsCreateConversation } from "./useNewChatSubmit.ts";
import type { ChatChannel, DirectMessageThread } from "./workspaceTypes.ts";

function addSidebarPerson(people: Array<NewChatPersonOption>, dm: DirectMessageThread): void {
  const personId = (dm.email ?? dm.name).toLowerCase();
  const target: NewChatTargetOption = {
    accountId: dm.accountId,
    source: dm.source,
    workspaceName: dm.workspaceName,
    personId,
    dmId: dm.id,
  };
  const match = people.find(
    (existing) =>
      !existing.targets.some((t) => t.accountId === dm.accountId) &&
      existing.name.toLowerCase() === dm.name.toLowerCase(),
  );
  if (match === undefined) {
    people.push({
      id: `${dm.accountId}:${personId}`,
      name: dm.name,
      email: dm.email?.includes("@") ? dm.email : undefined,
      initials: dm.initials,
      tint: dm.tint,
      avatarUrl: dm.avatarUrl,
      presence: dm.presence,
      targets: [target],
    });
    return;
  }
  people[people.indexOf(match)] = { ...match, targets: [...match.targets, target] };
}

function isSelfChat(dm: DirectMessageThread): boolean {
  if (dm.source === "teams") return dm.id.endsWith(":48:notes") || dm.email === "48:notes";
  if (dm.email === undefined || dm.email.length === 0) return false;
  const ownPart = dm.accountId.toLowerCase().split(":").at(-1) ?? "";
  return ownPart.length > 0 && dm.email.toLowerCase() === ownPart;
}

function toDmChannelOption(dm: DirectMessageThread, isGroup: boolean): NewChatChannelOption {
  return {
    id: dm.id,
    accountId: dm.accountId,
    source: dm.source,
    workspaceName: dm.workspaceName,
    name: dm.name,
    isGroup,
    memberCount: isGroup ? 0 : 1,
    memberPersonIds: [],
  };
}

function buildInitialNewChatDirectory(
  directMessages: ReadonlyArray<DirectMessageThread>,
  channels: ReadonlyArray<ChatChannel>,
): NewChatDirectoryView {
  const people: Array<NewChatPersonOption> = [];
  const groupChannels: Array<NewChatChannelOption> = [];
  for (const dm of directMessages) {
    if (dm.isRepeated || dm.source === "whatsapp") continue;
    if (dm.isGroup || isSelfChat(dm)) {
      groupChannels.push(toDmChannelOption(dm, dm.isGroup));
    } else addSidebarPerson(people, dm);
  }
  return {
    people,
    channels: [
      ...channels
        .filter((ch) => !ch.isRepeated)
        .map((ch) => ({
          id: ch.id,
          accountId: ch.accountId,
          source: ch.source,
          workspaceName: ch.workspaceName,
          name: ch.name,
          isGroup: false,
          memberCount: ch.memberCount,
          memberPersonIds: [],
        })),
      ...groupChannels,
    ],
  };
}

/** Loads the daemon New chat directory, seeding immediately from the sidebar lists. */
export function useNewChatDirectory(
  directMessages: ReadonlyArray<DirectMessageThread>,
  channels: ReadonlyArray<ChatChannel>,
): {
  readonly directory: NewChatDirectoryView;
  readonly isLoaded: boolean;
  readonly loadFailed: boolean;
} {
  const fallback = useMemo(
    () => buildInitialNewChatDirectory(directMessages, channels),
    [channels, directMessages],
  );
  const [loaded, setLoaded] = useState<NewChatDirectoryView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void callDaemonRpc<NewChatDirectoryView>("chat.listNewChatOptions", {})
      .then((result) => {
        if (alive) {
          setLoaded(result);
          setLoadFailed(false);
        }
      })
      .catch(() => {
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  return { directory: loaded ?? fallback, isLoaded: loaded !== null, loadFailed };
}

function findSameConversation(
  directory: NewChatDirectoryView,
  people: ReadonlyArray<NewChatPersonOption>,
  accountId: string,
): NewChatChannelOption | undefined {
  const targetIds = new Set(
    people
      .map((person) => person.targets.find((t) => t.accountId === accountId)?.personId)
      .filter((id): id is string => id !== undefined),
  );
  if (targetIds.size !== people.length || targetIds.size < 2) return undefined;
  const matches = directory.channels.filter(
    (ch) =>
      ch.accountId === accountId &&
      ch.memberPersonIds.length === targetIds.size &&
      ch.memberPersonIds.every((id) => targetIds.has(id)),
  );
  return matches.find((ch) => ch.isGroup) ?? matches[0];
}

/** Picks a fallback choice only for non-channel rows or a single exact channel match. */
export function resolveFallbackChoice(
  prompt: string,
  visibleChoices: ReadonlyArray<NewChatChoice>,
  highlighted: NewChatChoice | undefined,
): NewChatChoice | undefined {
  const trimmed = prompt.trim();
  if (trimmed.length === 0 || highlighted === undefined) return undefined;
  if (highlighted.kind !== "channel") return highlighted;
  if (visibleChoices.length !== 1) return undefined;
  const query = trimmed.replace(/^#/, "").trim();
  if (query.length === 0) return undefined;
  const foldedQuery = foldSearch(query);
  const foldedName = foldSearch(highlighted.channel.name);
  if (!foldedQuery.startsWith(foldedName)) return undefined;
  const afterName = foldedQuery.slice(foldedName.length);
  return afterName.length === 0 || /^[\s,:]/.test(afterName) ? highlighted : undefined;
}

/** Resolves which account, conversation, or existing channel/group matches the current picks. */
export function resolveNewChatDestination(
  directory: NewChatDirectoryView,
  picks: ReadonlyArray<NewChatChoice>,
  highlighted: NewChatChoice | undefined,
  chosenAccountId: string | null,
): NewChatDestination {
  const fallback = highlighted !== undefined ? [highlighted] : [];
  const who = picks.length > 0 ? picks : fallback;
  if (who.length === 0) return { kind: "none" };
  const [first] = who;
  if (first?.kind === "channel") return { kind: "channel", channel: first.channel };
  const people = who
    .filter(
      (item): item is Extract<NewChatChoice, { readonly kind: "person" }> => item.kind === "person",
    )
    .map((item) => item.person);
  const [lead, ...others] = people;
  if (lead === undefined) return { kind: "none" };
  const needsPersonId = people.length >= 2;
  const commonAccounts = lead.targets.filter(
    (target) =>
      (!needsPersonId || target.personId !== undefined) &&
      others.every((other) =>
        other.targets.some(
          (t) => t.accountId === target.accountId && (!needsPersonId || t.personId !== undefined),
        ),
      ),
  );
  if (commonAccounts.length === 0) return { kind: "mismatch" };
  const selectedAccount =
    commonAccounts.find((t) => t.accountId === chosenAccountId) ?? commonAccounts[0];
  if (selectedAccount === undefined) return { kind: "mismatch" };
  const sameConversation =
    people.length >= 2
      ? findSameConversation(directory, people, selectedAccount.accountId)
      : undefined;
  return {
    kind: "people",
    people,
    accountOptions: commonAccounts,
    selectedAccount,
    sameConversation,
  };
}

function describeFallbackDirectoryNotice(
  isFallbackGroup: boolean,
  loadFailed: boolean,
): string | null {
  if (!isFallbackGroup) return null;
  return loadFailed
    ? "Could not load workspace people. Reopen to try again."
    : "Loading workspace people…";
}

/** Computes submission readiness, workspace choices, and blocking notices for New chat. */
export function describeNewChatStatus(args: {
  readonly destination: NewChatDestination;
  readonly filter: string;
  readonly hasPendingJoin: boolean;
  readonly isLoaded: boolean;
  readonly loadFailed: boolean;
  readonly allowSend: boolean;
}) {
  const { destination, filter, hasPendingJoin, isLoaded, loadFailed, allowSend } = args;
  const needsCreate = needsCreateConversation(destination);
  if (destination.kind !== "people") {
    return {
      needsCreate,
      isBlocked: false,
      directoryNotice: null,
      viaOptions: [],
      activeAccountId: null,
      canSubmit: destination.kind === "channel" && (allowSend || !needsCreate),
    };
  }
  const hasUnfinishedRecipient = filter.length > 0 || hasPendingJoin;
  const isFallbackGroup = !isLoaded && destination.people.length > 1;
  const isBlocked = hasUnfinishedRecipient || isFallbackGroup;
  return {
    needsCreate,
    isBlocked,
    directoryNotice: describeFallbackDirectoryNotice(isFallbackGroup, loadFailed),
    viaOptions: destination.accountOptions.length >= 2 ? destination.accountOptions : [],
    activeAccountId: destination.selectedAccount.accountId,
    canSubmit: !isBlocked && (allowSend || !needsCreate),
  };
}

/** Human-readable status shown at the right of a person row when unchecked. */
export function describeNewChatPresence(person: NewChatPersonOption): string {
  switch (person.presence) {
    case "online":
      return "Online";
    case "idle":
      return "Away";
    case "busy":
      return "Busy";
    case "meeting":
      return "In a meeting";
    case "offline":
      return "Offline";
    case "unknown":
      return person.targets.length === 1 ? (person.targets[0]?.workspaceName ?? "") : "";
  }
}

/** Finds the active highlighted index in the visible listbox, defaulting to the first item. */
export function findActiveIndex(
  choices: ReadonlyArray<NewChatChoice>,
  activeKey: string | null,
): number {
  if (choices.length === 0) return -1;
  const found = choices.findIndex((choice) => choice.key === activeKey);
  return found >= 0 ? found : 0;
}

/** Handles ArrowDown/ArrowUp wraparound navigation in the New chat prompt input. */
export function handleArrowStep(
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

/** Returns true when Tab or ArrowRight should accept inline ghost completion at the end of input. */
export function wantsGhostAccept(
  event: KeyboardEvent<HTMLInputElement>,
  ghost: string,
  cursorAtEnd: boolean,
): boolean {
  const isAcceptKey = (event.key === "Tab" && !event.shiftKey) || event.key === "ArrowRight";
  return isAcceptKey && ghost.length > 0 && cursorAtEnd;
}
